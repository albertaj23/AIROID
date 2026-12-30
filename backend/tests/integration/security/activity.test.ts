/** Who may see a network's activity, and who did what (ADR-0020), on the real composition root. */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AccountEventPage,
  API_PREFIX,
  CommandPage,
  CommandRecord,
  EventPage,
  GroupCommandResponse,
  LoginResponse,
  NetworkList,
  NetworkMemberList,
  User,
  type ActivityAccess,
  type EventRecord,
} from '@nexus/contracts';
import { connect, type TestClient } from '../ws/helpers.js';
import { startWorld, type World } from './networks-setup.js';
import { freshIp, quiet } from './setup.js';

type Who = 'aAdmin' | 'chosen' | 'plain' | 'removed' | 'outsider';
const SETTINGS: ActivityAccess[] = ['members', 'chosen', 'admins'];
const MAY: Record<ActivityAccess, Who[]> = {
  members: ['aAdmin', 'chosen', 'plain'],
  chosen: ['aAdmin', 'chosen'],
  admins: ['aAdmin'],
};

let w: World;
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;

const newMember = async (username: string) => {
  const password = randomBytes(12).toString('base64url');
  const id = User.parse(
    await w.send('owner', 'POST', '/users', { username, password, role: 'member' }),
  ).id;
  const { repos, clock } = w.hub.nexus.deps;
  repos.networks.putMember({
    networkId: w.side.A.id,
    userId: id,
    role: 'member',
    status: 'active',
    at: clock.nowIso(),
  });
  const res = await w.hub.inject({
    method: 'POST',
    url: `${API_PREFIX}/auth/login`,
    remoteAddress: freshIp(),
    payload: { username, password, clientType: 'android' },
  });
  return { id, token: LoginResponse.parse(res.json()).token! };
};

const call = async (token: string, method: string, url: string, body?: object) => {
  const res = await w.hub.inject({
    method: method as 'GET',
    url: `${API_PREFIX}${url}`,
    headers: { authorization: `Bearer ${token}` },
    remoteAddress: freshIp(),
    ...(body ? { payload: body } : {}),
  });
  return { status: res.statusCode, body: res.body ? (res.json() as unknown) : undefined };
};
const events = async (token: string, query = '') => {
  const res = await call(token, 'GET', `/events?limit=200${query}`);
  expect(res.status).toBe(200);
  return EventPage.parse(res.body);
};
const history = (token: string, deviceId: string) =>
  call(token, 'GET', `/devices/${deviceId}/commands`);
const setAccess = (net: 'A' | 'B', activityAccess: ActivityAccess) =>
  w.send(net === 'A' ? 'aAdmin' : 'bAdmin', 'PATCH', `/networks/${w.side[net].id}`, {
    activityAccess,
  });
const flag = (userId: string, canSeeActivity: boolean) =>
  w.send('aAdmin', 'PATCH', `/networks/${w.side.A.id}/members/${userId}`, { canSeeActivity });
const toggle = async (token: string, deviceId: string) => {
  const res = await call(token, 'POST', `/devices/${deviceId}/commands`, {
    type: 'toggle',
    capability: 'power',
  });
  expect(res.status).toBe(200);
  return CommandRecord.parse(res.body);
};
const myNetwork = async (token: string, id: string) =>
  NetworkList.parse((await call(token, 'GET', '/networks')).body).items.find((n) => n.id === id)!;
/** Everything that names a device of this side. */
const about = (side: 'A' | 'B', items: EventRecord[]) => {
  const mine = new Set(Object.values(w.side[side].devices));
  return items.filter((e) => mine.has(e.deviceId!));
};

