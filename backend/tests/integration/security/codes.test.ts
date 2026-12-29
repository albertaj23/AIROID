/**
 * Access codes (contract 2.3.0; WAVE7_PLAN §5.4; risks N2, N8, N10): storage, one answer for every
 * bad code, single use under a race, and the limits.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY, HOUR, MINUTE, startCodesHub, type CodesHub, type Res } from './codes-setup.js';
import { freshIp } from './setup.js';

const INVALID = 'This code is not valid or has expired';
const UNKNOWN = 'ZZZZZ-ZZZZZ';
let h: CodesHub;
afterEach(async () => {
  vi.restoreAllMocks();
  await h.close();
});

const preview = (token: string, code: unknown, ip?: string) =>
  h.call(token, 'POST', '/networks/join/preview', { code }, ip ? { ip } : {});
const join = (token: string, code: unknown, ip?: string) =>
  h.call(token, 'POST', '/networks/join', { code }, ip ? { ip } : {});
const create = (token: string, hubCode: unknown, ip?: string, name = 'Flat') =>
  h.call(token, 'POST', '/networks', { name, hubCode }, ip ? { ip } : {});

/** Everything about an answer a caller could tell apart, without the request id and the date. */
const shape = (r: Res) => {
  const { requestId, ...error } = r.body.error;
  expect(requestId).toBeTruthy();
  const { date: _d, 'content-length': _l, ...headers } = r.headers;
  return JSON.stringify({ status: r.status, error, headers });
};

describe('how codes are kept (NFR-SEC-02)', () => {
  it('[NFR-SEC-02] a code is 50 random bits, stored only as a keyed MAC, and returned once', async () => {
    h = await startCodesHub();
    const hubCode = await h.hubCode();
    const net = await h.network('Flat');
    const codes = [hubCode, net.code, await h.joinCode(net.id)];
    for (const code of codes) expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(new Set(codes).size).toBe(3);

    const forms = codes.flatMap((c) => {
      const bare = c.replace('-', '');
      return [c, bare, createHash('sha256').update(bare).digest('hex')];
    });
    const stored = fs
      .readdirSync(h.hub.dataDir)
      .filter((f) => f.startsWith('nexus.db'))
      .map((f) => fs.readFileSync(path.join(h.hub.dataDir, f)).toString('latin1'))
      .join('');
    for (const form of forms) expect(stored.includes(form)).toBe(false);

    const later: string[] = [JSON.stringify(h.hub.events)];
    for (const url of [
      '/hub/codes',
      `/networks/${net.id}/join-code`,
      '/networks',
      '/hub/networks',
      '/auth/me',
      '/account-events',
      '/events',
      '/users',
    ])
      later.push((await h.call(h.owner, 'GET', url)).text);
    for (const form of forms) expect(later.join('').includes(form)).toBe(false);
  });

  it('[NFR-SEC-02] codes stay valid across a restart', async () => {
    h = await startCodesHub();
    const hubCode = await h.hubCode();
    const net = await h.network('Flat');
    await h.hub.nexus.app.close();
    const { createNexusApp } = await import('../../../src/server/app.js');
    const nexus = await createNexusApp(h.hub.config, { env: {}, clock: h.clock });
    h.hub.nexus = nexus;
    h.hub.inject = (o) => nexus.app.inject(o);
    const guest = await h.signUp('guest');
    expect((await join(guest.token, net.code)).status).toBe(200);
    expect((await create(guest.token, hubCode)).status).toBe(201);
  });
});

