/**
 * Access (ADR-0015, networks since contract 2.2.0). The one place that decides who may see and
 * control what; every route and the WebSocket hub ask here.
 *
 * Every device group, device, user group and history row belongs to one network. An active admin of
 * a network sees and manages everything in it. An active member sees the device groups granted to
 * their user groups there, and the devices in them. A pending member and an account in no network
 * see nothing. Being the hub owner (`users.role = admin`) grants no devices at all: it covers
 * accounts, hub events and the list of networks.
 */
import type { FastifyRequest } from 'fastify';
import type { Access, CommandRecord, User } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { NetworkMemberRecord, Repositories } from '../../core/repositories.js';

/** What is needed of a session: the signed-in account (AuthContext satisfies this). */
export interface AccessSession {
  user: Pick<User, 'id' | 'role'>;
}

/** The session of an authenticated request; fails closed. */
export function sessionOf(req: FastifyRequest): AccessSession {
  if (!req.auth) throw new NexusError('UNAUTHENTICATED', 'Authentication required');
  return req.auth;
}

export interface AccessService {
  /** Runs the hub: accounts, hub events, the list of networks. */
  isHubAdmin(session: AccessSession): boolean;
  /** Networks the account is an active admin of. Everything below is cached per session object. */
  managedNetworkIds(session: AccessSession): ReadonlySet<string>;
  /** Every group of the administered networks, and the granted ones of the others. */
  visibleGroupIds(session: AccessSession): ReadonlySet<string>;
  /** Devices seen through a grant, in networks the account does not administer. */
  grantedDeviceIds(session: AccessSession): ReadonlySet<string>;
  canSeeDevice(session: AccessSession, deviceId: string): boolean;
  /** See, command and run group actions on a device group. */
  canControlGroup(session: AccessSession, groupId: string): boolean;
  /** The body of `access` in GET /auth/me and `access.changed`. */
  accessOf(session: AccessSession): Access;
  /**
   * ADR-0020: the one answer to "may this account see this network's activity". Admins may; other
   * active members as the network's switch says. Whatever shows history asks here.
   */
  canSeeActivity(session: AccessSession, networkId: string | undefined): boolean;
  /** `grantedDeviceIds` whose history may be read. */
  activityDeviceIds(session: AccessSession): ReadonlySet<string>;
  /** A command record is history, except to the person who sent it. */
  canReadCommand(session: AccessSession, command: CommandRecord): boolean;
  /**
   * 404 exactly like an unknown device, so hidden ids are not revealed. A removed device passes for
   * the admins of the network its command history belongs to.
   */
  requireDevice(session: AccessSession, deviceId: string): void;
  /** 404 when the caller cannot see it, 403 when they can but do not administer its network. */
  requireManageDevice(session: AccessSession, deviceId: string): void;
  requireManageGroup(session: AccessSession, groupId: string): void;
  requireManageNetwork(session: AccessSession, networkId: string): void;
  /** User groups are visible to their network's admins only, so anyone else gets 404. */
  requireManageUserGroup(session: AccessSession, userGroupId: string): void;
  /**
   * The network a create request is for: the one named, else the only one the caller administers.
   * A network the caller is not in is answered like an unknown one (400).
   */
  targetNetwork(session: AccessSession, networkId: string | undefined): string;
}

interface Reach {
  memberships: NetworkMemberRecord[];
  managed: Set<string>;
  /** Networks with an active membership of either role. */
  active: Set<string>;
  groups?: { all: Set<string>; granted: Set<string> };
}

const forbidden = () => new NexusError('FORBIDDEN', 'Only an admin of that network can do this');

