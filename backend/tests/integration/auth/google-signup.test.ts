/**
 * ADR-0019 (BE-018) on the composed hub (temp SQLite, local OIDC issuer): the hub's nonce and
 * sign-up with Google, for the web (cookie) and Android (ticket in the response).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  API_PREFIX,
  AccountEventPage,
  GoogleNonce,
  GoogleSignupOffer,
  GoogleSignupRequired,
  LoginResponse,
  MeResponse,
  SESSION_COOKIE,
  User,
  UserList,
} from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig, type NexusConfig } from '../../../src/server/config.js';
import { CLIENT_ID, CLIENT_SECRET, startIssuer, type Issuer } from '../../helpers/oidc-issuer.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
let ip = 0;
const freshIp = () => `10.30.${(++ip >> 8) & 255}.${ip & 255}`; // the routes are rate limited

const TICKET_COOKIE = 'nexus_signup';
const STATE_COOKIE = 'nexus_oauth';
const HOST = { host: 'localhost:3000' };
const ORIGIN = { ...HOST, origin: 'http://localhost:3000' };

let issuer: Issuer;
beforeAll(async () => {
  issuer = await startIssuer();
});
afterAll(() => issuer.close());

const hubs: NexusApp[] = [];
afterEach(async () => {
  for (const h of hubs.splice(0)) await h.app.close();
});

interface Opts {
  token?: string;
  payload?: object;
  headers?: Record<string, string>;
  ip?: string;
}
type Res = { cookies: { name: string; value: string }[] };
const cookieOf = (res: Res, name: string) => res.cookies.find((c) => c.name === name)?.value;

async function hub(
  opts: {
    config?: Partial<NexusConfig>;
    env?: NodeJS.ProcessEnv;
    clock?: FakeClock;
    setup?: boolean;
  } = {},
) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gsignup-'));
  const config: NexusConfig = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'none'),
    ...opts.config,
  };
  const h = await createNexusApp(config, {
    env: {
      NEXUS_ENV: 'test',
      NEXUS_OIDC_TEST_ISSUER: issuer.url,
      NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
      NEXUS_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      ...opts.env,
    },
    ...(opts.clock ? { clock: opts.clock } : {}),
  });
  hubs.push(h);
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, o: Opts = {}) =>
    h.app.inject({
      method,
      url: `${API_PREFIX}${url}`,
      remoteAddress: o.ip ?? freshIp(),
      ...(o.payload ? { payload: o.payload } : {}),
      headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers },
    });
  const adminPassword = pw();
  let admin = '';
  if (opts.setup !== false) {
    const res = await call('POST', '/auth/setup', {
      payload: { username: 'admin', password: adminPassword, clientType: 'android' },
      ip: '127.0.0.1',
    });
    admin = LoginResponse.parse(res.json()).token!;
  }
  const now = () => opts.clock?.now().getTime() ?? Date.now();
  const idToken = (claims: Parameters<Issuer['sign']>[0] = {}) =>
    issuer.sign({ sub: 'g-meera', email: 'meera@example.com', ...claims }, now());
  const nonce = async () => {
    const res = await call('POST', '/auth/google/nonce');
    expect(res.statusCode, res.body).toBe(200);
    return GoogleNonce.parse(res.json());
  };
  const signIn = (token: string, extra: object = {}, clientType = 'android') =>
    call('POST', '/auth/google/token', {
      payload: { idToken: token, clientType, ...extra },
      headers: clientType === 'web' ? ORIGIN : {},
    });
  /** An Android offer for this Google account. */
  const offer = async (claims: Parameters<Issuer['sign']>[0] = {}) => {
    const res = await signIn(await idToken(claims), { offerSignup: true });
    expect(res.statusCode, res.body).toBe(200);
    return GoogleSignupRequired.parse(res.json()).signup;
  };
  const finish = (payload: object, o: Opts = {}) =>
    call('POST', '/auth/google/signup', { ...o, payload: { clientType: 'android', ...payload } });
  const info = (payload: object = {}, o: Opts = {}) =>
    call('POST', '/auth/google/signup/info', { ...o, payload });
  const users = async () =>
    UserList.parse((await call('GET', '/users', { token: admin })).json()).items;
  const events = async () =>
    AccountEventPage.parse(
      (await call('GET', '/account-events', { token: admin })).json(),
    ).items.map((e) => e.type);
  const login = (username: string, password: string, clientType: 'web' | 'android') =>
    call('POST', '/auth/login', { payload: { username, password, clientType } });
  const signup = (username: string, extra: object = {}) =>
    call('POST', '/auth/signup', {
      payload: { username, password: pw(), clientType: 'android', ...extra },
    });

  /** The web redirect flow up to the hub's answer to the callback. */
  const redirect = async (claims: Parameters<Issuer['sign']>[0] = {}, late = () => {}) => {
    const start = await call('GET', '/auth/google/start', { headers: HOST });
    const state = cookieOf(start, STATE_COOKIE)!;
    const back = await issuer.authorize(start.headers.location as string, {
      sub: 'g-meera',
      email: 'meera@example.com',
      iat: Math.floor(now() / 1000),
      exp: Math.floor(now() / 1000) + 3600,
      ...claims,
    });
    late();
    const res = await call('GET', `/auth/google/callback?${new URLSearchParams(back).toString()}`, {
      headers: { ...HOST, cookie: `${STATE_COOKIE}=${state}` },
    });
    return { res, state, back, ticket: cookieOf(res, TICKET_COOKIE) };
  };
  const web = (ticket: string) => ({
    headers: { ...ORIGIN, cookie: `${TICKET_COOKIE}=${ticket}` },
  });

  return {
    ...h,
    call,
    admin,
    adminPassword,
    idToken,
    nonce,
    signIn,
    offer,
    finish,
    info,
    users,
    events,
    login,
    signup,
    redirect,
    web,
  };
}

