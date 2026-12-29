/**
 * Two networks on the real composition root, for the cross-network suites.
 *
 *   owner    hub owner; administers Home only (not a member of A or B)
 *   aAdmin   administers A          aMember  member of A, granted A1
 *   bAdmin   administers B          bMember  member of B, granted B1
 *   pending  asked to join A        nobody   in no network
 *   both     administers A, member of B (granted B1)
 *
 * Each network has a granted device (1), one in a group nobody was granted (2), an ungrouped one (U)
 * and a removed one (G) with command history. The automatic "Everyone" groups are deleted, so every
 * grant here is explicit.
 */
import { randomBytes } from 'node:crypto';
import {
  API_PREFIX,
  CommandRecord,
  CreateNetworkResponse,
  Device,
  Group,
  LoginResponse,
  MeResponse,
  User,
  UserGroup,
  UserGroupList,
} from '@nexus/contracts';
import { freshIp, quiet, startSecurityHub, type SecurityHub } from './setup.js';

export const ACTORS = [
  'owner',
  'aAdmin',
  'bAdmin',
  'aMember',
  'bMember',
  'pending',
  'nobody',
  'both',
] as const;
export type Actor = (typeof ACTORS)[number];
export const SIDES = ['A', 'B'] as const;
export type Side = (typeof SIDES)[number];
export const KEYS = ['1', '2', 'U', 'G'] as const;
export type Key = (typeof KEYS)[number];

export interface SideObjects {
  id: string;
  devices: Record<Key, string>;
  commands: Record<Key, string>;
  groups: Record<'1' | '2', string>;
  userGroup: string;
}

export interface World {
  hub: SecurityHub;
  tokens: Record<Actor, string>;
  users: Record<Actor, string>;
  side: Record<Side, SideObjects>;
  /** Sends as `actor` and asserts the status. */
  send(
    actor: Actor,
    method: string,
    url: string,
    body?: unknown,
    status?: number,
  ): Promise<unknown>;
  call(
    actor: Actor,
    method: string,
    url: string,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }>;
  /** Everything stored that a request could change, read from the repositories. */
  snapshot(): Promise<string>;
}

export const lamp = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  type: 'light',
  connection: 'simulator',
  capabilities: [{ name: 'power', type: 'boolean', writable: true }],
  adapterConfig: { tickMs: 0, latencyMs: 1 },
  ...extra,
});

