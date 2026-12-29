/**
 * N1: from 2.3.0 "signed in" no longer means "trusted". An account that signed up and joined nothing
 * calls every signed-in route and opens the WebSocket against a populated two-network hub, and
 * learns nothing. N7/approval: a pending member sees nothing until approved.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { API_PREFIX, LoginResponse, WS_PATH, type RouteDef } from '@nexus/contracts';
import { concretePath, protectedRoutes } from '../../../../harness/src/security/routes.js';
import { freshIp, quiet } from './setup.js';
import { startWorld, type World } from './networks-setup.js';

let w: World;
beforeAll(async () => {
  w = await startWorld();
}, 60_000);
afterAll(async () => {
  await w.hub.close();
});

const signUp = async (username: string) => {
  const password = randomBytes(12).toString('base64url');
  const res = await w.hub.inject({
    method: 'POST',
    url: `${API_PREFIX}/auth/signup`,
    remoteAddress: freshIp(),
    payload: { username, password, clientType: 'android' },
  });
  return { res: LoginResponse.parse(res.json()), password };
};

/** Every name the hub holds, and the ids of its people and things. */
function hidden(self: string) {
  const r = w.hub.nexus.deps.repos;
  const devices = r.devices.list();
  const users = r.users.list().filter((u) => u.id !== self);
  return [
    ...r.networks.list().flatMap((n) => [n.name, n.id]),
    ...devices.flatMap((d) => [d.name, d.id]),
    ...r.groups.list().flatMap((g) => [g.name, g.id]),
    ...r.userGroups.list().flatMap((g) => [g.name, g.id]),
    ...users.flatMap((u) => [u.username, u.id, ...(u.email ? [u.email] : [])]),
  ].filter((s) => !['admin', 'Home'].includes(s));
}

describe('an account in no network (N1)', () => {
  it('[NFR-SEC-01] no signed-in route tells it a device, group, event, member, user or network', async () => {
    await w
      .send('owner', 'POST', '/users', {
        username: 'invitee',
        email: 'invitee@example.com',
        role: 'member',
        networkId: w.side.A.id,
      })
      .catch(() => undefined);
    await w.send('aAdmin', 'POST', '/discovery/scan', {}, 200);
    const { res } = await signUp('stranger');
    const token = res.token!;
    const ids = {
      device: w.side.A.devices['1'],
      group: w.side.A.groups['1'],
      command: w.side.A.commands['1'],
      userGroup: w.side.A.userGroup,
      network: w.side.A.id,
      user: w.users.aMember,
    };
    const secrets = hidden(res.user.id);
    const before = await w.snapshot();
    const bodies: Record<string, unknown> = {
      executeCommand: { type: 'toggle', capability: 'power' },
      executeGroupCommand: { capability: 'power', value: true },
    };
    // These would end the session this test uses; they act on the caller only.
    const skip = ['logout', 'changePassword'];
    for (const r of protectedRoutes().filter((x: RouteDef) => !skip.includes(x.operationId))) {
      const url = concretePath(r, ids);
      for (const u of r.method === 'GET' ? [url, `${url}?include=state`] : [url]) {
        const out = await w.hub.inject({
          method: r.method,
          url: u,
          remoteAddress: freshIp(),
          headers: { authorization: `Bearer ${token}` },
          ...(r.body ? { payload: (bodies[r.operationId] ?? {}) as object } : {}),
        });
        let text = out.body;
        // an error may repeat the id the caller sent
        for (const sent of Object.values(ids))
          if (url.includes(sent)) text = text.replaceAll(sent, '');
        for (const s of secrets)
          expect(text.includes(s), `${r.operationId} shows ${s}`).toBe(false);
        expect(out.statusCode, `${r.operationId}: ${out.body.slice(0, 200)}`).toBeLessThan(500);
      }
    }
    const get = async (p: string) =>
      (
        await w.hub.inject({
          url: `${API_PREFIX}${p}`,
          headers: { authorization: `Bearer ${token}` },
        })
      ).json();
    for (const p of ['/devices', '/groups', '/networks']) expect((await get(p)).items).toEqual([]);
    expect(await get('/events?limit=200')).toEqual({ items: [] });
    expect((await get('/server/info')).udp).toBeUndefined();
    expect(await w.snapshot()).toBe(before);
  });

  it('[NFR-SEC-01] its WebSocket carries nothing about anyone', async () => {
    const { res } = await signUp('watcher');
    await w.hub.listen();
    const socket = new WebSocket(`ws://${w.hub.host}${WS_PATH}`, {
      headers: { authorization: `Bearer ${res.token}` },
    });
    const frames: string[] = [];
    socket.on('message', (d) => frames.push(String(d)));
    await new Promise((resolve, reject) => {
      socket.once('message', resolve);
      socket.once('error', reject);
    });
    socket.send(JSON.stringify({ type: 'client:subscribe', data: { scope: 'all' } }));
    const pong = (nonce: string) =>
      new Promise<void>((resolve) => {
        socket.on('message', (d) => String(d).includes(nonce) && resolve());
        socket.send(JSON.stringify({ type: 'client:ping', data: { nonce } }));
      });
    await pong('one');
    await w
      .send('owner', 'PATCH', `/networks/${w.side.A.id}/members/${w.users.aAdmin}`, {
        role: 'admin',
      })
      .catch(() => undefined);
    await w.send(
      'aAdmin',
      'POST',
      `/devices/${w.side.A.devices['1']}/commands`,
      { type: 'toggle', capability: 'power' },
      200,
    );
    await w.send('aAdmin', 'PATCH', `/devices/${w.side.A.devices.U}`, {
      name: 'Renamed lamp',
      groupIds: [w.side.A.groups['1']],
    });
    await w.send('aAdmin', 'PATCH', `/groups/${w.side.A.groups['1']}`, { name: 'Renamed room' });
    await w.send('aAdmin', 'PATCH', `/networks/${w.side.A.id}`, { name: 'Renamed net' });
    await quiet(w.hub, w.tokens.aAdmin);
    await pong('two');
    socket.close();
    const types = frames.map((f) => JSON.parse(f).type as string);
    expect(types.filter((t) => !['server:hello', 'pong'].includes(t))).toEqual([]);
    for (const s of hidden(res.user.id)) expect(frames.join('').includes(s), s).toBe(false);
  });
});