export function createAccess(repos: Repositories): AccessService {
  // A session object lives for one request, so this cache does too.
  const cache = new WeakMap<AccessSession, Reach>();
  const reachOf = (session: AccessSession): Reach => {
    let r = cache.get(session);
    if (!r) {
      const memberships = repos.networks.membershipsOf(session.user.id);
      const active = memberships.filter((m) => m.status === 'active');
      r = {
        memberships,
        managed: new Set(active.filter((m) => m.role === 'admin').map((m) => m.networkId)),
        active: new Set(active.map((m) => m.networkId)),
      };
      cache.set(session, r);
    }
    return r;
  };
  const groupsOf = (session: AccessSession) => {
    const r = reachOf(session);
    if (!r.groups) {
      const given = new Set(r.active.size ? repos.userGroups.grantedGroupIds(session.user.id) : []);
      const all = new Set<string>();
      const granted = new Set<string>();
      for (const g of r.active.size ? repos.groups.list() : []) {
        const network = g.networkId!;
        if (r.managed.has(network)) all.add(g.id);
        else if (r.active.has(network) && given.has(g.id)) {
          all.add(g.id);
          granted.add(g.id);
        }
      }
      r.groups = { all, granted };
    }
    return r.groups;
  };
  const managedNetworkIds = (session: AccessSession) => reachOf(session).managed;
  const canSeeDevice = (session: AccessSession, deviceId: string) => {
    const network = repos.devices.networkIdOf(deviceId);
    if (network === undefined) return false;
    if (managedNetworkIds(session).has(network)) return true;
    const group = repos.devices.groupIdOf(deviceId);
    return group !== undefined && groupsOf(session).granted.has(group);
  };
  const deviceNotFound = (deviceId: string) =>
    new NexusError('NOT_FOUND', `Device ${deviceId} not found`, { deviceId });
  const requireManaged = (session: AccessSession, networkId: string) => {
    if (!managedNetworkIds(session).has(networkId)) throw forbidden();
  };

  const canSeeActivity = (session: AccessSession, networkId: string | undefined) => {
    const mine = reachOf(session).memberships.find((m) => m.networkId === networkId);
    if (!mine || mine.status !== 'active') return false;
    if (mine.role === 'admin') return true;
    const who = repos.networks.get(mine.networkId)?.activityAccess ?? 'members';
    return who === 'members' || (who === 'chosen' && mine.canSeeActivity);
  };
  const grantedDeviceIds = (session: AccessSession) =>
    new Set([...groupsOf(session).granted].flatMap((id) => repos.groups.get(id)?.deviceIds ?? []));

  return {
    canSeeActivity,
    activityDeviceIds: (session) =>
      new Set(
        [...grantedDeviceIds(session)].filter((id) =>
          canSeeActivity(session, repos.devices.networkIdOf(id)),
        ),
      ),
    canReadCommand: (session, command) =>
      command.actor?.id === session.user.id ||
      canSeeActivity(
        session,
        repos.commands.networkOf(command.id) ?? repos.devices.networkIdOf(command.deviceId),
      ),
    isHubAdmin: (session) => session.user.role === 'admin',
    managedNetworkIds,
    visibleGroupIds: (session) => groupsOf(session).all,
    grantedDeviceIds,
    canSeeDevice,
    canControlGroup: (session, groupId) => groupsOf(session).all.has(groupId),
    accessOf: (session) => ({
      admin: managedNetworkIds(session).size > 0,
      deviceGroupIds: [...groupsOf(session).all].sort(),
      networks: reachOf(session).memberships.map((m) => ({
        id: m.networkId,
        name: repos.networks.get(m.networkId)!.name,
        role: m.role,
        status: m.status,
      })),
    }),
    requireDevice(session, deviceId) {
      if (canSeeDevice(session, deviceId)) return;
      if (repos.devices.networkIdOf(deviceId) === undefined) {
        const network = repos.commands.networkOfDevice(deviceId);
        if (network !== undefined && managedNetworkIds(session).has(network)) return;
      }
      throw deviceNotFound(deviceId);
    },
    requireManageDevice(session, deviceId) {
      if (!canSeeDevice(session, deviceId)) throw deviceNotFound(deviceId);
      requireManaged(session, repos.devices.networkIdOf(deviceId)!);
    },
    requireManageGroup(session, groupId) {
      const group = groupsOf(session).all.has(groupId) ? repos.groups.get(groupId) : undefined;
      if (!group) throw new NexusError('NOT_FOUND', `Group ${groupId} not found`, { groupId });
      requireManaged(session, group.networkId!);
    },
    requireManageNetwork(session, networkId) {
      if (!reachOf(session).active.has(networkId))
        throw new NexusError('NOT_FOUND', `Network ${networkId} not found`, { networkId });
      requireManaged(session, networkId);
    },
    requireManageUserGroup(session, userGroupId) {
      const group = repos.userGroups.get(userGroupId);
      if (!group || !managedNetworkIds(session).has(group.networkId!))
        throw new NexusError('NOT_FOUND', `User group ${userGroupId} not found`, { userGroupId });
    },
    targetNetwork(session, networkId) {
      const { managed, active } = reachOf(session);
      if (networkId !== undefined) {
        if (managed.has(networkId)) return networkId;
        if (active.has(networkId)) throw forbidden();
        throw new NexusError('VALIDATION_FAILED', `Unknown network id: ${networkId}`, {
          field: 'networkId',
        });
      }
      const [only, ...more] = [...managed];
      if (only === undefined) throw forbidden();
      if (more.length > 0)
        throw new NexusError(
          'VALIDATION_FAILED',
          'You administer several networks: say which one with networkId',
          { field: 'networkId' },
        );
      return only;
    },
  };
}
