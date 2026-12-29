/**
 * In-memory Repositories (A-004). Used by unit tests and by Wave 2 modules before the SQLite
 * implementation (BE-001) is merged. Must pass tests/contract/repositories.contract.ts.
 */
import type {
  AccountEvent,
  CommandRecord,
  Device,
  DeviceState,
  EventRecord,
  Group,
  Network,
  UserGroup,
} from '@nexus/contracts';
import { NexusError } from '../errors.js';
import {
  HOME_NETWORK_ID,
  HOME_NETWORK_NAME,
  type AccessCodeRecord,
  type NetworkMemberRecord,
  type Page,
  type PageRequest,
  type Repositories,
  type AccountTokenRecord,
  type GoogleIdentityRecord,
  type SessionRecord,
  type StateChangeResult,
  type UserRecord,
  type UdpKeyRecord,
} from '../repositories.js';

type DeviceRow = Omit<Device, 'groupIds' | 'state'>;
type GroupRow = Omit<Group, 'deviceIds'> & { networkId: string };
type UserGroupRow = UserGroup & {
  networkId: string;
  autoAddMembers: boolean;
  autoGrantGroups: boolean;
};
interface Store {
  accessCodes: Map<string, AccessCodeRecord>;
  /** userId → when an account that was never used may be removed. */
  unusedUsers: Map<string, string>;
  networks: Map<string, Network>;
  memberships: Map<string, NetworkMemberRecord>; // `${networkId}|${userId}`
  commandNetworks: Map<string, string>;
  eventNetworks: Map<string, string>;
  devices: Map<string, DeviceRow>;
  states: Map<string, DeviceState>;
  members: Set<string>; // `${groupId}|${deviceId}`
  groups: Map<string, GroupRow>;
  commands: Map<string, CommandRecord>;
  events: Map<string, EventRecord>;
  users: Map<string, UserRecord>;
  sessions: Map<string, SessionRecord>;
  tokens: Map<string, AccountTokenRecord>;
  google: Map<string, GoogleIdentityRecord>;
  accountEvents: Map<string, AccountEvent>;
  udpKeys: Map<string, UdpKeyRecord>;
  userGroups: Map<string, UserGroupRow>;
}

const clone = <T>(v: T): T => structuredClone(v);
const byIdAsc = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const memberKey = (g: string, d: string) => `${g}|${d}`;
const sortKeys = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => byIdAsc(a, b)));

function page<T extends { id: string }>(all: T[], req: PageRequest): Page<T> {
  const sorted = all
    .filter((x) => (req.before ? x.id < req.before : true))
    .sort((a, b) => byIdAsc(b.id, a.id));
  const items = sorted.slice(0, req.limit);
  const last = items.at(-1);
  return sorted.length > req.limit && last
    ? { items: clone(items), nextCursor: last.id }
    : { items: clone(items) };
}

/** Migration 0008 makes Home in every database; so does this. */
const homeNetwork = (): Network => ({
  id: HOME_NETWORK_ID,
  name: HOME_NETWORK_NAME,
  approveJoins: false,
  activityAccess: 'members',
  createdAt: '2026-12-28T00:00:00.000Z',
  updatedAt: '2026-12-28T00:00:00.000Z',
});