describe('approval (N8)', () => {
  it('[NFR-SEC-01] a pending member sees nothing until approved; a removed one needs a valid code', async () => {
    const send = (token: string, method: string, url: string, body?: unknown) =>
      w.hub.inject({
        method: method as 'GET',
        url: `${API_PREFIX}${url}`,
        remoteAddress: freshIp(),
        headers: { authorization: `Bearer ${token}` },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
    const net = w.side.B.id;
    await w.send('bAdmin', 'PATCH', `/networks/${net}`, { approveJoins: true });
    const code = (
      (await w.send('bAdmin', 'POST', `/networks/${net}/join-code`, { maxUses: 1 })) as {
        code: string;
      }
    ).code;
    const { res } = await signUp('newcomer');
    const t = res.token!;
    const id = res.user.id;
    const preview = await send(t, 'POST', '/networks/join/preview', { code });
    expect(preview.json()).toMatchObject({
      admins: expect.arrayContaining(['bAdmin']),
      approveJoins: true,
    });
    const events = w.hub.events.length;
    expect((await send(t, 'POST', '/networks/join', { code })).json()).toMatchObject({
      id: net,
      status: 'pending',
    });
    const update = w.hub.events.slice(events).find((e) => e.type === 'access.updated');
    expect(update).toMatchObject({ userIds: expect.arrayContaining([id, w.users.bAdmin]) });

    const sees = async () => ({
      devices: (await send(t, 'GET', '/devices')).json().items.length as number,
      groups: (await send(t, 'GET', '/groups')).json().items.length as number,
      events: (await send(t, 'GET', '/events')).json().items.length as number,
      one: (await send(t, 'GET', `/devices/${w.side.B.devices['1']}`)).statusCode,
    });
    expect(await sees()).toEqual({ devices: 0, groups: 0, events: 0, one: 404 });
    expect((await send(t, 'GET', `/networks/${net}/members`)).statusCode).toBe(403);
    expect((await send(t, 'GET', '/auth/me')).json().access).toMatchObject({
      admin: false,
      deviceGroupIds: [],
      networks: [{ id: net, status: 'pending' }],
    });

    // the fixture network's "Everyone" group was deleted, so approval alone grants no devices
    await w.send('bAdmin', 'PATCH', `/networks/${net}/members/${id}`, { status: 'active' });
    await w.send('bAdmin', 'PUT', `/user-groups/${w.side.B.userGroup}/members`, {
      userIds: [w.users.bMember, id],
    });
    expect(await sees()).toMatchObject({ devices: 1, one: 200 });

    await w.send('bAdmin', 'DELETE', `/networks/${net}/members/${id}`);
    expect(await sees()).toEqual({ devices: 0, groups: 0, events: 0, one: 404 });
    expect((await send(t, 'POST', '/networks/join', { code })).statusCode).toBe(403);
    expect(w.hub.nexus.deps.repos.networks.member(net, id)).toBeUndefined();
  });
});
