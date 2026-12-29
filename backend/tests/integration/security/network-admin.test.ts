/** Network routes (contract 2.2.0): membership rules, last admin, deletion, recovery, D3 and D4. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreateNetworkResponse,
  Device,
  DeviceListResponse,
  Group,
  HubNetwork,
  HubNetworkList,
  MeResponse,
  Network,
  NetworkMember,
  NetworkMemberList,
  User,
  UserGroupList,
} from '@nexus/contracts';
import { HOME_NETWORK_ID } from '../../../src/core/repositories.js';
import { lamp, startWorld, type Actor, type World } from './networks-setup.js';

let w: World;
beforeAll(async () => {
  w = await startWorld();
}, 60_000);
afterAll(async () => {
  await w.hub.close();
});

const member = (network: string, actor: Actor) => `/networks/${network}/members/${w.users[actor]}`;
const status = async (actor: Actor, method: string, url: string, body?: unknown) =>
  (await w.call(actor, method, url, body)).status;
const mine = async (actor: Actor) =>
  DeviceListResponse.parse(await w.send(actor, 'GET', '/devices')).items;

describe('network administration', () => {
  it('[ADR-0015] lists members with role and status', async () => {
    const list = NetworkMemberList.parse(
      await w.send('aAdmin', 'GET', `/networks/${w.side.A.id}/members`),
    ).items;
    expect(list.map((m) => `${m.username}:${m.role}:${m.status}`).sort()).toEqual([
      'aAdmin:admin:active',
      'aMember:member:active',
      'both:admin:active',
      'pending:member:pending',
    ]);
  });

  it('[NFR-SEC-01] a network admin never learns a member’s email address', async () => {
    const email = 'member.with.address@example.com';
    const created = User.parse(
      await w.send('owner', 'POST', '/users', {
        username: 'addressed',
        email,
        password: 'long-enough-password-1',
        role: 'member',
      }),
    );
    expect(created.email).toBe(email);
    const A = w.side.A.id;
    w.hub.nexus.deps.repos.networks.putMember({
      networkId: A,
      userId: created.id,
      role: 'member',
      status: 'active',
      at: created.createdAt,
    });
    const url = `/networks/${A}/members/${created.id}`;
    for (const body of [
      await w.send('aAdmin', 'GET', `/networks/${A}/members`),
      await w.send('aAdmin', 'PATCH', url, { role: 'admin' }),
      await w.send('aAdmin', 'PATCH', url, { role: 'member' }),
      await w.send('owner', 'GET', `/networks/${HOME_NETWORK_ID}/members`),
    ]) {
      expect(JSON.stringify(body)).toContain('addressed');
      expect(JSON.stringify(body)).not.toMatch(/email|@example\.com/);
    }
    await w.send('aAdmin', 'DELETE', url);
  });

  it('[ADR-0015] renames a network and sets approval', async () => {
    const n = Network.parse(
      await w.send('bAdmin', 'PATCH', `/networks/${w.side.B.id}`, {
        name: 'Workshop',
        approveJoins: true,
      }),
    );
    expect(n).toMatchObject({ name: 'Workshop', approveJoins: true });
    expect(await status('bMember', 'PATCH', `/networks/${w.side.B.id}`, { name: 'x' })).toBe(403);
    await w.send('bAdmin', 'PATCH', `/networks/${w.side.B.id}`, { name: 'Net B' });
  });

  it('[ADR-0015] the last admin can neither leave nor be demoted', async () => {
    const B = w.side.B.id;
    expect(await status('bAdmin', 'DELETE', member(B, 'bAdmin'))).toBe(409);
    expect(await status('bAdmin', 'PATCH', member(B, 'bAdmin'), { role: 'member' })).toBe(409);
    // With a second admin, either may step down.
    await w.send('bAdmin', 'PATCH', member(B, 'bMember'), { role: 'admin' });
    NetworkMember.parse(await w.send('bAdmin', 'PATCH', member(B, 'bAdmin'), { role: 'member' }));
    expect(await status('bAdmin', 'PATCH', member(B, 'bMember'), { role: 'member' })).toBe(403);
    await w.send('bMember', 'PATCH', member(B, 'bAdmin'), { role: 'admin' });
    await w.send('bAdmin', 'PATCH', member(B, 'bMember'), { role: 'member' });
  });

  it('[ADR-0015] anyone may leave, also a pending member, and loses their grants', async () => {
    const B = w.side.B.id;
    await w.send('bMember', 'DELETE', member(B, 'bMember'));
    expect(await mine('bMember')).toEqual([]);
    expect(w.hub.nexus.deps.repos.userGroups.get(w.side.B.userGroup)!.userIds).not.toContain(
      w.users.bMember,
    );
    expect(await status('bMember', 'DELETE', member(B, 'bMember'))).toBe(404);
    await w.send('pending', 'DELETE', member(w.side.A.id, 'pending'));
    expect(MeResponse.parse(await w.send('pending', 'GET', '/auth/me')).access!.networks).toEqual(
      [],
    );
    // A network they never joined is like one that does not exist.
    expect(await status('nobody', 'DELETE', member(B, 'nobody'))).toBe(404);
  });

  it('[ADR-0015] a member added again does not get back the grants they had before', async () => {
    const { id: A, userGroup } = w.side.A;
    const { repos } = w.hub.nexus.deps;
    expect((await mine('aMember')).length).toBeGreaterThan(0);
    await w.send('aAdmin', 'DELETE', member(A, 'aMember'));
    repos.networks.putMember({
      networkId: A,
      userId: w.users.aMember,
      role: 'member',
      status: 'active',
      at: repos.networks.get(A)!.createdAt,
    });
    expect(await mine('aMember')).toEqual([]);
    expect(repos.userGroups.get(userGroup)!.userIds).not.toContain(w.users.aMember);
  });

  it('[ADR-0015] a member cannot remove someone else', async () => {
    expect(await status('aMember', 'DELETE', member(w.side.A.id, 'both'))).toBe(403);
    expect(await status('nobody', 'DELETE', member(w.side.A.id, 'both'))).toBe(404);
  });

  it('[ADR-0015] an admin of several networks must say which one', async () => {
    const extra = CreateNetworkResponse.parse(
      await w.send('owner', 'POST', '/networks', { name: 'Second' }),
    ).network.id;
    for (const [url, body] of [
      ['/devices', lamp('x')],
      ['/groups', { name: 'x' }],
      ['/user-groups', { name: 'x' }],
      ['/devices/udp/provision', { name: 'x', type: 'light', via: 'direct' }],
      ['/users', { username: 'which', password: 'long-enough-password-1', role: 'member' }],
    ] as const) {
      const res = await w.call('owner', 'POST', url, body);
      expect(res.status, url).toBe(400);
      expect(JSON.stringify(res.body), url).toContain('networkId');
    }
    await w.send('owner', 'DELETE', `/networks/${extra}`, { name: 'Second' });
  });

  it('[ADR-0015] D4: in a new network members control every group until narrowed', async () => {
    const net = CreateNetworkResponse.parse(
      await w.send('owner', 'POST', '/networks', { name: 'Flat' }),
    ).network.id;
    const group = async (name: string) =>
      Group.parse(await w.send('owner', 'POST', '/groups', { name, networkId: net })).id;
    const first = await group('One');
    w.hub.nexus.deps.repos.networks.putMember({
      networkId: net,
      userId: w.users.nobody,
      role: 'member',
      status: 'active',
      at: w.hub.nexus.deps.clock.nowIso(),
    });
    const granted = async () =>
      MeResponse.parse(await w.send('nobody', 'GET', '/auth/me')).access!.deviceGroupIds;
    const second = await group('Two');
    expect((await granted()).sort()).toEqual([first, second].sort());
    const everyone = UserGroupList.parse(await w.send('owner', 'GET', '/user-groups')).items.find(
      (u) => u.networkId === net,
    )!;
    expect(everyone.name).toBe('Everyone');
    await w.send('owner', 'PUT', `/user-groups/${everyone.id}/grants`, {
      deviceGroupIds: [first],
    });
    await group('Three');
    expect(await granted()).toEqual([first]);
  });

  it('[ADR-0015] a network is deleted only by name and only without devices', async () => {
    const net = CreateNetworkResponse.parse(
      await w.send('owner', 'POST', '/networks', { name: 'Shed' }),
    ).network.id;
    const d = Device.parse(
      await w.send('owner', 'POST', '/devices', lamp('s', { networkId: net })),
    );
    expect(await status('owner', 'DELETE', `/networks/${net}`, { name: 'shed' })).toBe(400);
    expect(await status('owner', 'DELETE', `/networks/${net}`, { name: 'Shed' })).toBe(409);
    await w.send('owner', 'DELETE', `/devices/${d.id}`);
    await w.send('owner', 'DELETE', `/networks/${net}`, { name: 'Shed' });
    expect(await status('owner', 'GET', `/devices/${d.id}/commands`)).toBe(404);
  });

  it('[ADR-0015] the hub owner names an admin only for a network without one', async () => {
    const B = w.side.B.id;
    const url = `/hub/networks/${B}/admins`;
    expect(await status('owner', 'POST', url, { userId: w.users.nobody })).toBe(409);
    expect(
      await status('owner', 'POST', '/hub/networks/net_01JF8Z3W5Q9V2K7M4N6P8R0009/admins', {
        userId: w.users.nobody,
      }),
    ).toBe(404);
    await w.send('owner', 'POST', `/users/${w.users.bAdmin}/disable`, undefined, 200);
    const found = HubNetworkList.parse(await w.send('owner', 'GET', '/hub/networks')).items.find(
      (n) => n.id === B,
    )!;
    expect(found.admins).toEqual([{ userId: w.users.bAdmin, username: 'bAdmin', disabled: true }]);
    expect(await status('owner', 'POST', url, { userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0009' })).toBe(
      400,
    );
    expect(await status('owner', 'POST', url, { userId: w.users.bAdmin })).toBe(400);
    const after = HubNetwork.parse(
      await w.send('owner', 'POST', url, { userId: w.users.nobody }, 200),
    );
    expect(after.admins.map((a) => a.username).sort()).toEqual(['bAdmin', 'nobody']);
    expect((await mine('nobody')).length).toBeGreaterThan(0);
  });

  it('[ADR-0015] D3: making someone a hub admin gives them no devices', async () => {
    await w.send('owner', 'PATCH', `/users/${w.users.bMember}`, { role: 'admin' });
    expect(await mine('bMember')).toEqual([]);
    const me = MeResponse.parse(await w.send('bMember', 'GET', '/auth/me'));
    expect(me.user.role).toBe('admin');
    expect(me.access).toEqual({ admin: false, deviceGroupIds: [], networks: [] });
    // They run the hub, but no network.
    expect(await status('bMember', 'GET', '/users')).toBe(200);
    expect(await status('bMember', 'GET', '/user-groups')).toBe(403);
  });

  it('[ADR-0015] Home stays the network the first account administers', async () => {
    const me = MeResponse.parse(await w.send('owner', 'GET', '/auth/me'));
    expect(me.access!.networks).toContainEqual({
      id: HOME_NETWORK_ID,
      name: 'Home',
      role: 'admin',
      status: 'active',
    });
  });
});
