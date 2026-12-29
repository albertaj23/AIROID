/**
 * UDP device provisioning (ADR-0013, admin only): register a device, issue, rotate and revoke its
 * key. The sockets and sessions live in adapters/udp; this module reaches them through `UdpLink`.
 */
import type { FastifyRequest } from 'fastify';
import type {
  Device,
  ProvisionUdpDeviceRequest,
  UdpConnect,
  UdpDeviceCredentials,
  UdpEndpoint,
  UdpRelayEndpoint,
  UdpVia,
} from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { DeviceRegistrar, ModuleDeps, NexusModule } from '../../server/deps.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import type { UdpKeyStore } from './keys.js';

export * from './keys.js';

export interface UdpLink {
  /** Undefined when the listener is off (or could not bind). */
  direct(): UdpEndpoint | undefined;
  relay(): UdpRelayEndpoint | undefined;
  /** Drops the device's sessions (revoke, key rotation, deletion). */
  forget(deviceId: string): void;
}

export interface UdpCollaborators {
  registrar: DeviceRegistrar;
  keys: UdpKeyStore;
  link: UdpLink;
}

export function createUdpModule(deps: ModuleDeps, collab: UdpCollaborators): NexusModule {
  const { repos, bus, log } = deps;
  const { registrar, keys, link } = collab;
  let unsubscribe: (() => void) | undefined;

  const access = createAccess(deps.repos);
  const connectFor = (via: UdpVia): UdpConnect => {
    if (via === 'direct') {
      const endpoint = link.direct();
      if (endpoint) return { mode: 'direct', ...endpoint };
    } else {
      const endpoint = link.relay();
      if (endpoint) return { mode: 'relay', ...endpoint };
    }
    throw new NexusError(
      'ADAPTER_UNAVAILABLE',
      via === 'direct'
        ? 'The UDP listener is not enabled on this hub (NEXUS_UDP=1)'
        : 'No relay is configured on this hub (NEXUS_RELAY_URL)',
      { via },
    );
  };

  const udpDevice = (req: FastifyRequest): Device => {
    const { id } = req.params as { id: string };
    const device = repos.devices.get(id, { withState: true });
    if (!device) throw new NexusError('NOT_FOUND', `Device ${id} not found`, { deviceId: id });
    if (device.connection !== 'udp')
      throw new NexusError('ADAPTER_UNAVAILABLE', `Device ${id} is not a UDP device`, {
        deviceId: id,
      });
    return device;
  };

  return {
    name: 'udp',
    async start() {
      unsubscribe = bus.on('device.deleted', (e) => link.forget(e.deviceId));
    },
    async stop() {
      unsubscribe?.();
    },
    routes: (scope) => {
      route(
        scope,
        'provisionUdpDevice',
        async (req, reply): Promise<UdpDeviceCredentials> => {
          const actor = sessionOf(req).user.id;
          const body = req.body as ProvisionUdpDeviceRequest;
          const { name, type, via } = body;
          const networkId = access.targetNetwork(sessionOf(req), body.networkId);
          const connect = connectFor(via);
          keys.ensureReady();
          const { key, device } = repos.transaction(() => {
            const created = registrar.register({
              name,
              type,
              connection: 'udp',
              networkId,
              // Filled by the device's first `hello`.
              capabilities: [],
              adapterConfig: { via },
            });
            return { device: created, key: keys.issue(created.id) };
          });
          log.info({ deviceId: device.id, via, actor }, 'udp device provisioned');
          reply.code(201);
          return { device, key, connect };
        },
        { access },
      );

      route(
        scope,
        'rotateUdpDeviceKey',
        async (req): Promise<UdpDeviceCredentials> => {
          const actor = sessionOf(req).user.id;
          access.requireManageDevice(sessionOf(req), (req.params as { id: string }).id);
          const device = udpDevice(req);
          const connect = connectFor(device.adapterConfig.via === 'relay' ? 'relay' : 'direct');
          const key = keys.issue(device.id);
          link.forget(device.id);
          log.info({ deviceId: device.id, actor }, 'udp device key rotated');
          return { device: repos.devices.get(device.id, { withState: true })!, key, connect };
        },
        { access },
      );

      route(
        scope,
        'revokeUdpDeviceKey',
        async (req, reply) => {
          const actor = sessionOf(req).user.id;
          access.requireManageDevice(sessionOf(req), (req.params as { id: string }).id);
          const device = udpDevice(req);
          // Idempotent: revoking a revoked key is still 204.
          if (keys.revoke(device.id))
            log.info({ deviceId: device.id, actor }, 'udp device key revoked');
          link.forget(device.id);
          return reply.code(204).send();
        },
        { access },
      );
    },
  };
}