beforeAll(async () => {
  w = await startWorld();
  await w.hub.listen();
  tokens.aAdmin = w.tokens.aAdmin;
  ids.aAdmin = w.users.aAdmin;
  tokens.outsider = w.tokens.bMember;
  ids.outsider = w.users.bMember;
  for (const who of ['chosen', 'plain', 'removed'] as const) {
    const made = await newMember(who);
    tokens[who] = made.token;
    ids[who] = made.id;
  }
  await w.send('aAdmin', 'PUT', `/user-groups/${w.side.A.userGroup}/members`, {
    userIds: [w.users.aMember, ids.chosen, ids.plain, ids.removed],
  });
  await w.send('aAdmin', 'DELETE', `/networks/${w.side.A.id}/members/${ids.removed}`);
  await flag(ids.chosen, true);
}, 60_000);
afterAll(async () => {
  await w.hub.close();
});

describe('who may see activity', () => {
  it.each(SETTINGS)('[ADR-0020] "%s": both history routes, every kind of person', async (s) => {
    await setAccess('A', s);
    const a1 = w.side.A.devices['1'];
    const group = w.side.A.groups['1'];
    for (const who of ['aAdmin', 'chosen', 'plain', 'removed', 'outsider'] as const) {
      const may = MAY[s].includes(who);
      const member = who !== 'removed' && who !== 'outsider';
      for (const q of [
        '',
        `&deviceId=${a1}`,
        `&groupId=${group}`,
        '&type=command.succeeded',
        `&networkId=${w.side.A.id}`,
      ]) {
        const page = await events(tokens[who], q);
        expect(about('A', page.items).length > 0, `${s} ${who} ${q}`).toBe(may);
        if (!may) expect(page.nextCursor, `${s} ${who} ${q}`).toBeUndefined();
      }
      const res = await history(tokens[who], a1);
      expect(res.status, `${s} ${who}`).toBe(member ? 200 : 404);
      if (member) expect(CommandPage.parse(res.body).items.length > 0, `${s} ${who}`).toBe(may);
      if (member) expect((await myNetwork(tokens[who], w.side.A.id)).canSeeActivity).toBe(may);
      // Live state is not activity.
      if (member) expect((await call(tokens[who], 'GET', `/devices/${a1}/state`)).status).toBe(200);
    }
  });

  it('[ADR-0020] one command is read by its sender, or by whoever may see activity', async () => {
    await setAccess('A', 'admins');
    const a1 = w.side.A.devices['1'];
    const mine = await toggle(tokens.plain, a1);
    const theirs = await toggle(tokens.aAdmin, a1);
    expect((await call(tokens.plain, 'GET', `/commands/${mine.id}`)).status).toBe(200);
    expect((await call(tokens.plain, 'GET', `/commands/${theirs.id}`)).status).toBe(404);
    expect((await call(tokens.aAdmin, 'GET', `/commands/${mine.id}`)).status).toBe(200);
  });

  it('[ADR-0020] a repeated key does not tell who sent the first command', async () => {
    await setAccess('A', 'admins');
    const body = { type: 'toggle', capability: 'power', idempotencyKey: 'shared-key-1' };
    const url = `/devices/${w.side.A.devices['1']}/commands`;
    const first = CommandRecord.parse((await call(tokens.aAdmin, 'POST', url, body)).body);
    const again = CommandRecord.parse((await call(tokens.plain, 'POST', url, body)).body);
    expect(again.id).toBe(first.id);
    expect(again.actor).toBeUndefined();
  });

  it('[ADR-0020] pages are full and their cursors name nothing hidden', async () => {
    // `both` administers A and is an ordinary member of B, which only admins may read.
    await setAccess('A', 'members');
    await setAccess('B', 'admins');
    for (let i = 0; i < 4; i++) {
      await toggle(w.tokens.aAdmin, w.side.A.devices['1']);
      await toggle(w.tokens.bAdmin, w.side.B.devices['1']);
    }
    await quiet(w.hub, w.tokens.aAdmin);
    const all = (await events(w.tokens.both)).items;
    expect(about('B', all)).toEqual([]);
    expect(about('A', all).length).toBeGreaterThan(5);
    const paged: EventRecord[] = [];
    let before = '';
    for (;;) {
      const res = await call(w.tokens.both, 'GET', `/events?limit=3${before}`);
      const page = EventPage.parse(res.body);
      paged.push(...page.items);
      if (!page.nextCursor) break;
      expect(page.items).toHaveLength(3);
      expect(page.nextCursor).toBe(page.items[2]!.id);
      before = `&before=${page.nextCursor}`;
    }
    expect(paged.map((e) => e.id)).toEqual(all.map((e) => e.id));
    const b1 = w.side.B.devices['1'];
    expect((await events(w.tokens.both, `&deviceId=${b1}`)).items).toEqual([]);
    expect((await events(w.tokens.both, `&networkId=${w.side.B.id}`)).items).toEqual([]);
    expect(CommandPage.parse((await history(w.tokens.both, b1)).body).items).toEqual([]);
  });

  it('[ADR-0020][NFR-SEC-01] only an admin of the network changes the switch or a flag', async () => {
    const net = `/networks/${w.side.A.id}`;
    for (const who of ['plain', 'outsider'] as const) {
      expect([403, 404]).toContain(
        (await call(tokens[who], 'PATCH', net, { activityAccess: 'members' })).status,
      );
      expect([403, 404]).toContain(
        (await call(tokens[who], 'PATCH', `${net}/members/${ids.plain}`, { canSeeActivity: true }))
          .status,
      );
    }
  });

  it('[ADR-0020] both changes are recorded in account activity, once each', async () => {
    const recorded = async () =>
      AccountEventPage.parse(
        await w.send('owner', 'GET', '/account-events?limit=200'),
      ).items.filter((e) => e.type === 'network.activity_access_changed');
    await setAccess('A', 'members');
    const before = await recorded();
    await setAccess('A', 'chosen');
    await setAccess('A', 'chosen');
    await flag(ids.plain, true);
    await flag(ids.plain, false);
    await flag(ids.plain, false);
    const added = (await recorded()).slice(0, -before.length || undefined);
    expect(added.map((e) => [e.userId, e.actorId])).toEqual([
      [ids.plain, ids.aAdmin],
      [ids.plain, ids.aAdmin],
      [ids.aAdmin, undefined],
    ]);
    const list = NetworkMemberList.parse(
      await w.send('aAdmin', 'GET', `/networks/${w.side.A.id}/members`),
    ).items;
    expect(list.find((m) => m.userId === ids.chosen)?.canSeeActivity).toBe(true);
    expect(list.find((m) => m.userId === ids.plain)?.canSeeActivity).toBe(false);
  });
});