describe('one answer for every bad code (N2)', () => {
  it('[NFR-SEC-01] unknown, malformed, expired, used-up, revoked and wrong-kind answer alike', async () => {
    h = await startCodesHub();
    // One network per state, since a new join code replaces the old one.
    const expired = await h.joinCode((await h.network('Attic')).id, { expiresInDays: 1 });
    const hubExpired = await h.hubCode();
    h.clock.advance(DAY);

    const usedUp = await h.joinCode((await h.network('Flat')).id, { maxUses: 1 });
    expect((await join((await h.signUp('first')).token, usedUp)).status).toBe(200);
    const shed = await h.network('Shed');
    const replaced = shed.code;
    await h.joinCode(shed.id);
    const gone = await h.network('Loft');
    await h.call(h.owner, 'DELETE', `/networks/${gone.id}/join-code`);

    const hubUsed = await h.hubCode();
    expect((await create((await h.signUp('maker')).token, hubUsed)).status).toBe(201);
    const hubRevoked = await h.hubCode();
    const list = (await h.call(h.owner, 'GET', '/hub/codes')).body.items as { id: string }[];
    await h.call(h.owner, 'DELETE', `/hub/codes/${list[0]!.id}`);
    const hubForJoin = await h.hubCode();
    const liveJoin = (await h.network('Barn')).code;

    const spy = vi.spyOn(h.hub.nexus.deps.repos.accessCodes, 'findByMac');
    const bad = {
      unknown: UNKNOWN,
      empty: '',
      short: 'ABC',
      long: 'A'.repeat(256),
      symbols: '!!!!!-!!!!!',
      sql: "' OR 1=1 --",
    };
    const joinBad = { ...bad, usedUp, replaced, expired, revoked: gone.code, hubKind: hubForJoin };
    const hubBad = {
      ...bad,
      used: hubUsed,
      revoked: hubRevoked,
      expired: hubExpired,
      joinKind: liveJoin,
    };

    const shapes = new Map<string, string>();
    let n = 0;
    const record = async (label: string, send: (token: string) => Promise<Res>) => {
      const who = await h.signUp(`probe${++n}`);
      spy.mockClear();
      shapes.set(label, shape(await send(who.token)));
      expect(spy, label).toHaveBeenCalledTimes(1);
    };
    for (const [label, code] of Object.entries(joinBad)) {
      await record(`preview ${label}`, (t) => preview(t, code));
      await record(`join ${label}`, (t) => join(t, code));
    }
    for (const [label, code] of Object.entries(hubBad))
      await record(`create ${label}`, (t) => create(t, code));
    const answers = new Set(shapes.values());
    expect([...answers], JSON.stringify([...shapes], null, 1)).toHaveLength(1);
    expect(JSON.parse([...answers][0]!)).toMatchObject({
      status: 403,
      error: { code: 'FORBIDDEN', message: INVALID },
    });
  });

  it('[NFR-SEC-01] creating a network without a code is refused, except for the hub owner', async () => {
    h = await startCodesHub();
    const guest = await h.signUp('guest');
    const before = h.hub.nexus.deps.repos.networks.list().length;
    const res = await h.call(guest.token, 'POST', '/networks', { name: 'Mine' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe(INVALID);
    expect(h.hub.nexus.deps.repos.networks.list()).toHaveLength(before);
    expect((await h.call(h.owner, 'POST', '/networks', { name: 'Own' })).status).toBe(201);
    // The owner needs none, and one they send is not used up.
    const code = await h.hubCode();
    expect((await create(h.owner, code)).status).toBe(201);
    expect((await create(guest.token, code)).status).toBe(201);
  });

  it('[NFR-SEC-01] a typed code ignores case, dashes and look-alikes', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const typed = ` ${net.code.replace('-', '').toLowerCase().replace(/0/g, 'o')} `;
    const res = await preview((await h.signUp('guest')).token, typed);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ networkName: 'Flat', admins: ['admin'], approveJoins: false });
  });
});

