/**
 * Device groups (BE-003; FR-DEV-07).
 *
 *   const groups = createGroupsModule(deps);
 *   groups.routes → listGroups, createGroup, updateGroup, deleteGroup, setGroupMembers,
 *                   addGroupMembers, removeGroupMember
 *
 * Every change publishes `group.changed` (with the group, or `deleted: true`). A membership change
 * also bumps the `rev` of every device that joined or left (in the same transaction) and publishes
 * `device.changed` for it, so a client that missed `group:changed` still converges from a snapshot
 * (ADR-0004; harness finding HAR-001 #1).
 *
 * Groups are exclusive (ADR-0011): a device joining a group leaves its old one (the repository
 * enforces it). Every device whose group changed gets `device.moved`, and every group it left
 * gets `group.changed` too.
 */
import type { FastifyRequest } from 'fastify';
import type { Device, Group, GroupMembershipChange, MovedDevice } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';

interface CreateBody {
  name: string;
  description?: string;
  deviceIds?: string[];
  networkId?: string;
}
interface UpdateBody {
  name?: string;
  description?: string;
}

export type GroupsModule = NexusModule;

const notFound = (id: string) =>
  new NexusError('NOT_FOUND', `Group ${id} not found`, { groupId: id });

/** "a, b, c" capped so an ErrorBody message stays well under 512 characters. */
const listForMessage = (items: readonly string[], max = 5): string =>
  items.length > max
    ? `${items.slice(0, max).join(', ')} and ${items.length - max} more`
    : items.join(', ');

