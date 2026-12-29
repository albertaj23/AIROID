/**
 * Open sign-up (contract 2.3.0; WAVE7_PLAN §5.1, §5.3; risks N5, N6) and the clean-up of accounts
 * that were never used.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type * as Argon2 from '@node-rs/argon2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_PREFIX, SESSION_COOKIE } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { HOME_NETWORK_ID } from '../../../src/core/repositories.js';
import { createNexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';
import { DAY, HOUR, startCodesHub, START, type CodesHub } from './codes-setup.js';
import { freshIp } from './setup.js';

const hashes = vi.hoisted(() => ({ n: 0 }));
vi.mock('@node-rs/argon2', async (load) => {
  const real = await load<typeof Argon2>();
  return {
    ...real,
    hash: (...args: Parameters<typeof real.hash>) => {
      hashes.n += 1;
      return real.hash(...args);
    },
  };
});

let h: CodesHub | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const password = () => randomBytes(12).toString('base64url');
const signup = (body: Record<string, unknown>, ip?: string, headers?: Record<string, string>) =>
  h!.call(
    undefined,
    'POST',
    '/auth/signup',
    { password: password(), clientType: 'android', ...body },
    { ...(ip ? { ip } : {}), ...(headers ? { headers } : {}) },
  );
const setupStatus = async () => (await h!.call(undefined, 'GET', '/auth/setup')).body;

describe('sign-up', () => {
  it('[FR-AUTH-01] makes a member account in no network and signs in', async () => {
    h = await startCodesHub();
    expect(await setupStatus()).toMatchObject({ needsSetup: false, signupOpen: true });
    const res = await signup({ username: 'meera', clientType: 'web' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ username: 'meera', role: 'member', status: 'active' });
    expect(res.body.token).toBeUndefined();
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    const android = await signup({ username: 'ravi' });
    const me = await h.call(android.body.token, 'GET', '/auth/me');
    expect(me.body.access).toEqual({ admin: false, deviceGroupIds: [], networks: [] });
    const events = (await h.call(h.owner, 'GET', '/account-events')).body.items;
    expect(events[0]).toMatchObject({ type: 'account.created', username: 'ravi' });
  });

  it('[NFR-SEC-01] F-3: a name that differs only in capitals is taken, for sign-up and for admins', async () => {
    h = await startCodesHub();
    const priya = await h.signUp('priya');
    const before = hashes.n;
    for (const username of ['Priya', 'PRIYA', 'priya']) {
      const res = await signup({ username });
      expect(res.status, username).toBe(409);
      expect(res.body.error.details).toMatchObject({ reason: 'username_taken' });
    }
    expect(hashes.n).toBe(before);
    const made = await h.call(h.owner, 'POST', '/users', {
      username: 'pRiya',
      password: password(),
      role: 'member',
    });
    expect(made.status).toBe(409);
    // Sign-in stays exact: the other spelling is simply unknown.
    const login = (username: string) =>
      h!.call(undefined, 'POST', '/auth/login', {
        username,
        password: priya.password,
        clientType: 'android',
      });
    expect((await login('priya')).status).toBe(200);
    expect((await login('Priya')).status).toBe(401);
  });

  it('[FR-GRP-01] F-2: someone who joins Home on a new hub can use its devices at once', async () => {
    h = await startCodesHub();
    const code = await h.joinCode(HOME_NETWORK_ID);
    const make = async (name: string) =>
      (await h!.call(h!.owner, 'POST', '/groups', { name, networkId: HOME_NETWORK_ID })).body.id;
    const kitchen = await make('Kitchen');
    const guest = await h.signUp('guest');
    expect((await h.call(guest.token, 'POST', '/networks/join', { code })).status).toBe(200);
    const garage = await make('Garage');
    const seen = (await h.call(guest.token, 'GET', '/groups')).body.items as { id: string }[];
    expect(seen.map((g) => g.id).sort()).toEqual([kitchen, garage].sort());
  });

  it('[NFR-SEC-03] takes only a username, password and client type, with the usual rules', async () => {
    h = await startCodesHub();
    for (const body of [
      { username: 'a', email: 'not-an-address' },
      { username: 'a', role: 'admin' },
      { username: 'a b' },
      { username: 'x'.repeat(65) },
      { username: 'a', password: 'short' },
      { username: 'a', clientType: 'cli' },
    ])
      expect((await signup(body)).status, JSON.stringify(body)).toBe(400);
    expect(h.hub.nexus.deps.repos.users.count()).toBe(1);
  });

  it('[ADR-0019] an email given at sign-up is not yet stored, so it blocks nobody', async () => {
    h = await startCodesHub();
    const res = await signup({ username: 'mailed', email: 'a@example.com' });
    expect(res.status).toBe(200);
    expect(h.hub.nexus.deps.repos.users.findByEmail('a@example.com')).toBeUndefined();
    expect(h.hub.nexus.deps.repos.users.findByUsername('mailed')!.email).toBeUndefined();
  });

  it('[NFR-SEC-01] 409 before the hub has its first account', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-signup-'));
    const nexus = await createNexusApp(
      { ...loadConfig({ NEXUS_DATA_DIR: dataDir }), webDistDir: path.join(dataDir, 'no-web') },
      { env: {}, clock: new FakeClock(START) },
    );
    try {
      const res = await nexus.app.inject({
        method: 'POST',
        url: `${API_PREFIX}/auth/signup`,
        payload: { username: 'first', password: password(), clientType: 'web' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.details).toEqual({ reason: 'setup_required' });
      expect(nexus.deps.repos.users.count()).toBe(0);
      const status = await nexus.app.inject({ method: 'GET', url: `${API_PREFIX}/auth/setup` });
      expect(status.json()).toMatchObject({ needsSetup: true, signupOpen: false });
    } finally {
      await nexus.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('[NFR-SEC-01] 403 when sign-up is off', async () => {
    h = await startCodesHub({ signup: false });
    expect(await setupStatus()).toMatchObject({ signupOpen: false });
    const before = hashes.n;
    expect((await signup({ username: 'meera' })).status).toBe(403);
    expect(hashes.n).toBe(before);
    expect(h.hub.nexus.deps.repos.users.count()).toBe(1);
  });

  it('[NFR-SEC-05] refused at the account limit, also when many arrive at once', async () => {
    h = await startCodesHub({ maxAccounts: 3 });
    const results = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((username) => signup({ username })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(h.hub.nexus.deps.repos.users.count()).toBe(3);
    expect(await setupStatus()).toMatchObject({ signupOpen: false });
    const before = hashes.n;
    const full = await signup({ username: 'f' });
    expect(full.body.error.details).toEqual({ reason: 'account_limit' });
    expect(hashes.n).toBe(before);
  });

  it('[FR-AUTH-01] two sign-ups for one username at once: one succeeds', async () => {
    h = await startCodesHub();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => signup({ username: 'meera' })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.details).toEqual({
      reason: 'username_taken',
    });
    expect(h.hub.nexus.deps.repos.users.count()).toBe(2);
  });

  it('[NFR-SEC-05] 10 an hour per address, refused before hashing, X-Forwarded-For ignored', async () => {
    h = await startCodesHub();
    const ip = freshIp();
    await signup({ username: 'u0' }, ip);
    for (let i = 1; i < 10; i++) await signup({ username: 'u0' }, ip); // taken ones count too
    const before = hashes.n;
    for (let i = 0; i < 5; i++) {
      const res = await signup({ username: `v${i}` }, ip, { 'x-forwarded-for': `203.0.113.${i}` });
      expect(res.status).toBe(429);
    }
    expect(hashes.n).toBe(before);
    expect((await signup({ username: 'w' })).status).toBe(200);
    h.clock.advance(HOUR);
    expect((await signup({ username: 'x' }, ip)).status).toBe(200);
  });

  it('[NFR-SEC-01] a cross-site form cannot sign anyone up, as for login', async () => {
    h = await startCodesHub();
    const users = h.hub.nexus.deps.repos.users;
    for (const type of ['text/plain', 'application/x-www-form-urlencoded']) {
      const res = await h.hub.inject({
        method: 'POST',
        url: `${API_PREFIX}/auth/signup`,
        headers: { 'content-type': type, origin: 'http://evil.example' },
        payload: JSON.stringify({ username: 'csrf', password: password(), clientType: 'web' }),
      });
      expect(res.statusCode, type).toBe(400);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    const rebound = await signup({ username: 'csrf' }, undefined, { host: 'evil.example' });
    expect(rebound.status).toBe(403);
    expect(users.count()).toBe(1);
  });
});

describe('clean-up of accounts that were never used (N5)', () => {
  it('[NFR-SEC-01] removes only unused sign-ups older than 7 days, and ends their sessions', async () => {
    h = await startCodesHub();
    const { repos, clock } = h.hub.nexus.deps;
    const net = await h.network('Flat');

    const unused = await h.signUp('unused');
    const joined = await h.signUp('joinedandleft');
    await h.call(joined.token, 'POST', '/networks/join', { code: net.code });
    await h.call(joined.token, 'DELETE', `/networks/${net.id}/members/${joined.id}`);
    await h.call(h.owner, 'PATCH', `/networks/${net.id}`, { approveJoins: true });
    const asked = await h.signUp('askedandrefused');
    await h.call(asked.token, 'POST', '/networks/join', { code: net.code });
    await h.call(h.owner, 'DELETE', `/networks/${net.id}/members/${asked.id}`);
    const maker = await h.signUp('madeanddeleted');
    const made = await h.call(maker.token, 'POST', '/networks', {
      name: 'Mine',
      hubCode: await h.hubCode(),
    });
    await h.call(maker.token, 'DELETE', `/networks/${made.body.network.id}`, { name: 'Mine' });
    const google = await h.signUp('google');
    repos.googleIdentities.link({
      sub: 's1',
      userId: google.id,
      email: 'g@example.com',
      linkedAt: clock.nowIso(),
    });
    repos.googleIdentities.unlink(google.id);
    const promoted = await h.signUp('promoted');
    await h.call(h.owner, 'PATCH', `/users/${promoted.id}`, { role: 'admin' });
    await h.call(h.owner, 'PATCH', `/users/${promoted.id}`, { role: 'member' });
    const disabled = await h.signUp('disabled');
    await h.call(h.owner, 'POST', `/users/${disabled.id}/disable`);
    const invited = await h.call(h.owner, 'POST', '/users', {
      username: 'invited',
      email: 'i@example.com',
      role: 'member',
    });
    const byOwner = await h.call(h.owner, 'POST', '/users', {
      username: 'byowner',
      password: password(),
      role: 'member',
    });
    // as the CLI and the bootstrap make them
    repos.users.create({
      id: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0C11',
      username: 'cli',
      passwordHash: 'x',
      at: clock.nowIso(),
    });
    // those two have no network either
    for (const id of [invited.body.id, byOwner.body.id])
      repos.networks.removeMember('net_00000000000000000000000001', id);

    const names = () =>
      repos.users
        .list()
        .map((u) => u.username)
        .sort();
    const all = names();
    h.clock.advance(7 * DAY - HOUR);
    expect(names()).toEqual(all);
    h.clock.advance(2 * HOUR);
    expect(names()).toEqual(all.filter((n) => n !== 'unused'));

    expect((await h.call(unused.token, 'GET', '/auth/me')).status).toBe(401);
    expect(h.hub.events.some((e) => e.type === 'session.revoked')).toBe(true);
    const events = (await h.call(h.owner, 'GET', '/account-events')).body.items;
    expect(events[0]).toMatchObject({ type: 'account.deleted', userId: unused.id });
    // the freed name can be taken again
    await h.signUp('unused');
  });
});