export function createMemoryRepositories(): Repositories {
  let s: Store = {
    devices: new Map(),
    states: new Map(),
    members: new Set(),
    groups: new Map(),
    accessCodes: new Map(),
    unusedUsers: new Map(),
    commands: new Map(),
    events: new Map(),
    users: new Map(),
    sessions: new Map(),
    tokens: new Map(),
    google: new Map(),
    accountEvents: new Map(),
    udpKeys: new Map(),
    userGroups: new Map(),
    networks: new Map([[HOME_NETWORK_ID, homeNetwork()]]),
    memberships: new Map(),
    commandNetworks: new Map(),
    eventNetworks: new Map(),
  };

  /** Groups are exclusive (ADR-0011): drop a device's membership in every group. */
  const leaveAllGroups = (deviceId: string) => {
    for (const k of [...s.members]) if (k.endsWith(`|${deviceId}`)) s.members.delete(k);
  };
  const oneGroupAtMost = (groupIds: readonly string[]) => {
    if (new Set(groupIds).size > 1)
      throw new NexusError('VALIDATION_FAILED', 'A device can be in only one group');
  };
  const groupIdsOf = (deviceId: string) =>
    [...s.members]
      .map((k) => k.split('|'))
      .filter(([, d]) => d === deviceId)
      .map(([g]) => g!)
      .sort(byIdAsc);
  const deviceIdsOf = (groupId: string) =>
    [...s.members]
      .map((k) => k.split('|'))
      .filter(([g]) => g === groupId)
      .map(([, d]) => d!)
      .sort(byIdAsc);
  const view = (row: DeviceRow, withState?: boolean): Device => {
    const d: Device = { ...clone(row), groupIds: groupIdsOf(row.id) };
    const st = s.states.get(row.id);
    if (withState && st) d.state = clone(st);
    return d;
  };
  const groupView = (row: GroupRow): Group => ({ ...clone(row), deviceIds: deviceIdsOf(row.id) });
  const userGroupView = (row: UserGroupRow): UserGroup => {
    const { autoAddMembers, autoGrantGroups, ...rest } = row;
    void autoAddMembers;
    void autoGrantGroups;
    return clone(rest);
  };
  const requireNetwork = (id: string) => {
    if (!s.networks.has(id))
      throw new NexusError('NOT_FOUND', `Network ${id} not found`, { networkId: id });
  };
  const requireGroups = (ids: readonly string[], networkId: string) => {
    for (const g of ids)
      if (s.groups.get(g)?.networkId !== networkId)
        throw new NexusError('NOT_FOUND', `Group ${g} not found`, { groupId: g });
  };
  const requireDevices = (ids: readonly string[], networkId?: string) => {
    for (const d of ids) {
      const row = s.devices.get(d);
      if (!row || (networkId !== undefined && row.networkId !== networkId))
        throw new NexusError('NOT_FOUND', `Device ${d} not found`, { deviceId: d });
    }
  };
  const emailTaken = (email: string, except?: string) =>
    [...s.users.values()].some((u) => u.email === email && u.id !== except);
  const emailConflict = () => new NexusError('CONFLICT', 'Another account uses this email');
  const groupNameTaken = (networkId: string, name: string, except?: string) =>
    [...s.groups.values()].some(
      (g) => g.networkId === networkId && g.name === name && g.id !== except,
    );

  const userGroupNameTaken = (networkId: string, name: string, except?: string) =>
    [...s.userGroups.values()].some(
      (g) => g.networkId === networkId && g.name === name && g.id !== except,
    );
  const newestNetwork = (rows: { id: string }[], networks: Map<string, string>) =>
    rows
      .filter((r) => networks.has(r.id))
      .sort((a, b) => byIdAsc(b.id, a.id))
      .map((r) => networks.get(r.id))[0];
  const commandNetworkOfDevice = (deviceId: string) =>
    newestNetwork(
      [...s.commands.values()].filter((c) => c.deviceId === deviceId),
      s.commandNetworks,
    );
  const eventNetworkOfDevice = (deviceId: string) =>
    newestNetwork(
      [...s.events.values()].filter((e) => e.deviceId === deviceId),
      s.eventNetworks,
    );
  /** As SQLite reads an actor: the account's current name, or nothing once it is gone. */
  const shown = <T extends { actor?: { id: string; username: string } }>(record: T): T => {
    const { actor, ...rest } = clone(record);
    const username = actor && s.users.get(actor.id)?.username;
    return (actor && username ? { ...rest, actor: { id: actor.id, username } } : rest) as T;
  };
  const shownPage = <T extends { actor?: { id: string; username: string } }>(p: Page<T>) => ({
    ...p,
    items: p.items.map(shown),
  });
  const requireUsers = (ids: string[]) => {
    for (const u of ids)
      if (!s.users.has(u)) throw new NexusError('NOT_FOUND', `User ${u} not found`, { userId: u });
  };
  const sortedSet = (ids: string[]) => [...new Set(ids)].sort(byIdAsc);

  const transaction = <T>(fn: () => T): T => {
    const snapshot = clone(s);
    try {
      return fn();
    } catch (e) {
      s = snapshot;
      throw e;
    }
  };

  const usable = (c: AccessCodeRecord, now: string) =>
    !c.revokedAt && c.expiresAt > now && c.uses < c.maxUses;
  /** Signed up, never used and out of time (BE-016). */
  const unused = (u: UserRecord, now: string) => {
    const expires = s.unusedUsers.get(u.id);
    return (
      expires !== undefined &&
      expires < now &&
      u.role === 'member' &&
      u.status === 'active' &&
      ![...s.memberships.values()].some((m) => m.userId === u.id)
    );
  };

  const repos: Repositories = {
    transaction,
    accessCodes: {
      create: (c) => {
        if (c.networkId !== undefined) requireNetwork(c.networkId);
        s.accessCodes.set(c.id, clone(c));
      },
      get: (id) => clone(s.accessCodes.get(id)),
      findByMac: (mac) => clone([...s.accessCodes.values()].find((c) => c.codeMac === mac)),
      listUsable: (kind, now, networkId) =>
        clone(
          [...s.accessCodes.values()]
            .filter(
              (c) =>
                c.kind === kind &&
                (networkId === undefined || c.networkId === networkId) &&
                usable(c, now),
            )
            .sort((a, b) => byIdAsc(b.id, a.id)),
        ),
      use: (id, now) => {
        const c = s.accessCodes.get(id);
        if (!c || !usable(c, now)) return false;
        c.uses += 1;
        return true;
      },
      revoke: (id, at) => {
        const c = s.accessCodes.get(id);
        if (!c || c.revokedAt) return false;
        c.revokedAt = at;
        return true;
      },
      revokeForNetwork: (networkId, at) => {
        let n = 0;
        for (const c of s.accessCodes.values())
          if (c.networkId === networkId && !c.revokedAt) {
            c.revokedAt = at;
            n += 1;
          }
        return n;
      },
      purge: (now) => {
        let n = 0;
        for (const [id, c] of s.accessCodes)
          if (!usable(c, now)) n += Number(s.accessCodes.delete(id));
        return n;
      },
    },
    networks: {
      create: (input) => {
        if (s.networks.has(input.id))
          throw new NexusError('CONFLICT', `Network ${input.id} exists`);
        const n: Network = {
          id: input.id,
          name: input.name,
          approveJoins: input.approveJoins ?? false,
          activityAccess: 'members',
          createdAt: input.at,
          updatedAt: input.at,
        };
        s.networks.set(n.id, n);
        return clone(n);
      },
      get: (id) => clone(s.networks.get(id)),
      list: () =>
        clone(
          [...s.networks.values()].sort((a, b) => byIdAsc(a.name, b.name) || byIdAsc(a.id, b.id)),
        ),
      update: (id, patch, at) => {
        const n = s.networks.get(id);
        if (!n) return undefined;
        if (patch.name !== undefined) n.name = patch.name;
        if (patch.approveJoins !== undefined) n.approveJoins = patch.approveJoins;
        if (patch.activityAccess !== undefined) n.activityAccess = patch.activityAccess;
        n.updatedAt = at;
        return clone(n);
      },
      delete: (id) => {
        if (!s.networks.has(id)) return false;
        if ([...s.devices.values()].some((d) => d.networkId === id))
          throw new NexusError('CONFLICT', 'This network still has devices', { networkId: id });
        for (const [g, row] of s.groups) if (row.networkId === id) s.groups.delete(g);
        for (const [g, row] of s.userGroups) if (row.networkId === id) s.userGroups.delete(g);
        for (const [k, m] of s.memberships) if (m.networkId === id) s.memberships.delete(k);
        for (const [c, n] of s.commandNetworks)
          if (n === id) {
            s.commands.delete(c);
            s.commandNetworks.delete(c);
          }
        for (const [e, n] of s.eventNetworks)
          if (n === id) {
            s.events.delete(e);
            s.eventNetworks.delete(e);
          }
        for (const [c, row] of s.accessCodes) if (row.networkId === id) s.accessCodes.delete(c);
        return s.networks.delete(id);
      },
      member: (networkId, userId) => clone(s.memberships.get(`${networkId}|${userId}`)),
      members: (networkId) =>
        clone(
          [...s.memberships.values()]
            .filter((m) => m.networkId === networkId)
            .sort((a, b) => byIdAsc(a.joinedAt, b.joinedAt) || byIdAsc(a.userId, b.userId)),
        ),
      membershipsOf: (userId) =>
        clone(
          [...s.memberships.values()]
            .filter((m) => m.userId === userId)
            .sort((a, b) => byIdAsc(a.networkId, b.networkId)),
        ),
      putMember: (input) =>
        transaction(() => {
          requireNetwork(input.networkId);
          requireUsers([input.userId]);
          const key = `${input.networkId}|${input.userId}`;
          const prev = s.memberships.get(key);
          const next: NetworkMemberRecord = {
            networkId: input.networkId,
            userId: input.userId,
            role: input.role,
            status: input.status,
            joinedAt: prev?.joinedAt ?? input.at,
            canSeeActivity: input.canSeeActivity ?? prev?.canSeeActivity ?? false,
          };
          s.memberships.set(key, next);
          s.unusedUsers.delete(input.userId);
          if (next.status === 'active' && prev?.status !== 'active')
            for (const g of s.userGroups.values())
              if (g.networkId === input.networkId && g.autoAddMembers)
                g.userIds = sortedSet([...g.userIds, input.userId]);
          return clone(next);
        }),
      removeMember: (networkId, userId) => {
        if (!s.memberships.delete(`${networkId}|${userId}`)) return false;
        for (const g of s.userGroups.values())
          if (g.networkId === networkId) g.userIds = g.userIds.filter((u) => u !== userId);
        return true;
      },
    },
    userGroups: {
      create: (input) => {
        const networkId = input.networkId ?? HOME_NETWORK_ID;
        requireNetwork(networkId);
        if (userGroupNameTaken(networkId, input.name))
          throw new NexusError('CONFLICT', `User group name "${input.name}" is taken`);
        requireUsers(input.userIds);
        requireGroups(input.deviceGroupIds, networkId);
        const g: UserGroupRow = {
          id: input.id,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          userIds: sortedSet(input.userIds),
          deviceGroupIds: sortedSet(input.deviceGroupIds),
          networkId,
          autoAddMembers: input.autoAddMembers ?? false,
          autoGrantGroups: input.autoGrantGroups ?? false,
        };
        s.userGroups.set(g.id, g);
        return userGroupView(g);
      },
      get: (id) => {
        const g = s.userGroups.get(id);
        return g ? userGroupView(g) : undefined;
      },
      list: () =>
        [...s.userGroups.values()].sort((a, b) => byIdAsc(a.name, b.name)).map(userGroupView),
      update: (id, patch) => {
        const g = s.userGroups.get(id);
        if (!g) return undefined;
        if (patch.name !== undefined && userGroupNameTaken(g.networkId, patch.name, id))
          throw new NexusError('CONFLICT', `User group name "${patch.name}" is taken`);
        if (patch.name !== undefined) g.name = patch.name;
        if (patch.description !== undefined) g.description = patch.description;
        return userGroupView(g);
      },
      setMembers: (id, userIds) => {
        const g = s.userGroups.get(id);
        if (!g) return undefined;
        requireUsers(userIds);
        if (g.userIds.some((u) => !userIds.includes(u))) g.autoAddMembers = false;
        g.userIds = sortedSet(userIds);
        return userGroupView(g);
      },
      setGrants: (id, deviceGroupIds) => {
        const g = s.userGroups.get(id);
        if (!g) return undefined;
        requireGroups(deviceGroupIds, g.networkId);
        if (g.deviceGroupIds.some((x) => !deviceGroupIds.includes(x))) g.autoGrantGroups = false;
        g.deviceGroupIds = sortedSet(deviceGroupIds);
        return userGroupView(g);
      },
      delete: (id) => s.userGroups.delete(id),
      grantedGroupIds: (userId) =>
        sortedSet(
          [...s.userGroups.values()]
            .filter((g) => g.userIds.includes(userId))
            .flatMap((g) => g.deviceGroupIds),
        ),
    },
    udpKeys: {
      get: (deviceId) => clone(s.udpKeys.get(deviceId)),
      put: (record) => {
        requireDevices([record.deviceId]);
        s.udpKeys.set(record.deviceId, clone(record));
      },
      revoke: (deviceId, at) => {
        const k = s.udpKeys.get(deviceId);
        if (!k || k.revokedAt) return false;
        Object.assign(k, { ciphertext: '', nonce: '', revokedAt: at });
        return true;
      },
    },
    devices: {
      groupIdOf: (id) => groupIdsOf(id)[0],
      networkIdOf: (id) => s.devices.get(id)?.networkId,
      create: (input) =>
        transaction(() => {
          if (s.devices.has(input.id))
            throw new NexusError('CONFLICT', `Device ${input.id} exists`);
          const networkId = input.networkId ?? HOME_NETWORK_ID;
          requireNetwork(networkId);
          requireGroups(input.groupIds, networkId);
          oneGroupAtMost(input.groupIds);
          const row: DeviceRow = {
            id: input.id,
            name: input.name,
            type: input.type,
            status: input.status,
            connection: input.connection,
            capabilities: clone(input.capabilities),
            metadata: clone(input.metadata),
            adapterConfig: clone(input.adapterConfig),
            rev: 1,
            createdAt: input.at,
            updatedAt: input.at,
            networkId,
          };
          s.devices.set(row.id, row);
          s.states.set(row.id, {
            deviceId: row.id,
            version: 0,
            reported: clone(input.initialState),
            desired: {},
            updatedAt: input.at,
          });
          for (const g of new Set(input.groupIds)) s.members.add(memberKey(g, row.id));
          return view(row, true);
        }),
      get: (id, opts) => {
        const row = s.devices.get(id);
        return row ? view(row, opts?.withState) : undefined;
      },
      list: (filter = {}) =>
        [...s.devices.values()]
          .filter((d) => (filter.type ? d.type === filter.type : true))
          .filter((d) => (filter.groupId ? s.members.has(memberKey(filter.groupId, d.id)) : true))
          .sort((a, b) => byIdAsc(a.id, b.id))
          .map((d) => view(d, filter.withState)),
      update: (id, patch, at) =>
        transaction(() => {
          const row = s.devices.get(id);
          if (!row) return undefined;
          if (patch.groupIds) {
            requireGroups(patch.groupIds, row.networkId!);
            oneGroupAtMost(patch.groupIds);
            for (const k of [...s.members]) if (k.endsWith(`|${id}`)) s.members.delete(k);
            for (const g of new Set(patch.groupIds)) s.members.add(memberKey(g, id));
          }
          if (patch.name !== undefined) row.name = patch.name;
          if (patch.type !== undefined) row.type = patch.type;
          if (patch.metadata !== undefined) row.metadata = clone(patch.metadata);
          row.rev += 1;
          row.updatedAt = at;
          return view(row);
        }),
      setCapabilities: (id, capabilities, at) => {
        const row = s.devices.get(id);
        if (!row) return undefined;
        row.capabilities = clone(capabilities);
        row.rev += 1;
        row.updatedAt = at;
        return view(row);
      },
      delete: (id) =>
        transaction(() => {
          if (!s.devices.delete(id)) return false;
          s.states.delete(id);
          s.udpKeys.delete(id);
          for (const k of [...s.members]) if (k.endsWith(`|${id}`)) s.members.delete(k);
          return true;
        }),
    },
    states: {
      get: (deviceId) => clone(s.states.get(deviceId)),
      apply: (deviceId, change, at): StateChangeResult | undefined =>
        transaction(() => {
          const row = s.devices.get(deviceId);
          const st = s.states.get(deviceId);
          if (!row || !st) return undefined;
          const fingerprint = () =>
            JSON.stringify([sortKeys(st.reported), sortKeys(st.desired), row.status]);
          const before = fingerprint();
          const changed: string[] = [];
          for (const [k, v] of Object.entries(change.reported ?? {})) {
            if (st.reported[k] !== v) changed.push(k);
            st.reported[k] = v;
          }
          Object.assign(st.desired, change.desired ?? {});
          if (change.clearDesired === 'all') st.desired = {};
          else for (const k of change.clearDesired ?? []) delete st.desired[k];
          const statusChanged = change.status !== undefined && change.status !== row.status;
          if (change.status !== undefined) row.status = change.status;
          st.reported = sortKeys(st.reported);
          st.desired = sortKeys(st.desired);
          const noop = fingerprint() === before;
          if (!noop) {
            st.version += 1;
            st.updatedAt = at;
          }
          return {
            state: clone(st),
            status: row.status,
            changed: changed.sort(byIdAsc),
            statusChanged,
            noop,
          };
        }),
    },
    commands: {
      create: (record) => {
        if (s.commands.has(record.id))
          throw new NexusError('CONFLICT', `Command ${record.id} exists`);
        const key = record.idempotencyKey;
        if (
          key !== undefined &&
          [...s.commands.values()].some(
            (c) => c.deviceId === record.deviceId && c.idempotencyKey === key,
          )
        )
          throw new NexusError('CONFLICT', `Idempotency key ${key} already used`);
        s.commands.set(record.id, clone(record));
        const network = s.devices.get(record.deviceId)?.networkId;
        if (network) s.commandNetworks.set(record.id, network);
      },
      networkOf: (id) => s.commandNetworks.get(id),
      networkOfDevice: commandNetworkOfDevice,
      complete: (id, c) => {
        const cur = s.commands.get(id);
        if (!cur) return undefined;
        if (cur.status !== 'pending') return shown(cur);
        const next: CommandRecord = { ...cur, status: c.status, completedAt: c.completedAt };
        if (c.error) next.error = clone(c.error);
        if (c.resultVersion !== undefined) next.resultVersion = c.resultVersion;
        s.commands.set(id, next);
        return shown(next);
      },
      get: (id) => {
        const c = s.commands.get(id);
        return c ? shown(c) : undefined;
      },
      findByIdempotencyKey: (deviceId, key) => {
        const c = [...s.commands.values()].find(
          (x) => x.deviceId === deviceId && x.idempotencyKey === key,
        );
        return c ? shown(c) : undefined;
      },
      listByDevice: (deviceId, req) =>
        shownPage(
          page(
            [...s.commands.values()].filter((c) => c.deviceId === deviceId),
            req,
          ),
        ),
      pruneFinished: (before, limit) => {
        const victims = [...s.commands.values()]
          .filter((c) => c.status !== 'pending' && (c.completedAt ?? c.createdAt) < before)
          .sort((a, b) => byIdAsc(a.id, b.id))
          .slice(0, limit);
        for (const c of victims) {
          s.commands.delete(c.id);
          s.commandNetworks.delete(c.id);
        }
        return victims.length;
      },
      failPending: (error, at) => {
        const failed: CommandRecord[] = [];
        for (const [id, c] of s.commands) {
          if (c.status === 'pending') {
            const next: CommandRecord = {
              ...c,
              status: 'failed',
              error: clone(error),
              completedAt: at,
            };
            s.commands.set(id, next);
            failed.push(shown(next));
          }
        }
        return failed.sort((a, b) => byIdAsc(a.id, b.id));
      },
    },
    events: {
      append: (e, networkId) => {
        const network =
          networkId ??
          (e.deviceId === undefined
            ? undefined
            : (s.devices.get(e.deviceId)?.networkId ??
              commandNetworkOfDevice(e.deviceId) ??
              eventNetworkOfDevice(e.deviceId)));
        s.events.set(e.id, clone(e));
        if (network) s.eventNetworks.set(e.id, network);
      },
      list: (q) =>
        shownPage(
          page(
            [...s.events.values()]
              .filter((e) => (q.deviceId ? e.deviceId === q.deviceId : true))
              .filter((e) =>
                q.deviceIds ? e.deviceId !== undefined && q.deviceIds.includes(e.deviceId) : true,
              )
              .filter((e) => (q.type ? e.type === q.type : true))
              .filter((e) => (q.networkId ? s.eventNetworks.get(e.id) === q.networkId : true))
              .filter((e) => {
                if (!q.visible) return true;
                const network = s.eventNetworks.get(e.id);
                if (network === undefined ? q.visible.hub : q.visible.networkIds.includes(network))
                  return true;
                return e.deviceId !== undefined && q.visible.deviceIds.includes(e.deviceId);
              }),
            q,
          ),
        ),
      prune: ({ before, keepNewest, limit }) => {
        const all = [...s.events.values()].sort((a, b) => byIdAsc(a.id, b.id));
        const overflow = new Set(
          all.slice(0, Math.max(0, all.length - keepNewest)).map((e) => e.id),
        );
        const victims = all
          .filter((e) => e.timestamp < before || overflow.has(e.id))
          .slice(0, limit);
        for (const e of victims) {
          s.events.delete(e.id);
          s.eventNetworks.delete(e.id);
        }
        return victims.length;
      },
      count: () => s.events.size,
    },
    groups: {
      create: (input) =>
        transaction(() => {
          const networkId = input.networkId ?? HOME_NETWORK_ID;
          requireNetwork(networkId);
          if (groupNameTaken(networkId, input.name))
            throw new NexusError('CONFLICT', `Group name "${input.name}" is taken`);
          requireDevices(input.deviceIds, networkId);
          const row: GroupRow = {
            id: input.id,
            name: input.name,
            createdAt: input.at,
            updatedAt: input.at,
            networkId,
          };
          if (input.description !== undefined) row.description = input.description;
          s.groups.set(row.id, row);
          for (const g of s.userGroups.values())
            if (g.networkId === networkId && g.autoGrantGroups)
              g.deviceGroupIds = sortedSet([...g.deviceGroupIds, row.id]);
          for (const d of new Set(input.deviceIds)) {
            leaveAllGroups(d); // move (ADR-0011)
            s.members.add(memberKey(row.id, d));
          }
          return groupView(row);
        }),
      get: (id) => {
        const row = s.groups.get(id);
        return row ? groupView(row) : undefined;
      },
      list: () => [...s.groups.values()].sort((a, b) => byIdAsc(a.name, b.name)).map(groupView),
      update: (id, patch, at) =>
        transaction(() => {
          const row = s.groups.get(id);
          if (!row) return undefined;
          if (patch.name !== undefined) {
            if (groupNameTaken(row.networkId, patch.name, id))
              throw new NexusError('CONFLICT', `Group name "${patch.name}" is taken`);
            row.name = patch.name;
          }
          if (patch.description !== undefined) row.description = patch.description;
          row.updatedAt = at;
          return groupView(row);
        }),
      setMembers: (id, deviceIds, at) =>
        transaction(() => {
          const row = s.groups.get(id);
          if (!row) return undefined;
          requireDevices(deviceIds, row.networkId);
          for (const k of [...s.members]) if (k.startsWith(`${id}|`)) s.members.delete(k);
          for (const d of new Set(deviceIds)) {
            leaveAllGroups(d); // move (ADR-0011)
            s.members.add(memberKey(id, d));
          }
          row.updatedAt = at;
          return groupView(row);
        }),
      addMembers: (id, deviceIds, at) =>
        transaction(() => {
          const row = s.groups.get(id);
          if (!row) return undefined;
          requireDevices(deviceIds, row.networkId);
          for (const d of new Set(deviceIds)) {
            if (s.members.has(memberKey(id, d))) continue;
            leaveAllGroups(d); // move (ADR-0011)
            s.members.add(memberKey(id, d));
            row.updatedAt = at;
          }
          return groupView(row);
        }),
      removeMember: (id, deviceId, at) =>
        transaction(() => {
          const row = s.groups.get(id);
          if (!row || !s.members.delete(memberKey(id, deviceId))) return undefined;
          row.updatedAt = at;
          return groupView(row);
        }),
      delete: (id) =>
        transaction(() => {
          if (!s.groups.delete(id)) return false;
          for (const k of [...s.members]) if (k.startsWith(`${id}|`)) s.members.delete(k);
          for (const g of s.userGroups.values())
            g.deviceGroupIds = g.deviceGroupIds.filter((x) => x !== id);
          return true;
        }),
    },
    users: {
      listUnused: (now) =>
        clone(
          [...s.users.values()]
            .filter((u) => unused(u, now))
            .sort((a, b) => byIdAsc(a.createdAt, b.createdAt) || byIdAsc(a.id, b.id)),
        ),
      deleteUnused: (id, now) => {
        const u = s.users.get(id);
        if (!u || !unused(u, now)) return false;
        return repos.users.delete(id);
      },
      create: (input) => {
        if ([...s.users.values()].some((u) => u.username === input.username)) {
          throw new NexusError('CONFLICT', `Username "${input.username}" is taken`);
        }
        if (input.email !== undefined && emailTaken(input.email)) throw emailConflict();
        const u: UserRecord = {
          id: input.id,
          username: input.username,
          role: input.role ?? 'admin',
          status: input.status ?? 'active',
          ...(input.email !== undefined ? { email: input.email } : {}),
          passwordHash: input.passwordHash,
          createdAt: input.at,
        };
        s.users.set(u.id, u);
        if (input.unusedExpiresAt !== undefined) s.unusedUsers.set(u.id, input.unusedExpiresAt);
        return clone(u);
      },
      get: (id) => clone(s.users.get(id)),
      findByUsername: (username) =>
        clone([...s.users.values()].find((u) => u.username === username)),
      findByEmail: (email) => clone([...s.users.values()].find((u) => u.email === email)),
      setStatus: (id, status) => {
        const u = s.users.get(id);
        if (!u) return undefined;
        u.status = status;
        return clone(u);
      },
      setPendingEmail: (id, email) => {
        const u = s.users.get(id);
        if (!u) return undefined;
        if (email === undefined) delete u.pendingEmail;
        else u.pendingEmail = email;
        return clone(u);
      },
      setEmail: (id, email) => {
        const u = s.users.get(id);
        if (!u) return undefined;
        if (emailTaken(email, id)) throw emailConflict();
        u.email = email;
        return clone(u);
      },
      list: () =>
        clone(
          [...s.users.values()].sort(
            (a, b) => byIdAsc(a.createdAt, b.createdAt) || byIdAsc(a.id, b.id),
          ),
        ),
      extendUnused: (id, expiresAt) => {
        if (s.unusedUsers.has(id)) s.unusedUsers.set(id, expiresAt);
      },
      setPasswordHash: (id, hash) => {
        const u = s.users.get(id);
        if (!u) return false;
        u.passwordHash = hash;
        return true;
      },
      setRole: (id, role) => {
        const u = s.users.get(id);
        if (!u) return undefined;
        u.role = role;
        if (role === 'admin') s.unusedUsers.delete(id);
        return clone(u);
      },
      delete: (id) => {
        if (!s.users.delete(id)) return false;
        for (const [sid, x] of s.sessions) if (x.userId === id) s.sessions.delete(sid);
        for (const [h, x] of s.tokens) if (x.userId === id) s.tokens.delete(h);
        for (const [sub, x] of s.google) if (x.userId === id) s.google.delete(sub);
        for (const g of s.userGroups.values()) g.userIds = g.userIds.filter((u) => u !== id);
        for (const [k, m] of s.memberships) if (m.userId === id) s.memberships.delete(k);
        s.unusedUsers.delete(id);
        for (const c of s.accessCodes.values()) if (c.createdBy === id) delete c.createdBy;
        return true;
      },
      count: () => s.users.size,
      countAdmins: () =>
        [...s.users.values()].filter((u) => u.role === 'admin' && u.status === 'active').length,
    },
    accountTokens: {
      replace: (token) => {
        for (const [h, x] of s.tokens)
          if (x.userId === token.userId && x.kind === token.kind) s.tokens.delete(h);
        s.tokens.set(token.tokenHash, clone(token));
      },
      find: (hash) => clone(s.tokens.get(hash)),
      findForUser: (userId, kind) =>
        clone([...s.tokens.values()].find((x) => x.userId === userId && x.kind === kind)),
      markUsed: (hash, at) => {
        const x = s.tokens.get(hash);
        if (!x || x.usedAt) return false;
        x.usedAt = at;
        return true;
      },
      setDelivery: (hash, delivery) => {
        const x = s.tokens.get(hash);
        if (x) x.delivery = delivery;
      },
      deleteForUser: (userId, kind) => {
        for (const [h, x] of s.tokens)
          if (x.userId === userId && (!kind || x.kind === kind)) s.tokens.delete(h);
      },
    },
    googleIdentities: {
      findBySub: (sub) => clone(s.google.get(sub)),
      findByUser: (userId) => clone([...s.google.values()].find((x) => x.userId === userId)),
      link: (identity, opts) => {
        if (
          s.google.has(identity.sub) ||
          [...s.google.values()].some((x) => x.userId === identity.userId)
        )
          throw new NexusError('CONFLICT', 'This Google account or this user is already linked');
        s.google.set(identity.sub, clone(identity));
        if (!opts?.keepUnused) s.unusedUsers.delete(identity.userId);
      },
      unlink: (userId) => {
        let n = 0;
        for (const [sub, x] of s.google) if (x.userId === userId) n += Number(s.google.delete(sub));
        return n > 0;
      },
    },
    accountEvents: {
      append: (e) => {
        s.accountEvents.set(e.id, clone(e));
      },
      list: (req) => page([...s.accountEvents.values()], req),
      prune: (before, keepNewest) => {
        const all = [...s.accountEvents.values()].sort((a, b) => byIdAsc(a.id, b.id));
        const overflow = Math.max(0, all.length - keepNewest);
        const victims = all.filter((e, i) => i < overflow || e.timestamp < before);
        for (const e of victims) s.accountEvents.delete(e.id);
        return victims.length;
      },
    },
    sessions: {
      create: (sess) => {
        s.sessions.set(sess.id, clone(sess));
      },
      findByTokenHash: (hash) => clone([...s.sessions.values()].find((x) => x.tokenHash === hash)),
      touch: (id, lastSeenAt, expiresAt) => {
        const x = s.sessions.get(id);
        if (x) Object.assign(x, { lastSeenAt, expiresAt });
      },
      revoke: (id, at) => {
        const x = s.sessions.get(id);
        if (!x || x.revokedAt) return false;
        x.revokedAt = at;
        return true;
      },
      revokeAllForUser: (userId, at) => {
        let n = 0;
        for (const x of s.sessions.values()) {
          if (x.userId === userId && !x.revokedAt) {
            x.revokedAt = at;
            n++;
          }
        }
        return n;
      },
      deleteExpired: (now) => {
        let n = 0;
        for (const [id, x] of s.sessions) {
          if (x.revokedAt || x.expiresAt < now) {
            s.sessions.delete(id);
            n++;
          }
        }
        return n;
      },
      get: (id) => clone(s.sessions.get(id)),
      listForUser: (userId) =>
        clone(
          [...s.sessions.values()]
            .filter((x) => x.userId === userId)
            .sort((a, b) => byIdAsc(a.createdAt, b.createdAt) || byIdAsc(a.id, b.id)),
        ),
    },
  };
  return repos;
}