export function createGroupsModule(deps: ModuleDeps): GroupsModule {
  const { repos, bus, clock, ids, log } = deps;
  const access = createAccess(repos);

  /**
   * Unknown device ids in a body are a validation error (400), not a 404; a device of another
   * network is unknown.
   */
  const requireKnownDevices = (deviceIds: readonly string[], networkId: string | undefined) => {
    const unknown = [...new Set(deviceIds)].filter(
      (d) => repos.devices.networkIdOf(d) !== networkId,
    );
    if (unknown.length)
      throw new NexusError('VALIDATION_FAILED', `Unknown device ids: ${listForMessage(unknown)}`, {
        deviceIds: unknown,
      });
  };
  const networkOfGroup = (id: string) => repos.groups.get(id)?.networkId;
  /** A new group of a network may be granted to some accounts by itself (D4). */
  const announceGrants = (group: Group, at: string) => {
    const userIds = repos.userGroups
      .list()
      .filter((u) => u.deviceGroupIds.includes(group.id))
      .flatMap((u) => u.userIds);
    if (userIds.length > 0)
      bus.publish({ type: 'access.updated', userIds: [...new Set(userIds)], at });
  };
  const changed = (group: Group, at: string) =>
    bus.publish({ type: 'group.changed', groupId: group.id, group, deleted: false, at });
  const idParam = (req: FastifyRequest) => (req.params as { id: string }).id;
  /** Bumps rev of devices whose membership changed; call inside the same transaction. */
  const touchDevices = (deviceIds: Iterable<string>, at: string): Device[] => {
    const out: Device[] = [];
    for (const d of new Set(deviceIds)) {
      const updated = repos.devices.update(d, {}, at);
      if (updated) out.push(updated);
    }
    return out;
  };
  const publishDevices = (devices: Device[], at: string) => {
    for (const device of devices) bus.publish({ type: 'device.changed', device, at });
  };
  /** Current group of each device (at most one), read before a membership change. */
  const groupOf = (deviceIds: Iterable<string>) => {
    const m = new Map<string, string | undefined>();
    for (const d of new Set(deviceIds)) m.set(d, repos.devices.get(d)?.groupIds[0]);
    return m;
  };
  /**
   * After a change: publish `device.moved` for every device whose group differs from `before`, and
   * `group.changed` for every *other* group a device left (the target group publishes its own).
   */
  const announceMoves = (before: Map<string, string | undefined>, targetId: string, at: string) => {
    const leftGroups = new Set<string>();
    for (const [deviceId, from] of [...before].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const to = repos.devices.get(deviceId)?.groupIds[0];
      if (from === to) continue;
      bus.publish({
        type: 'device.moved',
        deviceId,
        ...(from ? { fromGroupId: from } : {}),
        ...(to ? { toGroupId: to } : {}),
        at,
      });
      if (from && from !== targetId) leftGroups.add(from);
    }
    for (const g of [...leftGroups].sort()) {
      const group = repos.groups.get(g);
      if (group) changed(group, at);
    }
  };
  const symmetricDiff = (a: readonly string[], b: readonly string[]) => {
    const sa = new Set(a);
    const sb = new Set(b);
    return [...a.filter((x) => !sb.has(x)), ...b.filter((x) => !sa.has(x))];
  };

  /**
   * One membership call of ADR-0012 in one transaction. `apply` changes the repository; only the
   * named devices whose group differs afterwards are bumped, announced and listed in `moved`.
   * A call that changes nothing publishes nothing.
   */
  const changeMembership = (
    id: string,
    deviceIds: readonly string[],
    apply: (at: string) => Group,
  ): GroupMembershipChange => {
    const at = clock.nowIso();
    const { group, touched, before, moved } = repos.transaction(() => {
      const prev = groupOf(deviceIds);
      const g = apply(at);
      const diff: MovedDevice[] = [...prev.keys()].sort().flatMap((deviceId) => {
        const from = prev.get(deviceId);
        const to = repos.devices.get(deviceId)?.groupIds[0];
        if (from === to) return [];
        return [
          { deviceId, ...(from ? { fromGroupId: from } : {}), ...(to ? { toGroupId: to } : {}) },
        ];
      });
      const bumped = touchDevices(
        diff.map((m) => m.deviceId),
        at,
      );
      return { group: g, touched: bumped, before: prev, moved: diff };
    });
    if (moved.length) {
      changed(group, at);
      publishDevices(touched, at);
      announceMoves(before, id, at);
    }
    return { group, moved };
  };

  return {
    name: 'groups',
    routes: (scope) => {
      route(scope, 'listGroups', async (req) => {
        const session = sessionOf(req);
        return { items: repos.groups.list().filter((g) => access.canControlGroup(session, g.id)) };
      });

      route(
        scope,
        'createGroup',
        async (req, reply) => {
          const body = req.body as CreateBody;
          const at = clock.nowIso();
          const networkId = access.targetNetwork(sessionOf(req), (body as CreateBody).networkId);
          const { group, touched, before } = repos.transaction(() => {
            requireKnownDevices(body.deviceIds ?? [], networkId);
            const prev = groupOf(body.deviceIds ?? []);
            const g = repos.groups.create({
              id: ids.next('group'),
              name: body.name,
              ...(body.description !== undefined ? { description: body.description } : {}),
              deviceIds: body.deviceIds ?? [],
              at,
              networkId,
            });
            return { group: g, touched: touchDevices(g.deviceIds, at), before: prev };
          });
          log.info({ groupId: group.id }, 'group created');
          changed(group, at);
          publishDevices(touched, at);
          announceMoves(before, group.id, at);
          announceGrants(group, at);
          reply.code(201);
          return group;
        },
        { access },
      );

      route(
        scope,
        'updateGroup',
        async (req) => {
          const id = idParam(req);
          const body = req.body as UpdateBody;
          const at = clock.nowIso();
          access.requireManageGroup(sessionOf(req), id);
          const group = repos.groups.update(
            id,
            {
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.description !== undefined ? { description: body.description } : {}),
            },
            at,
          );
          if (!group) throw notFound(id);
          changed(group, at);
          return group;
        },
        { access },
      );

      route(
        scope,
        'deleteGroup',
        async (req, reply) => {
          const id = idParam(req);
          const at = clock.nowIso();
          access.requireManageGroup(sessionOf(req), id);
          const { touched, before } = repos.transaction(() => {
            const existing = repos.groups.get(id);
            if (!existing) throw notFound(id);
            const prev = groupOf(existing.deviceIds);
            if (!repos.groups.delete(id)) throw notFound(id);
            return { touched: touchDevices(existing.deviceIds, at), before: prev };
          });
          log.info({ groupId: id }, 'group deleted');
          bus.publish({ type: 'group.changed', groupId: id, deleted: true, at });
          publishDevices(touched, at);
          announceMoves(before, id, at);
          return reply.code(204).send();
        },
        { access },
      );

      route(
        scope,
        'setGroupMembers',
        async (req) => {
          const id = idParam(req);
          const { deviceIds } = req.body as { deviceIds: string[] };
          const at = clock.nowIso();
          access.requireManageGroup(sessionOf(req), id);
          const { group, touched, moved } = repos.transaction(() => {
            const before = repos.groups.get(id);
            if (!before) throw notFound(id);
            requireKnownDevices(deviceIds, before.networkId);
            const prev = groupOf([...before.deviceIds, ...deviceIds]);
            const g = repos.groups.setMembers(id, deviceIds, at);
            if (!g) throw notFound(id);
            return {
              group: g,
              touched: touchDevices(symmetricDiff(before.deviceIds, g.deviceIds), at),
              moved: prev,
            };
          });
          changed(group, at);
          publishDevices(touched, at);
          announceMoves(moved, id, at);
          return group;
        },
        { access },
      );

      route(
        scope,
        'addGroupMembers',
        async (req) => {
          const id = idParam(req);
          const { deviceIds } = req.body as { deviceIds: string[] };
          access.requireManageGroup(sessionOf(req), id);
          return changeMembership(id, deviceIds, (at) => {
            if (!repos.groups.get(id)) throw notFound(id);
            requireKnownDevices(deviceIds, networkOfGroup(id));
            const group = repos.groups.addMembers(id, deviceIds, at);
            if (!group) throw notFound(id);
            return group;
          });
        },
        { access },
      );

      route(
        scope,
        'removeGroupMember',
        async (req) => {
          const { id, deviceId } = req.params as { id: string; deviceId: string };
          access.requireManageGroup(sessionOf(req), id);
          return changeMembership(id, [deviceId], (at) => {
            if (!repos.groups.get(id)) throw notFound(id);
            const group = repos.groups.removeMember(id, deviceId, at);
            if (!group)
              throw new NexusError('NOT_FOUND', `Device ${deviceId} is not in group ${id}`, {
                groupId: id,
                deviceId,
              });
            return group;
          });
        },
        { access },
      );
    },
  };
}
