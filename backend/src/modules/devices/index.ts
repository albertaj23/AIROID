/**
 * Device registry (BE-003; FR-DEV-01…06, FR-LOG-01 via bus events).
 *
 *   const devices = createDevicesModule(deps, { adapters });   // adapters: protocol module
 *   devices.routes → listDevices, createDevice, getDevice, updateDevice, deleteDevice
 *   devices.register(request) → the POST /devices code path (discovery approval uses it)
 *
 * New devices start with status "unknown"; the protocol module attaches them to their adapter
 * when it sees `device.created`. Bus events: device.created / device.changed / device.deleted,
 * plus group.changed for every group whose membership a device operation changed.
 */
import type { FastifyRequest } from 'fastify';
import type {
  CreateDeviceRequest,
  Device,
  DeviceListResponse,
  DeviceType,
  UpdateDeviceRequest,
} from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import { HOME_NETWORK_ID } from '../../core/repositories.js';
import type {
  AdapterAvailability,
  DeviceRegistrar,
  ModuleDeps,
  NexusModule,
} from '../../server/deps.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import { checkInitialState, requireAdapter, requireKnownGroups } from './validate.js';

export interface DevicesCollaborators {
  adapters: AdapterAvailability;
}

export type DevicesModule = NexusModule & DeviceRegistrar;

/** N10. */
export const MAX_DEVICES_PER_NETWORK = 200;

const notFound = (id: string) =>
  new NexusError('NOT_FOUND', `Device ${id} not found`, { deviceId: id });

export function createDevicesModule(deps: ModuleDeps, collab: DevicesCollaborators): DevicesModule {
  const { repos, bus, clock, ids, log } = deps;
  const access = createAccess(repos);

  /** Publishes group.changed for each group whose member list differs between before and after. */
  const publishMembershipChanges = (before: string[], after: string[], at: string) => {
    const a = new Set(before);
    const b = new Set(after);
    const touched = [...before.filter((g) => !b.has(g)), ...after.filter((g) => !a.has(g))];
    for (const groupId of touched.sort()) {
      const group = repos.groups.get(groupId);
      if (group) bus.publish({ type: 'group.changed', groupId, group, deleted: false, at });
    }
  };

  const register = (request: CreateDeviceRequest): Device => {
    requireAdapter(collab.adapters, request);
    const initialState = request.initialState ?? {};
    checkInitialState(request.capabilities, initialState);
    const groupIds = request.groupIds ?? [];
    const at = clock.nowIso();
    const device = repos.transaction(() => {
      const networkId = request.networkId ?? HOME_NETWORK_ID;
      requireKnownGroups(repos, groupIds, networkId);
      if (
        repos.devices.list().filter((d) => d.networkId === networkId).length >=
        MAX_DEVICES_PER_NETWORK
      )
        throw new NexusError(
          'CONFLICT',
          `A network holds at most ${MAX_DEVICES_PER_NETWORK} devices`,
          { reason: 'device_limit', networkId },
        );
      const id = ids.next('device');
      return repos.devices.create({
        id,
        stateId: id.replace(/^dev_/, 'st_'),
        name: request.name,
        type: request.type,
        connection: request.connection,
        capabilities: request.capabilities,
        metadata: request.metadata ?? {},
        adapterConfig: request.adapterConfig ?? {},
        groupIds,
        status: 'unknown',
        initialState,
        at,
        networkId,
      });
    });
    log.info(
      { deviceId: device.id, type: device.type, connection: device.connection },
      'device registered',
    );
    bus.publish({ type: 'device.created', device, at });
    publishMembershipChanges([], device.groupIds, at);
    return device;
  };

  const withState = (device: Device): Device => {
    const state = repos.states.get(device.id);
    return state ? { ...device, state } : device;
  };
  const idParam = (req: FastifyRequest) => (req.params as { id: string }).id;

  return {
    name: 'devices',
    register,
    routes: (scope) => {
      route(scope, 'listDevices', async (req): Promise<DeviceListResponse> => {
        const q = req.query as { include?: 'state'; type?: DeviceType; groupId?: string };
        const session = sessionOf(req);
        const items = repos.devices.list({
          withState: q.include === 'state',
          ...(q.type ? { type: q.type } : {}),
          ...(q.groupId ? { groupId: q.groupId } : {}),
        });
        return { items: items.filter((d) => access.canSeeDevice(session, d.id)) };
      });

      route(
        scope,
        'createDevice',
        async (req, reply) => {
          const body = req.body as CreateDeviceRequest;
          const networkId = access.targetNetwork(sessionOf(req), body.networkId);
          // A UDP device needs a key, which only provisioning issues (ADR-0013).
          if (body.connection === 'udp')
            throw new NexusError(
              'ADAPTER_UNAVAILABLE',
              'Add UDP devices with POST /devices/udp/provision',
              { connection: 'udp' },
            );
          const device = register({ ...body, networkId });
          reply.code(201);
          return device;
        },
        { access },
      );

      route(scope, 'getDevice', async (req) => {
        const id = idParam(req);
        access.requireDevice(sessionOf(req), id);
        const device = repos.devices.get(id, { withState: true });
        if (!device) throw notFound(id);
        return device;
      });

      route(
        scope,
        'updateDevice',
        async (req) => {
          const id = idParam(req);
          const body = req.body as UpdateDeviceRequest;
          const at = clock.nowIso();
          access.requireManageDevice(sessionOf(req), id);
          const { before, device } = repos.transaction(() => {
            const current = repos.devices.get(id);
            if (!current) throw notFound(id);
            if (body.groupIds) requireKnownGroups(repos, body.groupIds, current.networkId);
            const updated = repos.devices.update(
              id,
              {
                ...(body.name !== undefined ? { name: body.name } : {}),
                ...(body.type !== undefined ? { type: body.type } : {}),
                ...(body.metadata !== undefined ? { metadata: body.metadata } : {}),
                ...(body.groupIds !== undefined ? { groupIds: body.groupIds } : {}),
              },
              at,
            );
            if (!updated) throw notFound(id);
            return { before: current, device: updated };
          });
          bus.publish({ type: 'device.changed', device, at });
          publishMembershipChanges(before.groupIds, device.groupIds, at);
          const [from] = before.groupIds;
          const [to] = device.groupIds;
          if (from !== to)
            bus.publish({
              type: 'device.moved',
              deviceId: id,
              ...(from ? { fromGroupId: from } : {}),
              ...(to ? { toGroupId: to } : {}),
              at,
            });
          return withState(device);
        },
        { access },
      );

      route(
        scope,
        'deleteDevice',
        async (req, reply) => {
          const id = idParam(req);
          const at = clock.nowIso();
          access.requireManageDevice(sessionOf(req), id);
          const device = repos.transaction(() => {
            const current = repos.devices.get(id);
            if (!current || !repos.devices.delete(id)) throw notFound(id);
            return current;
          });
          log.info({ deviceId: id }, 'device removed');
          bus.publish({ type: 'device.deleted', deviceId: id, device, at });
          publishMembershipChanges(device.groupIds, [], at);
          return reply.code(204).send();
        },
        { access },
      );
    },
  };
}
