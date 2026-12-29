/**
 * Realtime across two networks (contract 2.2.0; risks N1, N7): nothing about one network reaches a
 * connection of another, and a view is recomputed as soon as membership or role changes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreateNetworkResponse, Device, Group, type ServerMessage } from '@nexus/contracts';
import { lamp, startWorld, type Actor, type World } from '../security/networks-setup.js';
import { connect, until, type TestClient } from './helpers.js';

let w: World;
beforeAll(async () => {
  w = await startWorld();
  await w.hub.listen();
}, 60_000);
afterAll(async () => {
  await w.hub.close();
});

const open = async (actor: Actor) => {
  const c = await connect(w.hub.wsUrl!, { bearer: w.tokens[actor] });
  await c.hello();
  c.subscribe();
  await c.roundTrip('subscribed');
  return c;
};
const frames = (c: TestClient, from = 0) =>
  c.messages
    .slice(from)
    .filter((m: ServerMessage) => !['server:hello', 'pong', 'server:status'].includes(m.type));
const text = (c: TestClient, from = 0) => JSON.stringify(frames(c, from));
let nonce = 0;
/** Every frame published before this call has arrived when it resolves. */
const settle = (...cs: TestClient[]) => Promise.all(cs.map((c) => c.roundTrip(`n${++nonce}`)));
const send = (actor: Actor, method: string, url: string, body?: unknown, status?: number) =>
  w.send(actor, method, url, body, status);