describe('uses (N8)', () => {
  it('[NFR-SEC-01] many parallel joins with a single-use code: exactly one succeeds', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const people = [];
    for (let i = 0; i < 18; i++) people.push(await h.signUp(`p${i}`));
    const code = await h.joinCode(net.id, { maxUses: 1 });
    const results = await Promise.all(people.map((p) => join(p.token, code)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 403)).toHaveLength(17);
    expect(h.hub.nexus.deps.repos.networks.members(net.id)).toHaveLength(2);
  });

  it('[NFR-SEC-01] many parallel creations with one hub code: exactly one network', async () => {
    h = await startCodesHub();
    const people = [];
    for (let i = 0; i < 8; i++) people.push(await h.signUp(`p${i}`));
    const code = await h.hubCode();
    const before = h.hub.nexus.deps.repos.networks.list().length;
    const results = await Promise.all(people.map((p) => create(p.token, code)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 403)).toHaveLength(7);
    expect(h.hub.nexus.deps.repos.networks.list()).toHaveLength(before + 1);
  });

  it('[NFR-SEC-01] no use for a preview, a member, a pending request or a join that fails', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const guest = await h.signUp('guest');
    expect((await preview(guest.token, net.code)).status).toBe(200);
    expect(await h.usesLeft(net.id)).toBe(10);

    const { repos } = h.hub.nexus.deps;
    vi.spyOn(repos.networks, 'putMember').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    expect((await join(guest.token, net.code)).status).toBe(500);
    expect(await h.usesLeft(net.id)).toBe(10);

    expect((await join(guest.token, net.code)).body).toMatchObject({
      id: net.id,
      role: 'member',
      status: 'active',
    });
    expect((await join(guest.token, net.code)).status).toBe(200);
    expect(await h.usesLeft(net.id)).toBe(9);
    // an admin of the network stays one
    expect((await join(h.owner, net.code)).body).toMatchObject({ role: 'admin' });
    expect(await h.usesLeft(net.id)).toBe(9);

    await h.call(h.owner, 'PATCH', `/networks/${net.id}`, { approveJoins: true });
    const other = await h.signUp('other');
    expect((await join(other.token, net.code)).body.status).toBe('pending');
    expect((await join(other.token, net.code)).body.status).toBe('pending');
    expect(await h.usesLeft(net.id)).toBe(8);
  });

  it('[NFR-SEC-01] a hub code is not used up by a creation that fails', async () => {
    h = await startCodesHub();
    const guest = await h.signUp('guest');
    const code = await h.hubCode();
    vi.spyOn(h.hub.nexus.deps.repos.networks, 'create').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    expect((await create(guest.token, code)).status).toBe(500);
    const made = await create(guest.token, code);
    expect(made.status).toBe(201);
    expect(made.body.joinCode).toMatchObject({ maxUses: 10, usesLeft: 10 });
  });
});

describe('join and hub codes are managed by the right people', () => {
  it('[NFR-SEC-01] join codes: network admins only, one active, revocable', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const member = await h.signUp('member');
    await join(member.token, net.code);
    for (const method of ['GET', 'POST', 'DELETE']) {
      const res = await h.call(
        member.token,
        method,
        `/networks/${net.id}/join-code`,
        method === 'POST' ? {} : undefined,
      );
      expect(res.status, method).toBe(403);
    }
    const second = await h.joinCode(net.id, { maxUses: 2, expiresInDays: 30 });
    const late = await h.signUp('late');
    expect((await preview(late.token, net.code)).status).toBe(403);
    expect((await preview(late.token, second)).status).toBe(200);
    expect((await h.call(h.owner, 'DELETE', `/networks/${net.id}/join-code`)).status).toBe(204);
    expect((await preview(late.token, second)).status).toBe(403);
    expect((await h.call(h.owner, 'GET', `/networks/${net.id}/join-code`)).body).toEqual({});
  });

  it('[NFR-SEC-01] removing someone revokes the join code they know; leaving does not', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const [leaver, removed] = [await h.signUp('leaver'), await h.signUp('removed')];
    for (const p of [leaver, removed]) expect((await join(p.token, net.code)).status).toBe(200);
    const drop = (token: string, id: string) =>
      h.call(token, 'DELETE', `/networks/${net.id}/members/${id}`);
    expect((await drop(leaver.token, leaver.id)).status).toBe(204);
    expect((await join(leaver.token, net.code)).status).toBe(200);
    expect((await drop(h.owner, removed.id)).status).toBe(204);
    expect((await join(removed.token, net.code)).status).toBe(403);
    expect(await h.usesLeft(net.id)).toBeUndefined();
    // Somebody else's network keeps its own code.
    const other = await h.network('Shop');
    await h.joinCode(net.id);
    expect((await join(removed.token, other.code)).status).toBe(200);
  });

  it.each(['disable', 'delete'] as const)(
    '[NFR-SEC-01] F-1: %s of an account revokes the join codes it may know, and no others',
    async (how) => {
      h = await startCodesHub();
      const [flat, shop] = [await h.network('Flat'), await h.network('Shop')];
      const priya = await h.signUp('priya');
      expect((await join(priya.token, flat.code)).status).toBe(200);
      const res =
        how === 'disable'
          ? await h.call(h.owner, 'POST', `/users/${priya.id}/disable`)
          : await h.call(h.owner, 'DELETE', `/users/${priya.id}`);
      expect(res.status).toBeLessThan(300);
      const again = await h.signUp('priya2');
      expect((await join(again.token, flat.code)).status).toBe(403);
      expect((await join(again.token, shop.code)).status).toBe(200);
    },
  );

  it('[NFR-SEC-01] hub codes: hub owner only, one use, 24 hours', async () => {
    h = await startCodesHub();
    const guest = await h.signUp('guest');
    for (const [method, url] of [
      ['GET', '/hub/codes'],
      ['POST', '/hub/codes'],
      ['DELETE', '/hub/codes/acc_01JF8Z3W5Q9V2K7M4N6P8R0009'],
    ] as const)
      expect((await h.call(guest.token, method, url)).status, method).toBe(403);
    const code = await h.hubCode();
    expect((await h.call(h.owner, 'GET', '/hub/codes')).body.items).toHaveLength(1);
    expect(
      (await h.call(h.owner, 'DELETE', '/hub/codes/acc_01JF8Z3W5Q9V2K7M4N6P8R0009')).status,
    ).toBe(404);
    h.clock.advance(DAY - MINUTE);
    expect((await create(guest.token, code)).status).toBe(201);
    expect((await h.call(h.owner, 'GET', '/hub/codes')).body.items).toEqual([]);
  });

  it('[NFR-SEC-01] a deleted network’s join code is dead', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    await h.call(h.owner, 'DELETE', `/networks/${net.id}`, { name: 'Flat' });
    expect((await preview((await h.signUp('guest')).token, net.code)).status).toBe(403);
  });
});