describe('open connections', () => {
  const open = async (token: string) => {
    const c = await connect(w.hub.wsUrl!, { bearer: token });
    await c.hello();
    c.subscribe();
    await c.roundTrip('subscribed');
    return c;
  };
  let nonce = 0;
  const settle = (c: TestClient) => c.roundTrip(`n${++nonce}`);
  const results = (c: TestClient) => c.of('command:result').map((m) => m.data.command.id);
  const changes = (c: TestClient) => c.of('access.changed').length;

  it('[ADR-0020][FR-RT-01] a change applies at once, and your own results keep coming', async () => {
    await setAccess('A', 'members');
    const c = await open(tokens.plain);
    const a1 = w.side.A.devices['1'];
    const seen = await toggle(tokens.aAdmin, a1);
    await c.waitFor('command:result', (m) => m.data.command.id === seen.id);

    let n = changes(c);
    await setAccess('A', 'chosen');
    await settle(c);
    expect(changes(c)).toBe(n + 1);
    const hidden = await toggle(tokens.aAdmin, a1);
    const own = await toggle(tokens.plain, a1);
    await c.waitFor('command:result', (m) => m.data.command.id === own.id);
    await settle(c);
    expect(results(c)).not.toContain(hidden.id);
    // Live state still arrives.
    expect(c.of('device:updated').some((m) => m.data.state.version === hidden.resultVersion)).toBe(
      true,
    );

    n = changes(c);
    await flag(ids.plain, true);
    await settle(c);
    expect(changes(c)).toBe(n + 1);
    const shown = await toggle(tokens.aAdmin, a1);
    await c.waitFor('command:result', (m) => m.data.command.id === shown.id);

    n = changes(c);
    await flag(ids.plain, false);
    await settle(c);
    expect(changes(c)).toBe(n + 1);
    const gone = await toggle(tokens.aAdmin, a1);
    await settle(c);
    expect(results(c)).not.toContain(gone.id);
    expect(c.violations).toEqual([]);
    await c.closeAndWait();
  });
});