describe('realtime across networks', () => {
  it('[NFR-SEC-01][FR-RT-01] nothing about network B reaches a connection outside it', async () => {
    const outsiders: Actor[] = ['owner', 'aAdmin', 'aMember', 'pending', 'nobody'];
    const out = await Promise.all(outsiders.map(open));
    const bAdmin = await open('bAdmin');
    const bMember = await open('bMember');
    const B = w.side.B.id;

    const room = Group.parse(await send('bAdmin', 'POST', '/groups', { name: 'B new room' }));
    await send('bAdmin', 'PATCH', `/groups/${room.id}`, { name: 'B renamed' });
    const d = Device.parse(await send('bAdmin', 'POST', '/devices', lamp('B new lamp')));
    await send('bAdmin', 'POST', `/groups/${room.id}/members`, { deviceIds: [d.id] }, 200);
    await send(
      'bAdmin',
      'POST',
      `/devices/${d.id}/commands`,
      { type: 'toggle', capability: 'power' },
      200,
    );
    await send('bAdmin', 'DELETE', `/groups/${room.id}/members/${d.id}`, undefined, 200);
    await send('bAdmin', 'DELETE', `/devices/${d.id}`);
    await send('bAdmin', 'DELETE', `/groups/${room.id}`);
    await bAdmin.waitFor('group:changed', (m) => m.data.groupId === room.id && m.data.deleted);
    await settle(...out, bMember);

    for (const type of [
      'group:changed',
      'device:created',
      'device:changed',
      'device:updated',
      'command:result',
      'device:deleted',
    ])
      expect(text(bAdmin), type).toContain(`"type":"${type}"`);
    out.forEach((c, i) => {
      for (const id of [d.id, room.id, B]) expect(text(c), outsiders[i]).not.toContain(id);
    });
    // The member of B was granted neither.
    expect(text(bMember)).not.toContain(d.id);
    expect(text(bMember)).not.toContain(room.id);
    for (const c of [...out, bAdmin, bMember]) {
      expect(c.violations).toEqual([]);
      await c.closeAndWait();
    }
  });

  it('[NFR-SEC-01] subscribing to another network’s device by id yields nothing', async () => {
    const spy = await connect(w.hub.wsUrl!, { bearer: w.tokens.aAdmin });
    await spy.hello();
    spy.subscribe({ deviceIds: [w.side.B.devices['1']] });
    const bAdmin = await open('bAdmin');
    await send(
      'bAdmin',
      'POST',
      `/devices/${w.side.B.devices['1']}/commands`,
      { type: 'toggle', capability: 'power' },
      200,
    );
    await bAdmin.waitFor('command:result');
    await settle(spy);
    expect(text(spy)).not.toContain(w.side.B.devices['1']);
    await spy.closeAndWait();
    await bAdmin.closeAndWait();
  });

  it('[ADR-0015] N7: removal, approval and role changes recompute the view at once', async () => {
    const A = w.side.A;
    const member = await open('aMember');
    const pending = await open('pending');
    const admin = await open('aAdmin');
    const lastAccess = (c: TestClient) => c.of('access.changed').at(-1)!.data.access;
    const toggle = async (id: string) => {
      await send(
        'aAdmin',
        'POST',
        `/devices/${id}/commands`,
        { type: 'toggle', capability: 'power' },
        200,
      );
      await admin.waitFor('command:result', (m) => m.data.command.deviceId === id);
      await settle(member, pending);
    };

    // Approved: sees what the user group grants.
    await send('aAdmin', 'PATCH', `/networks/${A.id}/members/${w.users.pending}`, {
      status: 'active',
    });
    await pending.waitFor('access.changed');
    expect(lastAccess(pending).deviceGroupIds).toEqual([A.groups['1']]);

    // Promoted: sees the ungrouped device too.
    let from = member.messages.length;
    await send('aAdmin', 'PATCH', `/networks/${A.id}/members/${w.users.aMember}`, {
      role: 'admin',
    });
    await member.waitFor('access.changed', (m) => m.data.access.admin);
    await toggle(A.devices.U);
    expect(text(member, from)).toContain(A.devices.U);

    // Demoted again.
    await send('aAdmin', 'PATCH', `/networks/${A.id}/members/${w.users.aMember}`, {
      role: 'member',
    });
    await until(() => !lastAccess(member).admin, 'demotion');
    from = member.messages.length;
    await toggle(A.devices.U);
    expect(text(member, from)).not.toContain(A.devices.U);

    // Removed: gets access.changed and then nothing.
    await send('aAdmin', 'DELETE', `/networks/${A.id}/members/${w.users.aMember}`);
    await until(() => lastAccess(member).networks!.length === 0, 'removal');
    expect(lastAccess(member)).toEqual({ admin: false, deviceGroupIds: [], networks: [] });
    from = member.messages.length;
    await toggle(A.devices['1']);
    await send('aAdmin', 'PATCH', `/groups/${A.groups['1']}`, { name: 'Renamed' });
    await send('aAdmin', 'PATCH', `/devices/${A.devices['1']}`, { name: 'Renamed' });
    await settle(member);
    expect(frames(member, from)).toEqual([]);

    for (const c of [member, pending, admin]) {
      expect(c.violations).toEqual([]);
      await c.closeAndWait();
    }
  });

  it('[ADR-0015] a new network reaches its creator, and D4 grants its members new groups', async () => {
    const owner = await open('owner');
    const net = CreateNetworkResponse.parse(
      await send('owner', 'POST', '/networks', { name: 'Cabin' }),
    ).network.id;
    await owner.waitFor('access.changed', (m) =>
      m.data.access.networks!.some((n) => n.id === net && n.role === 'admin'),
    );
    const password = 'cabin-member-password-1';
    await send('owner', 'POST', '/users', {
      username: 'cabin',
      password,
      role: 'member',
      networkId: net,
    });
    const res = await w.hub.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: '10.200.0.1',
      payload: { username: 'cabin', password, clientType: 'android' },
    });
    const cabin = await connect(w.hub.wsUrl!, { bearer: (res.json() as { token: string }).token });
    await cabin.hello();
    cabin.subscribe();
    await cabin.roundTrip('ready');

    const room = Group.parse(
      await send('owner', 'POST', '/groups', { name: 'Porch', networkId: net }),
    );
    await cabin.waitFor('access.changed', (m) => m.data.access.deviceGroupIds.includes(room.id));
    const d = Device.parse(
      await send(
        'owner',
        'POST',
        '/devices',
        lamp('Porch lamp', { networkId: net, groupIds: [room.id] }),
      ),
    );
    await cabin.waitFor('device:created', (m) => m.data.device.id === d.id);
    expect(cabin.violations).toEqual([]);
    await cabin.closeAndWait();
    await owner.closeAndWait();
  });
});
