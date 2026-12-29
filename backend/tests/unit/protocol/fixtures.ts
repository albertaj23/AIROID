/** Shared test helpers for the device layer (protocol, state, commands, discovery tests). */
import type {
  AdapterConfig,
  AdapterType,
  Capability,
  CreateDeviceRequest,
  Device,
  StateMap,
} from '@nexus/contracts';
import { findProfile } from '../../../src/adapters/simulator/index.js';
import type { DeviceRegistrar, ModuleDeps } from '../../../src/server/deps.js';

export const flush = () => new Promise<void>((r) => setImmediate(r));

/** Flushes pending promise callbacks a few times (async chains need several turns). */
export async function settle(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i++) await flush();
}

export interface DeviceSeed {
  name?: string;
  connection?: AdapterType;
  profile?: string;
  capabilities?: Capability[];
  adapterConfig?: AdapterConfig;
  initialState?: StateMap;
  status?: Device['status'];
}

/** Writes a device straight into the repositories (and announces it like BE-003 would). */
export function addDevice(deps: ModuleDeps, seed: DeviceSeed = {}, announce = true): Device {
  const p = findProfile(seed.profile ?? 'light');
  const capabilities = seed.capabilities ?? p?.capabilities ?? [];
  const device = deps.repos.devices.create({
    id: deps.ids.next('device'),
    name: seed.name ?? p?.defaultName ?? 'Test device',
    type: p?.type ?? 'generic',
    connection: seed.connection ?? 'simulator',
    capabilities,
    metadata: {},
    adapterConfig: seed.adapterConfig ?? { ...(p?.defaultConfig ?? {}), latencyMs: 0 },
    groupIds: [],
    status: seed.status ?? 'unknown',
    initialState: seed.initialState ?? { ...(p?.defaultState ?? {}) },
    stateId: 'st_test',
    at: deps.clock.nowIso(),
  });
  if (announce) deps.bus.publish({ type: 'device.created', device, at: deps.clock.nowIso() });
  return device;
}

/** A registrar standing in for the devices module (BE-003): writes through repos.devices.create. */
export function fakeRegistrar(
  deps: ModuleDeps,
): DeviceRegistrar & { calls: CreateDeviceRequest[] } {
  const calls: CreateDeviceRequest[] = [];
  return {
    calls,
    register(req) {
      calls.push(req);
      const device = deps.repos.devices.create({
        id: deps.ids.next('device'),
        name: req.name,
        type: req.type,
        connection: req.connection,
        capabilities: req.capabilities,
        metadata: req.metadata ?? {},
        adapterConfig: req.adapterConfig ?? {},
        groupIds: req.groupIds ?? [],
        status: 'unknown',
        initialState: req.initialState ?? {},
        stateId: 'st_test',
        at: deps.clock.nowIso(),
      });
      deps.bus.publish({ type: 'device.created', device, at: deps.clock.nowIso() });
      return device;
    },
  };
}