describe('the hub’s nonce', () => {
  it('[NFR-SEC-01] is random, lasts 10 minutes and works once', async () => {
    const clock = new FakeClock(new Date().toISOString());
    const s = await hub({ clock });
    const a = await s.nonce();
    const b = await s.nonce();
    expect(a.nonce).not.toBe(b.nonce);
    expect(Date.parse(a.expiresAt)).toBe(clock.now().getTime() + 10 * 60_000);

    const token = await s.idToken({ nonce: a.nonce });
    const first = await s.signIn(token, { nonce: a.nonce, offerSignup: true });
    expect(first.statusCode, first.body).toBe(200);
    expect((await s.signIn(token, { nonce: a.nonce, offerSignup: true })).statusCode).toBe(401);
    // a new token cannot reuse it either
    expect((await s.signIn(await s.idToken({ nonce: a.nonce }))).statusCode).toBe(401);

    clock.advance(10 * 60_000);
    const late = await s.signIn(await s.idToken({ nonce: b.nonce }), { nonce: b.nonce });
    expect(late.statusCode).toBe(401);
  });

  it('[NFR-SEC-01] body and token must agree, and only the hub’s own nonces count', async () => {
    const s = await hub();
    const { nonce } = await s.nonce();
    const made = randomBytes(32).toString('base64url');
    const refused = [
      s.signIn(await s.idToken({ nonce: made }), { nonce: made, offerSignup: true }),
      s.signIn(await s.idToken({ nonce: made }), { offerSignup: true }),
      s.signIn(await s.idToken(), { nonce, offerSignup: true }),
      s.signIn(await s.idToken({ nonce: made }), { nonce, offerSignup: true }),
    ];
    for (const res of await Promise.all(refused)) expect(res.statusCode, res.body).toBe(401);
    // none of those used it up, and neither does a token that does not verify
    const forged = `${await s.idToken({ nonce })}x`;
    expect((await s.signIn(forged, { nonce })).statusCode).toBe(401);
    const ok = await s.signIn(await s.idToken({ nonce }), { offerSignup: true });
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it('[NFR-SEC-01] older apps send none, unless the hub requires one', async () => {
    const lax = await hub();
    expect((await lax.signIn(await lax.idToken(), { offerSignup: true })).statusCode).toBe(200);

    const s = await hub({ config: { googleNonceRequired: true } });
    expect((await s.signIn(await s.idToken(), { offerSignup: true })).statusCode).toBe(401);
    const link = async (token: string) =>
      s.call('POST', '/auth/google/link', {
        token: s.admin,
        payload: { idToken: token, currentPassword: s.adminPassword },
      });
    expect((await link(await s.idToken())).statusCode).toBe(403);
    const { nonce } = await s.nonce();
    const token = await s.idToken({ nonce });
    expect((await link(token)).statusCode).toBe(200);
    expect((await link(token)).statusCode).toBe(403); // replayed
    // the web redirect flow has its own nonce and needs none of the hub's
    const web = await s.redirect({ sub: 'other', email: 'other@example.com' });
    expect(web.res.headers.location).toBe('/signup/google');
  });

  it('[NFR-SEC-01] join, link and delete refuse a nonce the hub did not issue', async () => {
    const s = await hub({ env: { NEXUS_MAIL_TRANSPORT: 'none' } });
    const bad = { nonce: randomBytes(32).toString('base64url') };
    const link = await s.call('POST', '/auth/google/link', {
      token: s.admin,
      payload: { idToken: await s.idToken(bad), currentPassword: s.adminPassword },
    });
    expect(link.statusCode).toBe(403);
    const invited = await s.call('POST', '/users', {
      token: s.admin,
      payload: { username: 'sam', email: 'sam@example.com', role: 'member' },
    });
    const join = User.parse(invited.json()).invitation!.link!.split('/').pop()!;
    const joinWith = async (extra: object) =>
      s.call('POST', '/auth/join', {
        payload: {
          token: join,
          google: {
            idToken: await s.idToken({ sub: 'g-sam', email: 'sam@example.com', ...extra }),
          },
          clientType: 'android',
        },
      });
    expect((await joinWith(bad)).statusCode).toBe(403);
    const joined = await joinWith({ nonce: (await s.nonce()).nonce });
    expect(joined.statusCode, joined.body).toBe(200);

    // a Google-only account deletes itself with a fresh token
    const token = LoginResponse.parse(joined.json()).token!;
    const remove = async (extra: object) =>
      s.call('DELETE', '/auth/me', {
        token,
        payload: { idToken: await s.idToken({ sub: 'g-sam', email: 'sam@example.com', ...extra }) },
      });
    expect((await remove(bad)).statusCode).toBe(403);
    expect((await remove({ nonce: (await s.nonce()).nonce })).statusCode).toBe(204);
  });

  it('[NFR-SEC-01] is refused on a hub without Google, and is rate limited', async () => {
    const off = await hub({ env: { NEXUS_GOOGLE_CLIENT_ID: '' } });
    expect((await off.call('POST', '/auth/google/nonce')).statusCode).toBe(409);
    const s = await hub();
    const from = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push((await s.call('POST', '/auth/google/nonce', { ip: from })).statusCode);
    expect(statuses.filter((x) => x === 200)).toHaveLength(10);
    expect(statuses[10]).toBe(429);
  });
});

describe('an unknown Google account', () => {
  it('[FR-AUTH-01] is offered sign-up only when the client asks', async () => {
    const s = await hub();
    const plain = await s.signIn(await s.idToken());
    expect(plain.statusCode).toBe(403);
    expect(plain.json().error.message).toBe('Ask an admin to invite this email');

    const offer = await s.offer();
    expect(offer).toMatchObject({ email: 'meera@example.com', suggestedUsername: 'meera' });
    expect(offer.ticket).toBeTruthy();
    expect(await s.users()).toHaveLength(1);
  });

  it('[NFR-SEC-01] a web client gets the ticket only as a cookie', async () => {
    const s = await hub();
    const res = await s.signIn(await s.idToken(), { offerSignup: true }, 'web');
    expect(res.statusCode, res.body).toBe(200);
    const ticket = cookieOf(res, TICKET_COOKIE)!;
    expect(GoogleSignupRequired.parse(res.json()).signup.ticket).toBeUndefined();
    expect(res.body).not.toContain(ticket);
  });

  it('[FR-AUTH-01] the web redirect goes to "Choose your username", cookie only', async () => {
    const s = await hub();
    const { res, ticket } = await s.redirect();
    expect(res.headers.location).toBe('/signup/google');
    expect(cookieOf(res, SESSION_COOKIE)).toBeUndefined();
    const header = [res.headers['set-cookie']].flat().find((c) => c!.startsWith(TICKET_COOKIE))!;
    expect(header).toMatch(/Max-Age=600/);
    expect(header).toMatch(/Path=\/api\/v1\/auth\/google;/);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(res.body).not.toContain(ticket!);

    const info = await s.info({}, s.web(ticket!));
    expect(info.statusCode, info.body).toBe(200);
    expect(GoogleSignupOffer.parse(info.json())).toEqual({
      email: 'meera@example.com',
      suggestedUsername: 'meera',
      expiresAt: expect.any(String),
    });
    expect(info.body).not.toContain(ticket!);
  });

  it('[FR-AUTH-01] the suggested name is valid and free, ignoring capitals', async () => {
    const s = await hub();
    expect((await s.signup('Meera.K')).statusCode).toBe(200);
    expect((await s.signup('meera.k2')).statusCode).toBe(200);
    const suggest = async (email: string) => (await s.offer({ email })).suggestedUsername;
    expect(await suggest('meera.k@example.com')).toBe('meera.k3');
    expect(await suggest("o'b+c@example.com")).toBe('obc');
    expect(await suggest('+++@example.com')).toBe('user');
    // an address the contract cannot show is refused rather than stored
    const odd = await s.signIn(await s.idToken({ email: 'a!b@example.com' }), {
      offerSignup: true,
    });
    expect(odd.statusCode, odd.body).toBe(409);
    expect(await suggest(`${'x'.repeat(64)}@example.com`)).toBe('x'.repeat(64));
  });

  it('[NFR-SEC-01] D5: an email that has an account is never linked or offered', async () => {
    const s = await hub({ env: { NEXUS_MAIL_TRANSPORT: 'none' } });
    await s.call('POST', '/users', {
      token: s.admin,
      payload: { username: 'sam', email: 'sam@example.com', role: 'member', password: pw() },
    });
    const claims = { sub: 'new-sub', email: 'Sam@Example.com' };
    const api = await s.signIn(await s.idToken(claims), { offerSignup: true });
    expect(api.statusCode).toBe(409);
    expect(api.json().error).toMatchObject({
      message: 'You already have an account with this email. Sign in, then link Google.',
      details: { reason: 'email_in_use' },
    });
    const web = await s.redirect(claims);
    expect(web.res.headers.location).toBe('/login?google_error=email_in_use');
    expect(web.ticket).toBeUndefined();
    expect(cookieOf(web.res, SESSION_COOKIE)).toBeUndefined();
    expect((await s.signIn(await s.idToken(claims))).statusCode).toBe(403); // not linked
  });

  it('[ADR-0019] someone else’s unverified address does not block its real owner', async () => {
    const s = await hub({ env: { NEXUS_MAIL_TRANSPORT: 'none' } });
    expect((await s.signup('squatter', { email: 'meera@example.com' })).statusCode).toBe(200);
    const res = await s.finish({ ticket: (await s.offer()).ticket, username: 'meera' });
    expect(res.statusCode, res.body).toBe(200);
    expect(LoginResponse.parse(res.json()).user.email).toBe('meera@example.com');
  });

  it('[NFR-SEC-01] a disabled account stays refused', async () => {
    const s = await hub();
    const made = await s.finish({ ticket: (await s.offer()).ticket, username: 'meera' });
    const { id } = LoginResponse.parse(made.json()).user;
    await s.call('POST', `/users/${id}/disable`, { token: s.admin });
    const res = await s.signIn(await s.idToken(), { offerSignup: true });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toBe('This account is disabled');
    expect((await s.redirect()).res.headers.location).toBe('/login?google_error=disabled');
  });

  it('[NFR-SEC-01] sign-up off, no first account or a full hub: refused before offering', async () => {
    for (const [opts, status, reason] of [
      [{ config: { signup: false } }, 403, undefined],
      [{ config: { maxAccounts: 1 } }, 409, 'account_limit'],
      [{ setup: false }, 409, 'setup_required'],
    ] as const) {
      const s = await hub(opts);
      const api = await s.signIn(await s.idToken(), { offerSignup: true });
      expect(api.statusCode, api.body).toBe(status);
      expect(api.json().error.details?.reason).toBe(reason);
      const web = await s.redirect();
      expect(web.res.headers.location).toBe('/login?google_error=signup_closed');
      expect(web.ticket).toBeUndefined();
    }
  });
});

describe('finishing the sign-up', () => {
  it('[FR-AUTH-01] Android: the account signs in by password, web and Android, and by Google', async () => {
    const s = await hub();
    const password = pw();
    const offer = await s.offer();
    const res = await s.finish({ ticket: offer.ticket, username: 'meera', password });
    expect(res.statusCode, res.body).toBe(200);
    const made = LoginResponse.parse(res.json());
    expect(made.token).toBeTruthy();
    expect(made.user).toMatchObject({
      username: 'meera',
      email: 'meera@example.com',
      role: 'member',
      status: 'active',
    });
    const me = MeResponse.parse((await s.call('GET', '/auth/me', { token: made.token! })).json());
    expect(me.google).toMatchObject({ linked: true, hasPassword: true });
    expect(await s.events()).toEqual(expect.arrayContaining(['account.created', 'google.linked']));
    for (const clientType of ['web', 'android'] as const) {
      const login = await s.login('meera', password, clientType);
      expect(login.statusCode, login.body).toBe(200);
      expect(LoginResponse.parse(login.json()).user.id).toBe(made.user.id);
    }
    const again = await s.signIn(await s.idToken(), { offerSignup: true });
    expect(LoginResponse.parse(again.json()).user.id).toBe(made.user.id);
  });

  it('[FR-AUTH-01] web: the cookie makes a session, is cleared, and the password works', async () => {
    const s = await hub();
    const password = pw();
    const { ticket } = await s.redirect();
    const res = await s.finish({ clientType: 'web', username: 'meera', password }, s.web(ticket!));
    expect(res.statusCode, res.body).toBe(200);
    expect(LoginResponse.parse(res.json()).token).toBeUndefined();
    expect(cookieOf(res, SESSION_COOKIE)).toBeTruthy();
    expect(cookieOf(res, TICKET_COOKIE)).toBe('');
    for (const clientType of ['web', 'android'] as const)
      expect((await s.login('meera', password, clientType)).statusCode).toBe(200);
    expect((await s.redirect()).res.headers.location).toBe('/');
  });

  it('[NFR-SEC-01] web takes only the cookie, Android only the body ticket', async () => {
    const s = await hub();
    const ticket = (await s.offer()).ticket!;
    const gone = [
      s.finish({ clientType: 'web', ticket, username: 'a' }, { headers: ORIGIN }),
      s.finish({ username: 'b' }, s.web(ticket)),
      s.finish({ username: 'c' }),
      s.info(),
    ];
    for (const res of await Promise.all(gone)) expect(res.statusCode, res.body).toBe(410);
    // the cookie is only honoured from the hub's own pages
    for (const origin of ['http://localhost:9999', undefined]) {
      const res = await s.finish(
        { clientType: 'web', username: 'meera' },
        {
          headers: { ...HOST, cookie: `${TICKET_COOKIE}=${ticket}`, ...(origin ? { origin } : {}) },
        },
      );
      expect(res.statusCode, res.body).toBe(403);
    }
    expect((await s.info({ ticket })).statusCode).toBe(200);
    expect(await s.users()).toHaveLength(1);
  });

  it('[NFR-SEC-01] a tampered, expired or used ticket is 410', async () => {
    const clock = new FakeClock(new Date().toISOString());
    const s = await hub({ clock });
    const ticket = (await s.offer()).ticket!;
    const [data, mac] = ticket.split('.') as [string, string];
    const other = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(data, 'base64url').toString()),
        email: 'eve@example.com',
      }),
    ).toString('base64url');
    for (const bad of [`${other}.${mac}`, `${ticket}x`, 'x'.repeat(40)]) {
      expect((await s.info({ ticket: bad })).statusCode).toBe(410);
      expect((await s.finish({ ticket: bad, username: 'eve' })).statusCode).toBe(410);
    }
    clock.advance(10 * 60_000);
    expect((await s.info({ ticket })).statusCode).toBe(410);
    expect((await s.finish({ ticket, username: 'meera' })).statusCode).toBe(410);

    const fresh = (await s.offer()).ticket!;
    const made = await s.finish({ ticket: fresh, username: 'meera' });
    expect(made.statusCode, made.body).toBe(200);
    expect((await s.finish({ ticket: fresh, username: 'meera2' })).statusCode).toBe(410);
    // not even after the account is gone again
    const { id } = LoginResponse.parse(made.json()).user;
    await s.call('DELETE', `/users/${id}`, { token: s.admin });
    const after = await s.finish({ ticket: fresh, username: 'meera2' });
    expect(after.statusCode, after.body).toBe(410);
    expect(after.json().error.message).toMatch(/expired|used/);
    expect(await s.users()).toHaveLength(1);
  });

  it('[NFR-SEC-01] the ticket and the state cookie cannot stand in for each other', async () => {
    const s = await hub();
    const ticket = (await s.offer()).ticket!;
    const start = await s.call('GET', '/auth/google/start', { headers: HOST });
    const state = cookieOf(start, STATE_COOKIE)!;
    expect((await s.info({ ticket: state })).statusCode).toBe(410);
    expect((await s.finish({ ticket: state, username: 'eve' })).statusCode).toBe(410);
    const q = new URL(start.headers.location as string).searchParams.get('state')!;
    const res = await s.call('GET', `/auth/google/callback?code=x&state=${q}`, {
      headers: { ...HOST, cookie: `${STATE_COOKIE}=${ticket}` },
    });
    expect(res.headers.location).toBe('/login?google_error=state');
  });

  it('[ADR-0019] a redirect that comes back too late says it expired', async () => {
    const clock = new FakeClock(new Date().toISOString());
    const s = await hub({ clock });
    const { res, ticket } = await s.redirect({}, () => clock.advance(10 * 60_000));
    expect(res.headers.location).toBe('/login?google_error=expired');
    expect(ticket).toBeUndefined();
  });

  it('[NFR-SEC-01] a taken name keeps the ticket; a weak password is refused', async () => {
    const s = await hub();
    const ticket = (await s.offer()).ticket!;
    const taken = await s.finish({ ticket, username: 'ADMIN' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.details.reason).toBe('username_taken');
    for (const password of ['meera-at-home-42', 'longname-for-meera']) {
      const res = await s.finish({ ticket, username: 'longname', password });
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json().error.details.field).toBe('password');
    }
    expect((await s.finish({ ticket, username: 'meera' })).statusCode).toBe(200);
  });

  it('[NFR-SEC-01] the sign-up rules are checked again when finishing', async () => {
    const s = await hub({ config: { maxAccounts: 2 } });
    const ticket = (await s.offer()).ticket!;
    expect((await s.signup('first')).statusCode).toBe(200);
    const full = await s.finish({ ticket, username: 'meera' });
    expect(full.statusCode).toBe(409);
    expect(full.json().error.details.reason).toBe('account_limit');

    const t = await hub({ env: { NEXUS_MAIL_TRANSPORT: 'none' } });
    const late = (await t.offer()).ticket!;
    await t.call('POST', '/users', {
      token: t.admin,
      payload: { username: 'm', email: 'meera@example.com', role: 'member', password: pw() },
    });
    const used = await t.finish({ ticket: late, username: 'meera' });
    expect(used.statusCode).toBe(409);
    expect(used.json().error.details.reason).toBe('email_in_use');

    const off = await hub();
    const before = (await off.offer()).ticket!;
    off.deps.config.signup = false;
    expect((await off.finish({ ticket: before, username: 'meera' })).statusCode).toBe(403);
    expect(await off.users()).toHaveLength(1);
  });

  it('[NFR-SEC-01] two people racing for one username: one wins, the other may retry', async () => {
    const s = await hub();
    const a = (await s.offer({ sub: 'g-a', email: 'a@example.com' })).ticket!;
    const b = (await s.offer({ sub: 'g-b', email: 'b@example.com' })).ticket!;
    const results = await Promise.all([
      s.finish({ ticket: a, username: 'meera', password: pw() }),
      s.finish({ ticket: b, username: 'MEERA', password: pw() }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const loser = results[0]!.statusCode === 409 ? a : b;
    expect((await s.finish({ ticket: loser, username: 'other' })).statusCode).toBe(200);
    expect(await s.users()).toHaveLength(3);
  });

  it('[NFR-SEC-01] two sign-ups racing for one Google id make one account', async () => {
    const s = await hub();
    const a = (await s.offer()).ticket!;
    const b = (await s.offer()).ticket!;
    const results = await Promise.all([
      s.finish({ ticket: a, username: 'one', password: pw() }),
      s.finish({ ticket: b, username: 'two', password: pw() }),
      s.finish({ ticket: a, username: 'three', password: pw() }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 410, 410]);
    expect(await s.users()).toHaveLength(2);
  });

  it('[NFR-SEC-01] it shares normal sign-up’s limit for one address', async () => {
    const s = await hub();
    const ticket = (await s.offer()).ticket!;
    const from = freshIp();
    for (let i = 0; i < 5; i++)
      await s.call('POST', '/auth/signup', {
        ip: from,
        payload: { username: 'admin', password: pw(), clientType: 'android' },
      });
    for (let i = 0; i < 5; i++)
      expect((await s.finish({ ticket, username: 'admin' }, { ip: from })).statusCode).toBe(409);
    expect((await s.finish({ ticket, username: 'meera' }, { ip: from })).statusCode).toBe(429);
  });

  it('[NFR-SEC-01] no ticket, ID token, nonce or password reaches the log', async () => {
    const s = await hub();
    const lines: string[] = [];
    for (const level of ['debug', 'info', 'warn', 'error'] as const)
      vi.spyOn(s.deps.log, level).mockImplementation((...args: unknown[]) => {
        // Fastify's own request lines carry the raw objects here; the hub's logger writes only
        // method and URL path for those (server/http.ts).
        const first = args[0] as { req?: unknown; res?: unknown };
        if (!first.req && !first.res) lines.push(JSON.stringify(args));
      });
    const { nonce } = await s.nonce();
    const token = await s.idToken({ nonce });
    const offer = await s.signIn(token, { nonce, offerSignup: true });
    const ticket = GoogleSignupRequired.parse(offer.json()).signup.ticket!;
    await s.signIn(token, { nonce });
    await s.info({ ticket });
    const web = await s.redirect({ sub: 'g-web', email: 'web@example.com' });
    const password = pw();
    expect((await s.finish({ ticket, username: 'meera', password })).statusCode).toBe(200);
    const log = lines.join('\n');
    expect(log).toContain('account.created');
    for (const secret of [nonce, token, ticket, web.ticket!, web.state, web.back.code, password])
      expect(log).not.toContain(secret);
  });
});