export async function startWorld(
  opts: Parameters<typeof startSecurityHub>[0] = {},
): Promise<World> {
  const hub = await startSecurityHub(opts);
  const tokens = {} as Record<Actor, string>;
  const users = {} as Record<Actor, string>;
  tokens.owner = await hub.login('android');

  const call: World['call'] = async (actor, method, url, body) => {
    const res = await hub.inject({
      method: method as 'GET',
      url: `${API_PREFIX}${url}`,
      headers: { authorization: `Bearer ${tokens[actor]}` },
      remoteAddress: freshIp(),
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    return { status: res.statusCode, body: res.body ? (res.json() as unknown) : undefined };
  };
  const send: World['send'] = async (actor, method, url, body, status) => {
    const res = await call(actor, method, url, body);
    const want = status ?? (method === 'POST' ? 201 : method === 'DELETE' ? 204 : 200);
    if (res.status !== want)
      throw new Error(`${actor} ${method} ${url} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };

  users.owner = MeResponse.parse(await send('owner', 'GET', '/auth/me')).user.id;
  const side = {} as Record<Side, SideObjects>;
  for (const s of SIDES) {
    const net = CreateNetworkResponse.parse(
      await send('owner', 'POST', '/networks', { name: `Net ${s}` }),
    ).network.id;
    side[s] = {
      id: net,
      devices: {} as Record<Key, string>,
      commands: {} as Record<Key, string>,
      groups: {} as Record<'1' | '2', string>,
      userGroup: '',
    };
    const everyone = UserGroupList.parse(await send('owner', 'GET', '/user-groups')).items.find(
      (u) => u.networkId === net,
    )!;
    await send('owner', 'DELETE', `/user-groups/${everyone.id}`);
    for (const k of ['1', '2'] as const)
      side[s].groups[k] = Group.parse(
        await send('owner', 'POST', '/groups', { name: `Room ${k}`, networkId: net }),
      ).id;
    for (const k of KEYS) {
      side[s].devices[k] = Device.parse(
        await send(
          'owner',
          'POST',
          '/devices',
          lamp(`Lamp ${s}${k}`, {
            networkId: net,
            ...(k === '1' || k === '2' ? { groupIds: [side[s].groups[k]] } : {}),
          }),
        ),
      ).id;
    }
  }
  await quiet(hub, tokens.owner);
  for (const s of SIDES) {
    for (const k of KEYS)
      side[s].commands[k] = CommandRecord.parse(
        await send(
          'owner',
          'POST',
          `/devices/${side[s].devices[k]}/commands`,
          { type: 'toggle', capability: 'power' },
          200,
        ),
      ).id;
    await send('owner', 'DELETE', `/devices/${side[s].devices.G}`);
  }

  const home: Record<Exclude<Actor, 'owner'>, Side> = {
    aAdmin: 'A',
    bAdmin: 'B',
    aMember: 'A',
    bMember: 'B',
    pending: 'A',
    nobody: 'A',
    both: 'A',
  };
  for (const actor of ACTORS) {
    if (actor === 'owner') continue;
    const password = randomBytes(12).toString('base64url');
    users[actor] = User.parse(
      await send('owner', 'POST', '/users', {
        username: actor,
        password,
        role: 'member',
        networkId: side[home[actor]].id,
      }),
    ).id;
    const res = await hub.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      remoteAddress: freshIp(),
      payload: { username: actor, password, clientType: 'android' },
    });
    tokens[actor] = LoginResponse.parse(res.json()).token!;
  }
  for (const [actor, s] of [
    ['aAdmin', 'A'],
    ['bAdmin', 'B'],
    ['both', 'A'],
  ] as const)
    await send('owner', 'PATCH', `/networks/${side[s].id}/members/${users[actor]}`, {
      role: 'admin',
    });
  // Put straight into storage, so the world needs no join codes.
  hub.nexus.deps.repos.networks.putMember({
    networkId: side.B.id,
    userId: users.both,
    role: 'member',
    status: 'active',
    at: hub.nexus.deps.clock.nowIso(),
  });
  for (const s of SIDES)
    side[s].userGroup = UserGroup.parse(
      await send('owner', 'POST', '/user-groups', {
        name: 'Family',
        networkId: side[s].id,
        userIds: s === 'A' ? [users.aMember, users.pending] : [users.bMember, users.both],
        deviceGroupIds: [side[s].groups['1']],
      }),
    ).id;
  // Pending, although already listed in a user group: it must still see nothing.
  hub.nexus.deps.repos.networks.putMember({
    networkId: side.A.id,
    userId: users.pending,
    role: 'member',
    status: 'pending',
    at: hub.nexus.deps.clock.nowIso(),
  });
  await send('owner', 'DELETE', `/networks/${side.A.id}/members/${users.nobody}`);
  for (const s of SIDES)
    await send('owner', 'DELETE', `/networks/${side[s].id}/members/${users.owner}`);
  await quiet(hub, tokens.aAdmin);
  await quiet(hub, tokens.bAdmin);

  return {
    hub,
    tokens,
    users,
    side,
    call,
    send,
    snapshot: async () => {
      await quiet(hub, tokens.aAdmin);
      await quiet(hub, tokens.bAdmin);
      const r = hub.nexus.deps.repos;
      const devices = r.devices.list({ withState: true });
      return JSON.stringify({
        networks: r.networks.list().map((n) => [n, r.networks.members(n.id)]),
        joinCodes: r.accessCodes.listUsable('join', hub.nexus.deps.clock.nowIso()),
        users: r.users.list().map(({ passwordHash: _p, ...u }) => u),
        devices: devices.map(({ state, ...d }) => [d, state?.desired, state?.reported]),
        keys: devices.map((d) => r.udpKeys.get(d.id)?.revokedAt ?? r.udpKeys.get(d.id)?.createdAt),
        groups: r.groups.list(),
        userGroups: r.userGroups.list(),
        commands: devices.map((d) => r.commands.listByDevice(d.id, { limit: 200 }).items),
        candidates: (await call('aAdmin', 'GET', '/discovery/candidates')).body,
      });
    },
  };
}

/** An error body without the request id, with the given id blanked: foreign must equal unknown. */
export const errorShape = (body: unknown, id: string) => {
  const { requestId: _r, ...error } = (body as { error: Record<string, unknown> }).error;
  return JSON.stringify(error).replaceAll(id, '<id>');
};