describe('who did it', () => {
  const actorOf = (id: string, username: string) => ({ id, username });
  const named = async (query: string) =>
    (await events(w.tokens.aAdmin, query)).items.map((e) => [e.type, e.actor?.id]);

  it('[ADR-0020][D8] a command and what it caused carry the person', async () => {
    const a1 = w.side.A.devices['1'];
    const c = await toggle(tokens.chosen, a1);
    const me = actorOf(ids.chosen, 'chosen');
    expect(c.actor).toEqual(me);
    const page = (await events(w.tokens.aAdmin, `&deviceId=${a1}`)).items;
    expect(page.find((e) => e.payload.commandId === c.id)?.actor).toEqual(me);
    expect(
      page.find((e) => e.type === 'device.state_changed' && e.payload.version === c.resultVersion)
        ?.actor,
    ).toEqual(me);
  });

  it('[ADR-0020][D8] a group command names the sender on every member', async () => {
    const res = await call(tokens.chosen, 'POST', `/groups/${w.side.A.groups['1']}/commands`, {
      capability: 'power',
      value: true,
    });
    expect(res.status).toBe(202);
    const { items } = GroupCommandResponse.parse(res.body);
    expect(items.length).toBeGreaterThan(0);
    await quiet(w.hub, w.tokens.aAdmin);
    for (const item of items) {
      expect(item.command?.actor?.id).toBe(ids.chosen);
      const stored = await call(w.tokens.aAdmin, 'GET', `/commands/${item.command!.id}`);
      expect(CommandRecord.parse(stored.body).actor?.id).toBe(ids.chosen);
    }
  });

  it('[ADR-0020][D8] changes a person makes to a device are named too', async () => {
    const d = w.side.A.devices.U;
    await w.send('aAdmin', 'PATCH', `/devices/${d}`, {
      name: 'Hall lamp',
      groupIds: [w.side.A.groups['2']],
    });
    const seen = await named(`&deviceId=${d}`);
    expect(seen).toContainEqual(['device.updated', ids.aAdmin]);
    expect(seen).toContainEqual(['device.moved', ids.aAdmin]);
    await w.send('aAdmin', 'DELETE', `/devices/${d}`);
    expect(await named(`&deviceId=${d}`)).toContainEqual(['device.removed', ids.aAdmin]);
  });

  it('[ADR-0020][D8] a deleted account leaves its history, without the name', async () => {
    const a1 = w.side.A.devices['1'];
    const before = (await events(w.tokens.aAdmin, `&deviceId=${a1}`)).items.map((e) => e.id);
    const theirs = CommandPage.parse((await history(w.tokens.aAdmin, a1)).body).items.filter(
      (c) => c.actor?.id === ids.chosen,
    );
    expect(theirs.length).toBeGreaterThan(0);
    await w.send('owner', 'DELETE', `/users/${ids.chosen}`);
    const after = (await events(w.tokens.aAdmin, `&deviceId=${a1}`)).items;
    expect(after.map((e) => e.id)).toEqual(before);
    expect(after.some((e) => e.actor?.id === ids.chosen)).toBe(false);
    const stored = CommandPage.parse((await history(w.tokens.aAdmin, a1)).body).items;
    for (const c of theirs) {
      const now = stored.find((x) => x.id === c.id);
      expect(now).toBeDefined();
      expect(now!.actor).toBeUndefined();
    }
  });
});