describe('limits (N2)', () => {
  it('[NFR-SEC-05] 10 tries a minute per address, over preview, join and create, X-Forwarded-For ignored', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const ip = freshIp();
    const people = [await h.signUp('a'), await h.signUp('b'), await h.signUp('c')];
    const spoof = (i: number) => ({ ip, headers: { 'x-forwarded-for': `203.0.113.${i}` } });
    for (let i = 0; i < 10; i++) {
      const t = people[i % 3]!.token;
      const res =
        i % 3 === 0
          ? await h.call(t, 'POST', '/networks/join/preview', { code: net.code }, spoof(i))
          : i % 3 === 1
            ? await h.call(t, 'POST', '/networks/join', { code: UNKNOWN }, spoof(i))
            : await h.call(t, 'POST', '/networks', { name: 'x', hubCode: UNKNOWN }, spoof(i));
      expect(res.status, `try ${i}`).toBe(i % 3 === 0 ? 200 : 403);
    }
    for (const t of [people[0]!.token, h.owner]) {
      const res = await h.call(t, 'POST', '/networks/join/preview', { code: net.code }, spoof(99));
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    }
    expect((await preview(people[0]!.token, net.code)).status).toBe(200); // another address
    h.clock.advance(MINUTE);
    expect((await preview(people[0]!.token, net.code, ip)).status).toBe(200);
  });

  it('[NFR-SEC-05] 10 wrong codes an hour lock that account only, whatever its address or session', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const guesser = await h.signUp('guesser');
    const other = await h.signUp('other');
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      const send = [
        () => preview(guesser.token, UNKNOWN, ip),
        () => join(guesser.token, UNKNOWN, ip),
        () => create(guesser.token, UNKNOWN, ip),
      ][i % 3]!;
      expect((await send()).status).toBe(403);
    }
    expect((await preview(guesser.token, net.code)).status).toBe(429);
    expect((await join(guesser.token, net.code)).status).toBe(429);
    const again = await h.call(undefined, 'POST', '/auth/login', {
      username: 'guesser',
      password: guesser.password,
      clientType: 'android',
    });
    expect((await preview(again.body.token, net.code)).status).toBe(429);

    expect((await preview(other.token, net.code)).status).toBe(200);
    h.clock.advance(MINUTE);
    // Hammering while locked does not use up the address for other people.
    for (let i = 0; i < 20; i++)
      expect((await preview(guesser.token, UNKNOWN, ip)).status).toBe(429);
    expect((await preview(other.token, net.code, ip)).status).toBe(200);
    h.clock.advance(HOUR - 2 * MINUTE);
    expect((await preview(guesser.token, net.code)).status).toBe(429);
    h.clock.advance(MINUTE);
    expect((await preview(guesser.token, net.code)).status).toBe(200);
  });

  it('[NFR-SEC-05] parallel wrong codes cannot overshoot the account limit', async () => {
    h = await startCodesHub();
    const guesser = await h.signUp('guesser');
    const results = await Promise.all(
      Array.from({ length: 40 }, () => join(guesser.token, UNKNOWN)),
    );
    expect(results.filter((r) => r.status === 403)).toHaveLength(10);
    expect(results.filter((r) => r.status === 429)).toHaveLength(30);
  });
});

