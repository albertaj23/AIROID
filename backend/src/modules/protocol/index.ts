/**
 * Protocol module (BE-005): the adapter registry and lifecycle (NFR-MAINT-02, NFR-PORT-02, FR-LOG-03).
 *
 *  - Builds one AdapterContext per adapter. Device-originated changes go through the state module
 *    (ARCHITECTURE §4.3); reportFailure publishes `connection.failure`.
 *  - start(): connects every adapter, attaches every stored device, then follows the bus
 *    (device.created → attach, device.deleted → detach). stop() undoes all of it.
 *  - A throwing adapter never crashes the process: its devices go offline and the failure is
 *    published (FR-LOG-03).
 *  - dispatch(): hands a validated command to the device's adapter (the command manager owns
 *    validation, queueing and timeouts).
 */
import { isDeepStrictEqual } from 'node:util';
import type { AdapterType, Capability, ConnectionStatus, Device } from '@nexus/contracts';
import type {
  AdapterContext,
  AdapterFactory,
  CommandResult,
  DeviceAdapter,
  DeviceCommand,
} from '../../core/adapter.js';
import type { Unsubscribe } from '../../core/bus.js';
import { NexusError } from '../../core/errors.js';
import { SIMULATOR_PROFILES, isSimulatorAdapter } from '../../adapters/simulator/index.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import type { AdapterAvailability, ModuleDeps, NexusModule } from '../../server/deps.js';
import type { StateService } from '../state/index.js';

export interface ProtocolCollaborators {
  adapterFactories: AdapterFactory[];
  /** Only the status/reported entry points are needed. */
  state: Pick<StateService, 'applyReported' | 'setStatus'>;
}

export interface ProtocolService extends AdapterAvailability {
  dispatch(deviceId: string, cmd: DeviceCommand): Promise<CommandResult>;
}

export type ProtocolModule = NexusModule & ProtocolService;

const errMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createProtocolModule(
  deps: ModuleDeps,
  collaborators: ProtocolCollaborators,
): ProtocolModule {
  const { repos, bus, clock, log } = deps;
  const { state } = collaborators;

  const adapters = new Map<AdapterType, DeviceAdapter>();
  /** Adapters whose connect() failed: their devices stay offline until the next start(). */
  const broken = new Set<AdapterType>();
  /** deviceId → adapter type it is attached to. */
  const attached = new Map<string, AdapterType>();
  let subscriptions: Unsubscribe[] = [];

  const publishFailure = (adapter: AdapterType, deviceId: string | undefined, message: string) => {
    log.warn({ adapter, deviceId, message }, 'adapter connection failure');
    bus.publish({
      type: 'connection.failure',
      adapter,
      ...(deviceId ? { deviceId } : {}),
      message: message.slice(0, 512) || 'adapter failure',
      at: clock.nowIso(),
    });
  };

  /** State updates from adapters may race device deletion; never let them throw into adapters. */
  const safe = (what: string, fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      log.error({ err, what }, 'applying an adapter report failed');
    }
  };

  const setCapabilities = (deviceId: string, capabilities: Capability[]) => {
    const current = repos.devices.get(deviceId);
    if (!current || isDeepStrictEqual(current.capabilities, capabilities)) return;
    const at = clock.nowIso();
    const device = repos.devices.setCapabilities(deviceId, capabilities, at);
    if (!device) return;
    log.info({ deviceId, capabilities: capabilities.map((c) => c.name) }, 'capabilities updated');
    bus.publish({ type: 'device.changed', device, at });
  };

  for (const factory of collaborators.adapterFactories) {
    const holder: { type?: AdapterType } = {};
    const ctx: AdapterContext = {
      reportState: (deviceId, patch) =>
        safe('reportState', () => state.applyReported(deviceId, patch)),
      reportStatus: (deviceId, status) =>
        safe('reportStatus', () => state.setStatus(deviceId, status)),
      reportCapabilities: (deviceId, capabilities) =>
        safe('reportCapabilities', () => setCapabilities(deviceId, capabilities)),
      reportFailure: (deviceId, message) =>
        publishFailure(holder.type ?? 'simulator', deviceId, message),
      log,
      clock,
      rng: deps.rng,
    };
    const adapter = factory(ctx);
    if (adapters.has(adapter.type)) throw new Error(`duplicate adapter type ${adapter.type}`);
    holder.type = adapter.type;
    adapters.set(adapter.type, adapter);
  }

  const setStatus = (deviceId: string, status: ConnectionStatus) =>
    safe('setStatus', () => state.setStatus(deviceId, status));

  const attachDevice = async (device: Device): Promise<void> => {
    const adapter = adapters.get(device.connection);
    if (!adapter || broken.has(device.connection)) {
      setStatus(device.id, 'offline');
      return;
    }
    try {
      const status = await adapter.attach(device);
      attached.set(device.id, adapter.type);
      setStatus(device.id, status);
    } catch (err) {
      attached.delete(device.id);
      setStatus(device.id, 'offline');
      publishFailure(adapter.type, device.id, `attach failed: ${errMessage(err)}`);
    }
  };

  const detachDevice = async (deviceId: string, type: AdapterType | undefined) => {
    const t = attached.get(deviceId) ?? type;
    attached.delete(deviceId);
    const adapter = t ? adapters.get(t) : undefined;
    if (!adapter) return;
    try {
      await adapter.detach(deviceId);
    } catch (err) {
      publishFailure(adapter.type, deviceId, `detach failed: ${errMessage(err)}`);
    }
  };

  const withState = (d: Device): Device => repos.devices.get(d.id, { withState: true }) ?? d;

  const service: ProtocolService = {
    isAvailable: (type) => adapters.has(type),

    async dispatch(deviceId, cmd) {
      const type = attached.get(deviceId) ?? repos.devices.get(deviceId)?.connection;
      const adapter = type ? adapters.get(type) : undefined;
      if (!adapter)
        return {
          ok: false,
          code: 'ADAPTER_ERROR',
          message: `No adapter available for device ${deviceId}`,
        };
      try {
        return await adapter.executeCommand(deviceId, cmd);
      } catch (err) {
        publishFailure(adapter.type, deviceId, `command failed: ${errMessage(err)}`);
        return { ok: false, code: 'ADAPTER_ERROR', message: errMessage(err).slice(0, 512) };
      }
    },
  };

  return {
    name: 'protocol',
    ...service,

    async start() {
      broken.clear();
      for (const adapter of adapters.values()) {
        try {
          await adapter.connect();
        } catch (err) {
          broken.add(adapter.type);
          publishFailure(adapter.type, undefined, `connect failed: ${errMessage(err)}`);
        }
      }
      for (const device of repos.devices.list({ withState: true })) await attachDevice(device);
      subscriptions = [
        bus.on('device.created', (e) => {
          void attachDevice(withState(e.device));
        }),
        bus.on('device.deleted', (e) => {
          void detachDevice(e.deviceId, e.device.connection);
        }),
      ];
    },

    async stop() {
      for (const unsub of subscriptions) unsub();
      subscriptions = [];
      for (const [deviceId, type] of [...attached]) await detachDevice(deviceId, type);
      for (const adapter of adapters.values()) {
        try {
          await adapter.disconnect();
        } catch (err) {
          log.warn({ err, adapter: adapter.type }, 'adapter disconnect failed');
        }
      }
    },

    routes: (scope) => {
      const access = createAccess(repos);
      route(scope, 'listSimulatorProfiles', async () => ({ items: SIMULATOR_PROFILES }));

      route(
        scope,
        'setSimulatorConnectivity',
        async (req) => {
          const { id } = req.params as { id: string };
          const { online } = req.body as { online: boolean };
          access.requireManageDevice(sessionOf(req), id);
          const device = repos.devices.get(id, { withState: true });
          if (!device)
            throw new NexusError('NOT_FOUND', `Device ${id} not found`, { deviceId: id });
          const sim = adapters.get('simulator');
          if (device.connection !== 'simulator' || !sim || !isSimulatorAdapter(sim))
            throw new NexusError('ADAPTER_UNAVAILABLE', `Device ${id} is not a simulated device`, {
              deviceId: id,
            });
          if (!sim.setOnline(id, online)) {
            // Not attached (e.g. attach failed earlier): attach now, then apply.
            await attachDevice(device);
            if (!sim.setOnline(id, online))
              throw new NexusError('ADAPTER_UNAVAILABLE', `Simulator cannot manage device ${id}`, {
                deviceId: id,
              });
          }
          // With state: clients order status changes by state.version (ADR-0004 addendum).
          return repos.devices.get(id, { withState: true });
        },
        { access },
      );
    },
  };
}