describe('resource limits (N10)', () => {
  it('[NFR-SEC-05] an account may administer 3 networks, without using up the code it is refused with', async () => {
    h = await startCodesHub();
    const guest = await h.signUp('guest');
    for (let i = 0; i < 3; i++)
      expect((await create(guest.token, await h.hubCode(), undefined, `N${i}`)).status).toBe(201);
    const code = await h.hubCode();
    const fourth = await create(guest.token, code);
    expect(fourth.status).toBe(409);
    expect(fourth.body.error.details).toEqual({ reason: 'network_limit' });
    // the answer says nothing about the code
    expect((await create(guest.token, UNKNOWN)).text.replace(/"requestId":"[^"]+"/, '')).toBe(
      fourth.text.replace(/"requestId":"[^"]+"/, ''),
    );
    expect((await create((await h.signUp('next')).token, code)).status).toBe(201);
    // the hub owner is not limited (existing hubs keep working)
    for (let i = 0; i < 4; i++)
      expect((await h.call(h.owner, 'POST', '/networks', { name: `O${i}` })).status).toBe(201);
  });

  it('[NFR-SEC-05] a network holds 200 devices', async () => {
    h = await startCodesHub();
    const net = await h.network('Flat');
    const { repos, ids, clock } = h.hub.nexus.deps;
    for (let i = 0; i < 199; i++) {
      const id = ids.next('device');
      repos.devices.create({
        id,
        stateId: id.replace(/^dev_/, 'st_'),
        name: `d${i}`,
        type: 'light',
        connection: 'simulator',
        capabilities: [],
        metadata: {},
        adapterConfig: {},
        groupIds: [],
        status: 'unknown',
        initialState: {},
        at: clock.nowIso(),
        networkId: net.id,
      });
    }
    const body = {
      name: 'Lamp',
      type: 'light',
      connection: 'simulator',
      capabilities: [{ name: 'power', type: 'boolean', writable: true }],
      adapterConfig: { tickMs: 0, latencyMs: 1 },
      networkId: net.id,
    };
    expect((await h.call(h.owner, 'POST', '/devices', body)).status).toBe(201);
    const full = await h.call(h.owner, 'POST', '/devices', body);
    expect(full.status).toBe(409);
    expect(full.body.error.details).toMatchObject({ reason: 'device_limit' });
    const elsewhere = await h.network('Shed');
    expect(
      (await h.call(h.owner, 'POST', '/devices', { ...body, networkId: elsewhere.id })).status,
    ).toBe(201);
  });

  it('[NFR-SEC-05] password changes have the login rate limit', async () => {
    h = await startCodesHub();
    const guest = await h.signUp('guest');
    const ip = freshIp();
    const change = () =>
      h.call(
        guest.token,
        'POST',
        '/auth/password',
        { currentPassword: 'wrong-password', newPassword: 'another-password' },
        { ip },
      );
    for (let i = 0; i < 10; i++) expect((await change()).status).toBe(403);
    expect((await change()).status).toBe(429);
  });
});
