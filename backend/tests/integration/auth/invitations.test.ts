/**
 * ADR-0014 on the composed hub (temp SQLite, `file` mail, local OIDC issuer): invitations and
 * join, account states, password reset and Google sign-in.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  AccountEventPage,
  AccountLink,
  AccountTokenInfo,
  LinkGoogleResponse,
  LoginResponse,
  MeResponse,
  SESSION_COOKIE,
  SetupStatus,
  User,
  UserList,
  WS_PATH,
} from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import type { AuthModule } from '../../../src/modules/auth/index.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';
import { CLIENT_ID, CLIENT_SECRET, startIssuer, type Issuer } from '../../helpers/oidc-issuer.js';
import { connect } from '../ws/helpers.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
let ip = 0;
const freshIp = () => `10.20.${(++ip >> 8) & 255}.${ip & 255}`; // the routes are rate limited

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
}

async function hub(opts: { env?: NodeJS.ProcessEnv; clock?: FakeClock } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-invite-'));
  const config = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'none'),
  };
  const h = await createNexusApp(config, {
    env: {
      NEXUS_MAIL_TRANSPORT: 'file',
      NEXUS_PUBLIC_URL: 'http://hub.local:3000/',
      NEXUS_ENV: 'test',
      NEXUS_OIDC_TEST_ISSUER: issuer.url,
      NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
      NEXUS_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      ...opts.env,
    },
    ...(opts.clock ? { clock: opts.clock } : {}),
  });
  hubs.push(h);
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, o: Opts = {}) =>
    h.app.inject({
      method,
      url: url.startsWith('/api') ? url : `${API_PREFIX}${url}`,
      remoteAddress: freshIp(),
      ...(o.payload ? { payload: o.payload } : {}),
      headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers },
    });
  const adminPassword = pw();
  const setup = await h.app.inject({
    method: 'POST',
    url: `${API_PREFIX}/auth/setup`,
    payload: { username: 'admin', password: adminPassword, clientType: 'android' },
  });
  const admin = LoginResponse.parse(setup.json()).token!;
  const mailer = (h.modules.auth as AuthModule).services.mailer;

  /** Every mail in the outbox, decoded from quoted-printable. */
  const outbox = async () => {
    await mailer.idle();
    const dir = path.join(dataDir, 'outbox');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map((f) =>
      fs
        .readFileSync(path.join(dir, f), 'utf8')
        .replace(/=\r?\n/g, '')
        .replace(/=([0-9A-F]{2})/g, (_m, x: string) => String.fromCharCode(parseInt(x, 16))),
    );
  };
  const seen = new Set<string>();
  /** The link token of the newest mail of this kind that has not been returned before. */
  const mailedToken = async (kind: 'join' | 'reset') => {
    const tokens = (await outbox()).flatMap(
      (m) =>
        new RegExp(`http://hub\\.local:3000/${kind}/([A-Za-z0-9_-]{43})`).exec(m)?.slice(1) ?? [],
    );
    const next = tokens.find((t) => !seen.has(t));
    if (!next) throw new Error(`no new ${kind} mail`);
    seen.add(next);
    return next;
  };
  const invite = async (username: string, email: string, role = 'member') => {
    const res = await call('POST', '/users', {
      token: admin,
      payload: { username, email, role },
    });
    expect(res.statusCode, res.body).toBe(201);
    return User.parse(res.json());
  };
  const join = (token: string, password = pw()) =>
    call('POST', '/auth/join', { payload: { token, password, clientType: 'android' } });
  const member = async (username: string, email = `${username}@example.com`) => {
    const user = await invite(username, email);
    const password = pw();
    const res = await join(await mailedToken('join'), password);
    expect(res.statusCode, res.body).toBe(200);
    return { id: user.id, password, token: LoginResponse.parse(res.json()).token! };
  };
  const login = (username: string, password: string) =>
    call('POST', '/auth/login', { payload: { username, password, clientType: 'android' } });
  const events = async () =>
    AccountEventPage.parse(
      (await call('GET', '/account-events?limit=200', { token: admin })).json(),
    ).items.map((e) => e.type);
  const users = async () => UserList.parse((await call('GET', '/users', { token: admin })).json());
  return {
    h,
    call,
    admin,
    adminPassword,
    outbox,
    mailedToken,
    invite,
    join,
    member,
    login,
    events,
    users,
  };
}

describe('invitations and join', () => {
  it('[FR-AUTH-01] invite → mail → join with a password; the link works once', async () => {
    const s = await hub();
    const user = await s.invite('sam', 'Sam@Example.com');
    expect(user).toMatchObject({ status: 'invited', email: 'sam@example.com' });
    expect(user.invitation).toMatchObject({ delivery: 'queued' });
    expect(user.invitation!.link).toBeUndefined();
    const token = await s.mailedToken('join');
    const [mail] = await s.outbox();
    expect(mail).toContain('To: sam@example.com');
    expect(mail).toContain('admin invited you to AIROID');
    expect(mail).toContain('text/html');
    expect(mail).not.toContain('<img');
    expect((await s.users()).items[1]!.invitation).toMatchObject({ delivery: 'sent' });
    expect((await s.users()).mail).toEqual({ transport: 'file' });
    // nothing but the hash is stored
    expect(
      JSON.stringify(s.h.deps.repos.accountTokens.findForUser(user.id, 'invite')),
    ).not.toContain(token);

    // an invited account cannot sign in
    expect((await s.login('sam', pw())).statusCode).toBe(401);
    const info = await s.call('POST', '/auth/join/info', { payload: { token } });
    expect(AccountTokenInfo.parse(info.json())).toMatchObject({
      name: 'sam',
      email: 'sam@example.com',
    });
    const short = await s.join(token, 'short');
    expect(short.statusCode).toBe(400);
    const password = pw();
    const joined = await s.join(token, password);
    expect(joined.statusCode, joined.body).toBe(200);
    expect(LoginResponse.parse(joined.json()).user).toMatchObject({ status: 'active' });
    expect((await s.login('sam', password)).statusCode).toBe(200);
    for (const res of [
      await s.join(token),
      await s.call('POST', '/auth/join/info', { payload: { token } }),
    ]) {
      expect(res.statusCode).toBe(410);
      expect(res.json().error.code).toBe('GONE');
    }
    expect(await s.events()).toEqual(
      expect.arrayContaining(['account.created', 'account.invited', 'account.joined']),
    );
  });

  it('[ADR-0014] two people with one link: only one account session', async () => {
    const s = await hub();
    await s.invite('sam', 'sam@example.com');
    const token = await s.mailedToken('join');
    const results = await Promise.all([s.join(token), s.join(token)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 410]);
  });

  it('[ADR-0014] links expire after 48 h; resend replaces the old one; revoke removes', async () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const s = await hub({ clock });
    const user = await s.invite('sam', 'sam@example.com');
    const first = await s.mailedToken('join');
    const resent = await s.call('POST', `/users/${user.id}/invitation`, { token: s.admin });
    expect(resent.statusCode).toBe(200);
    const second = await s.mailedToken('join');
    expect((await s.join(first)).statusCode).toBe(410);
    clock.set(new Date('2026-12-25T10:00:00.000Z')); // exactly 48 h
    expect((await s.join(second)).statusCode).toBe(410);
    clock.set(new Date('2026-12-25T09:59:59.000Z'));
    const info = await s.call('POST', '/auth/join/info', { payload: { token: second } });
    expect(info.statusCode).toBe(200);
    expect(
      (await s.call('DELETE', `/users/${user.id}/invitation`, { token: s.admin })).statusCode,
    ).toBe(204);
    expect((await s.join(second)).statusCode).toBe(410);
    expect((await s.users()).items.map((u) => u.username)).toEqual(['admin']);
    expect(await s.events()).toEqual(
      expect.arrayContaining(['invitation.resent', 'invitation.revoked']),
    );
  });

  it('[ADR-0014] without mail the admin gets the link once, in that response only', async () => {
    const s = await hub({ env: { NEXUS_MAIL_TRANSPORT: 'none' } });
    const user = await s.invite('sam', 'sam@example.com');
    expect(user.invitation).toMatchObject({ delivery: 'manual' });
    expect(user.invitation!.link).toMatch(/^http:\/\/hub\.local:3000\/join\/[A-Za-z0-9_-]{43}$/);
    const listed = (await s.users()).items[1]!;
    expect(listed.invitation).toEqual({
      delivery: 'manual',
      expiresAt: user.invitation!.expiresAt,
    });
    expect((await s.users()).mail).toEqual({ transport: 'none' });
    const token = user.invitation!.link!.split('/').at(-1)!;
    expect((await s.join(token)).statusCode).toBe(200);
    expect(await s.outbox()).toEqual([]);
    const reset = await s.call('POST', `/users/${user.id}/password-reset`, { token: s.admin });
    expect(AccountLink.parse(reset.json()).link).toContain('/reset/');
  });

  it('[ADR-0014] mail that cannot be sent shows as failed; the request still succeeds', async () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const s = await hub({
      clock,
      // nothing listens on port 1: the connection is refused at once
      env: {
        NEXUS_MAIL_TRANSPORT: 'smtp',
        NEXUS_SMTP_URL: 'smtp://127.0.0.1:1',
        NEXUS_MAIL_FROM: 'hub@example.com',
      },
    });
    const user = await s.invite('sam', 'sam@example.com');
    expect(user.invitation).toMatchObject({ delivery: 'queued' });
    await expect
      .poll(async () => {
        clock.advance(10_000); // the retry delays
        return (await s.users()).items[1]!.invitation?.delivery;
      })
      .toBe('failed');
    expect(await s.events()).toContain('mail.failed');
  });

  it('[ADR-0014] creating: email or password needed, one account per email', async () => {
    const s = await hub();
    const post = (payload: object) => s.call('POST', '/users', { token: s.admin, payload });
    expect((await post({ username: 'a', role: 'member' })).statusCode).toBe(400);
    await s.invite('sam', 'sam@example.com');
    expect(
      (await post({ username: 'sam2', email: 'SAM@example.com', role: 'member' })).statusCode,
    ).toBe(409);
    expect(
      (await post({ username: 'sam', email: 'x@example.com', role: 'admin' })).statusCode,
    ).toBe(409);
    // the older form still makes an active account
    const legacy = await post({ username: 'old', password: pw(), role: 'member' });
    expect(User.parse(legacy.json())).toMatchObject({ status: 'active' });
  });
});

describe('account states and password reset', () => {
  it('[FR-AUTH-04] disabling ends every session and closes realtime with 4001', async () => {
    const s = await hub();
    const sam = await s.member('sam');
    await s.h.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = s.h.app.server.address() as { port: number };
    const ws = await connect(`ws://127.0.0.1:${port}${WS_PATH}`, { bearer: sam.token });
    await ws.hello();
    const res = await s.call('POST', `/users/${sam.id}/disable`, { token: s.admin });
    expect(User.parse(res.json())).toMatchObject({ status: 'disabled' });
    expect((await ws.closed).code).toBe(4001);
    expect((await s.call('GET', '/auth/me', { token: sam.token })).statusCode).toBe(401);
    const refused = await s.login('sam', sam.password);
    expect(refused.statusCode).toBe(401);
    expect(refused.json().error.message).toBe('Invalid username or password');
    expect(
      (await s.call('POST', `/users/${sam.id}/password-reset`, { token: s.admin })).statusCode,
    ).toBe(409);

    expect((await s.call('POST', `/users/${sam.id}/enable`, { token: s.admin })).statusCode).toBe(
      200,
    );
    expect((await s.login('sam', sam.password)).statusCode).toBe(200);
    expect(await s.events()).toEqual(
      expect.arrayContaining(['account.disabled', 'account.enabled']),
    );
    // members see neither the account log nor the admin actions
    const again = LoginResponse.parse((await s.login('sam', sam.password)).json()).token!;
    expect((await s.call('GET', '/account-events', { token: again })).statusCode).toBe(403);
    expect((await s.call('POST', `/users/${sam.id}/enable`, { token: again })).statusCode).toBe(
      403,
    );
  });

  it('[ADR-0014] guards: not yourself, not an invited account; invited admins do not count', async () => {
    const s = await hub();
    const me = MeResponse.parse((await s.call('GET', '/auth/me', { token: s.admin })).json()).user;
    const invited = await s.invite('boss', 'boss@example.com', 'admin');
    const status = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
      (await s.call(method, url, { token: s.admin, ...(payload ? { payload } : {}) })).statusCode;
    expect(await status('POST', `/users/${me.id}/disable`)).toBe(409);
    expect(await status('PATCH', `/users/${me.id}`, { role: 'member' })).toBe(409);
    expect(await status('POST', `/users/${invited.id}/disable`)).toBe(409);
    expect(await status('POST', `/users/${invited.id}/enable`)).toBe(409);
    expect(await status('POST', `/users/${invited.id}/password`, { newPassword: pw() })).toBe(409);
    expect(await status('POST', `/users/${me.id}/invitation`)).toBe(409);
    expect(await status('DELETE', `/users/${me.id}/invitation`)).toBe(409);
    // changing the address voids the link sent to the old one
    const token = await s.mailedToken('join');
    expect(await status('PATCH', `/users/${invited.id}`, { email: 'other@example.com' })).toBe(200);
    expect((await s.join(token)).statusCode).toBe(410);
  });

  it('[FR-AUTH-01][NFR-SEC-02] reset by mail: single use, ends all sessions', async () => {
    const s = await hub();
    const sam = await s.member('sam');
    const sent = await s.call('POST', `/users/${sam.id}/password-reset`, { token: s.admin });
    expect(AccountLink.parse(sent.json())).toMatchObject({ delivery: 'queued' });
    const token = await s.mailedToken('reset');
    // a reset link is not a join link
    expect((await s.join(token)).statusCode).toBe(410);
    const info = await s.call('POST', '/auth/reset/info', { payload: { token } });
    expect(AccountTokenInfo.parse(info.json()).name).toBe('sam');
    const next = pw();
    const done = await s.call('POST', '/auth/reset', { payload: { token, password: next } });
    expect(done.statusCode, done.body).toBe(204);
    expect((await s.call('GET', '/auth/me', { token: sam.token })).statusCode).toBe(401);
    expect((await s.login('sam', sam.password)).statusCode).toBe(401);
    expect((await s.login('sam', next)).statusCode).toBe(200);
    const again = await s.call('POST', '/auth/reset', { payload: { token, password: pw() } });
    expect(again.statusCode).toBe(410);
    expect(await s.events()).toEqual(
      expect.arrayContaining(['password.reset_requested', 'password.reset']),
    );
  });

  it('[NFR-SEC-01] the public routes are rate limited per IP', async () => {
    const s = await hub();
    for (const [url, payload] of [
      ['/auth/join/info', { token: 'x'.repeat(43) }],
      ['/auth/join', { token: 'x'.repeat(43), password: pw(), clientType: 'web' }],
      ['/auth/reset', { token: 'x'.repeat(43), password: pw() }],
      ['/auth/google/token', { idToken: 'x', clientType: 'web' }],
    ] as const) {
      const codes: number[] = [];
      for (let i = 0; i < 11; i++) {
        const res = await s.h.app.inject({
          method: 'POST',
          url: `${API_PREFIX}${url}`,
          remoteAddress: '10.99.0.1',
          payload,
        });
        codes.push(res.statusCode);
      }
      expect(codes.at(-1), url).toBe(429);
      expect(codes.slice(0, 10), url).not.toContain(429);
    }
  });
});

describe('Google sign-in: ID tokens', () => {
  const signIn = (s: Awaited<ReturnType<typeof hub>>, idToken: string) =>
    s.call('POST', '/auth/google/token', { payload: { idToken, clientType: 'android' } });

  it('[ADR-0014] join with Google needs the invited email; then signing in works', async () => {
    const s = await hub();
    expect(SetupStatus.parse((await s.call('GET', '/auth/setup')).json()).google).toEqual({
      clientId: CLIENT_ID,
      web: true,
    });
    const user = await s.invite('sam', 'sam@example.com');
    const token = await s.mailedToken('join');
    const withGoogle = async (claims: object) =>
      s.call('POST', '/auth/join', {
        payload: { token, google: { idToken: await issuer.sign(claims) }, clientType: 'android' },
      });
    expect((await withGoogle({ email: 'eve@example.com' })).statusCode).toBe(403);
    expect((await withGoogle({ email: 'sam@example.com', email_verified: false })).statusCode).toBe(
      403,
    );
    const joined = await withGoogle({ email: 'Sam@example.com', sub: 'sub-sam' });
    expect(joined.statusCode, joined.body).toBe(200);

    const again = await signIn(s, await issuer.sign({ sub: 'sub-sam', email: 'sam@example.com' }));
    expect(again.statusCode, again.body).toBe(200);
    const me = await s.call('GET', '/auth/me', { token: again.json().token });
    expect(MeResponse.parse(me.json()).google).toEqual({
      configured: true,
      linked: true,
      email: 'sam@example.com',
      hasPassword: false,
    });
    // a Google-only account links without a password (it has none), still only its own email
    const relink = (claims: object) =>
      issuer
        .sign(claims)
        .then((idToken) =>
          s.call('POST', '/auth/google/link', { token: again.json().token, payload: { idToken } }),
        );
    expect((await relink({ sub: 'sub-sam', email: 'sam@example.com' })).statusCode).toBe(200);
    expect((await relink({ sub: 'sub-eve', email: 'eve@example.com' })).statusCode).toBe(403);
    // no password, so Google cannot be unlinked
    expect(
      (await s.call('DELETE', '/auth/google/link', { token: again.json().token })).statusCode,
    ).toBe(409);
    expect((await s.login('sam', pw())).statusCode).toBe(401);

    await s.call('POST', `/users/${user.id}/disable`, { token: s.admin });
    const disabled = await signIn(
      s,
      await issuer.sign({ sub: 'sub-sam', email: 'sam@example.com' }),
    );
    expect(disabled.statusCode).toBe(403);
  });

  it('[NFR-SEC-01] without offerSignup, no sign-up through Google, not even with an account’s email', async () => {
    const s = await hub();
    await s.member('sam');
    for (const email of ['stranger@example.com', 'sam@example.com']) {
      const res = await signIn(s, await issuer.sign({ sub: 'new-sub', email }));
      expect(res.statusCode).toBe(403);
      expect(res.json().error.message).toBe('Ask an admin to invite this email');
    }
    expect((await s.users()).items).toHaveLength(2);
  });

  it('[NFR-SEC-01] a bad signature, audience, issuer or time is refused', async () => {
    const s = await hub();
    const now = Math.floor(Date.now() / 1000);
    const email = 'sam@example.com';
    const other = await startIssuer();
    const bad = {
      'foreign key': await other.sign({ email, iss: issuer.url }),
      audience: await issuer.sign({ email, aud: 'someone-else' }),
      issuer: await issuer.sign({ email, iss: 'https://accounts.google.com' }),
      expired: await issuer.sign({ email, iat: now - 7200, exp: now - 61 }),
      'issued in the future': await issuer.sign({ email, iat: now + 120 }),
      'unsigned garbage': 'aaaa.bbbb.cccc',
    };
    await other.close();
    for (const [what, idToken] of Object.entries(bad)) {
      const res = await signIn(s, idToken);
      expect(res.statusCode, what).toBe(401);
    }
    // inside the 60 s skew it verifies (and is then refused only for not being linked)
    const skewed = await signIn(s, await issuer.sign({ email, iat: now - 100, exp: now - 30 }));
    expect(skewed.statusCode).toBe(403);
  });

  it('[ADR-0014] link from a signed-in account, then unlink', async () => {
    const s = await hub();
    const sam = await s.member('sam');
    const link = async (claims: object, token = sam.token, currentPassword = sam.password) =>
      s.call('POST', '/auth/google/link', {
        token,
        payload: { idToken: await issuer.sign(claims), currentPassword },
      });
    expect((await link({ email: 'other@example.com', sub: 'g-sam' })).statusCode).toBe(403);
    const ok = await link({ email: 'sam@example.com', sub: 'g-sam' });
    expect(LinkGoogleResponse.parse(ok.json())).toEqual({ linked: true });
    expect((await link({ email: 'sam@example.com', sub: 'g-sam' })).statusCode).toBe(200);
    // one Google account, one user (the admin has no email yet, so only the sub decides)
    expect(
      (await link({ email: 'sam@example.com', sub: 'g-sam' }, s.admin, s.adminPassword)).statusCode,
    ).toBe(409);
    expect((await s.call('DELETE', '/auth/google/link', { token: sam.token })).statusCode).toBe(
      204,
    );
    expect((await s.call('DELETE', '/auth/google/link', { token: sam.token })).statusCode).toBe(
      204,
    );
    expect(await s.events()).toEqual(expect.arrayContaining(['google.linked', 'google.unlinked']));
  });

  it('[NFR-SEC-01] R-1: linking needs the current password, even for an admin without email', async () => {
    const s = await hub();
    const google = await issuer.sign({ sub: 'g-eve', email: 'eve@example.com' });
    const link = (payload: object) =>
      s.call('POST', '/auth/google/link', { token: s.admin, payload });
    const missing = await link({ idToken: google });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'currentPassword' },
    });
    expect((await link({ idToken: google, currentPassword: pw() })).statusCode).toBe(403);
    // the web redirect flow is refused before it starts
    const web = await s.call('POST', '/auth/google/link', {
      token: s.admin,
      payload: { currentPassword: pw() },
      headers: { host: 'localhost:3000' },
    });
    expect(web.statusCode).toBe(403);
    expect(web.cookies.find((c) => c.name === 'nexus_oauth')).toBeUndefined();
    const me = MeResponse.parse((await s.call('GET', '/auth/me', { token: s.admin })).json());
    expect(me.google).toEqual({ configured: true, linked: false, hasPassword: true });
    const ok = await link({ idToken: google, currentPassword: s.adminPassword });
    expect(ok.statusCode, ok.body).toBe(200);
    const after = MeResponse.parse((await s.call('GET', '/auth/me', { token: s.admin })).json());
    expect(after.google).toMatchObject({ linked: true, email: 'eve@example.com' });
  });

  it('[NFR-SEC-01] R-2: changing the email unlinks Google; the old address cannot sign in', async () => {
    const s = await hub();
    const sam = await s.member('sam');
    const idToken = () => issuer.sign({ sub: 'g-sam', email: 'sam@example.com' });
    const linked = await s.call('POST', '/auth/google/link', {
      token: sam.token,
      payload: { idToken: await idToken(), currentPassword: sam.password },
    });
    expect(linked.statusCode, linked.body).toBe(200);
    expect((await signIn(s, await idToken())).statusCode).toBe(200);
    // the same email again changes nothing
    await s.call('PATCH', `/users/${sam.id}`, {
      token: s.admin,
      payload: { email: 'SAM@example.com' },
    });
    expect((await signIn(s, await idToken())).statusCode).toBe(200);
    const moved = await s.call('PATCH', `/users/${sam.id}`, {
      token: s.admin,
      payload: { email: 'sam.new@example.com' },
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((await signIn(s, await idToken())).statusCode).toBe(403);
    const me = MeResponse.parse((await s.call('GET', '/auth/me', { token: sam.token })).json());
    expect(me.google).toMatchObject({ linked: false });
    expect(await s.events()).toEqual(
      expect.arrayContaining(['account.email_changed', 'google.unlinked']),
    );
    // the password still works
    expect((await s.login('sam', sam.password)).statusCode).toBe(200);
  });

  it('[ADR-0014] not configured: 409, and the web flow says so', async () => {
    const s = await hub({ env: { NEXUS_GOOGLE_CLIENT_ID: '' } });
    expect((await signIn(s, 'x')).statusCode).toBe(409);
    const start = await s.call('GET', '/auth/google/start');
    expect(start.headers.location).toBe('/login?google_error=not_configured');
    expect((await s.call('GET', '/auth/setup')).json().google).toBeUndefined();
  });
});

describe('Google sign-in: web redirect flow', () => {
  const HOST = { host: 'localhost:3000' };
  type Hub = Awaited<ReturnType<typeof hub>>;

  const cookieOf = (res: { cookies: { name: string; value: string }[] }, name: string) =>
    res.cookies.find((c) => c.name === name)?.value;

  const start = async (s: Hub, query = '') => {
    const res = await s.call('GET', `/auth/google/start${query}`, { headers: HOST });
    expect(res.statusCode, res.body).toBe(302);
    return { res, url: res.headers.location as string, cookie: cookieOf(res, 'nexus_oauth')! };
  };
  const callback = (s: Hub, q: Record<string, string>, cookie: string) =>
    s.call('GET', `/auth/google/callback?${new URLSearchParams(q).toString()}&scope=openid`, {
      headers: { ...HOST, cookie: `nexus_oauth=${cookie}` },
    });

  it('[NFR-SEC-01] PKCE and state: a linked account gets a web session', async () => {
    const s = await hub();
    const sam = await s.member('sam');
    await s.call('POST', '/auth/google/link', {
      token: sam.token,
      payload: {
        idToken: await issuer.sign({ sub: 'web-sam', email: 'sam@example.com' }),
        currentPassword: sam.password,
      },
    });
    const flow = await start(s);
    const q = new URL(flow.url).searchParams;
    expect(flow.url.startsWith(`${issuer.url}/authorize?`)).toBe(true);
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('redirect_uri')).toBe('http://localhost:3000/api/v1/auth/google/callback');
    expect(flow.url).not.toContain(CLIENT_SECRET);
    expect(String(flow.res.headers['set-cookie'])).toMatch(/Max-Age=600.*HttpOnly.*SameSite=Lax/i);
    const back = await issuer.authorize(flow.url, { sub: 'web-sam', email: 'sam@example.com' });
    const res = await callback(s, back, flow.cookie);
    expect(res.headers.location).toBe('/');
    const session = cookieOf(res, SESSION_COOKIE)!;
    const me = await s.call('GET', '/auth/me', {
      headers: { cookie: `${SESSION_COOKIE}=${session}` },
    });
    expect(MeResponse.parse(me.json()).user.username).toBe('sam');
  });

  it('[NFR-SEC-01] a wrong state, a forged cookie, no cookie or a refusal never signs in', async () => {
    const s = await hub();
    const flow = await start(s);
    const back = await issuer.authorize(flow.url, { email: 'x@example.com' });
    const location = async (q: Record<string, string>, cookie: string) => {
      const res = await callback(s, q, cookie);
      expect(cookieOf(res, SESSION_COOKIE)).toBeUndefined();
      return res.headers.location;
    };
    const stateError = '/login?google_error=state';
    expect(await location({ ...back, state: 'other' }, flow.cookie)).toBe(stateError);
    expect(await location(back, `${flow.cookie}x`)).toBe(stateError);
    expect(await location(back, 'e30.e30')).toBe(stateError);
    expect(await location(back, '')).toBe(stateError);
    expect(await location({ state: back.state, error: 'access_denied' }, flow.cookie)).toBe(
      '/login?google_error=cancelled',
    );
    expect(await location({ ...back, code: 'wrong' }, flow.cookie)).toBe(
      '/login?google_error=failed',
    );
    // ADR-0019: an unknown account is offered sign-up here (still no session)
    expect(await location(back, flow.cookie)).toBe('/signup/google');
    // an ID token for another flow (wrong nonce)
    const replay = await issuer.authorize(flow.url, { nonce: 'stale', email: 'x@example.com' });
    expect(await location(replay, flow.cookie)).toBe('/login?google_error=failed');
  });

  it('[ADR-0014] join on the hub computer through the redirect flow', async () => {
    const s = await hub();
    await s.invite('sam', 'sam@example.com');
    const token = await s.mailedToken('join');
    const stale = await s.call('GET', `/auth/google/start?join=${'z'.repeat(43)}`, {
      headers: HOST,
    });
    expect(stale.headers.location).toBe('/login?google_error=join_invalid');
    const flow = await start(s, `?join=${token}`);
    const mismatch = await issuer.authorize(flow.url, { sub: 'j', email: 'eve@example.com' });
    expect((await callback(s, mismatch, flow.cookie)).headers.location).toBe(
      '/login?google_error=email_mismatch',
    );
    const back = await issuer.authorize(flow.url, { sub: 'j', email: 'sam@example.com' });
    expect((await callback(s, back, flow.cookie)).headers.location).toBe('/');
    expect((await s.users()).items[1]).toMatchObject({ status: 'active' });
  });

  it('[ADR-0014] link through the redirect flow needs the session that started it', async () => {
    const s = await hub();
    const sam = await s.member('sam');
    const begin = async () => {
      const res = await s.call('POST', '/auth/google/link', {
        token: sam.token,
        payload: { currentPassword: sam.password },
        headers: HOST,
      });
      expect(res.statusCode, res.body).toBe(200);
      const url = LinkGoogleResponse.parse(res.json()).authorizationUrl!;
      return { url, cookie: cookieOf(res, 'nexus_oauth')! };
    };
    const flow = await begin();
    const back = await issuer.authorize(flow.url, { sub: 'l', email: 'sam@example.com' });
    expect((await callback(s, back, flow.cookie)).headers.location).toBe('/?google=linked');
    const late = await begin();
    await s.call('POST', '/auth/logout', { token: sam.token });
    const after = await issuer.authorize(late.url, { sub: 'l', email: 'sam@example.com' });
    expect((await callback(s, after, late.cookie)).headers.location).toBe(
      '/?google_error=signed_out',
    );
  });

  it('[ADR-0014] the flow is for localhost: 127.0.0.1 is moved there, other hosts refused', async () => {
    const s = await hub();
    const loop = await s.call('GET', '/auth/google/start', {
      headers: { host: '127.0.0.1:3000' },
    });
    expect(loop.headers.location).toBe('http://localhost:3000/api/v1/auth/google/start');
    const lan = await s.call('GET', '/auth/google/start', {
      headers: { host: '192.168.1.20:3000' },
    });
    expect(lan.headers.location).toBe('/login?google_error=localhost_only');
    const link = await s.call('POST', '/auth/google/link', {
      token: s.admin,
      payload: { currentPassword: s.adminPassword },
      headers: { host: '192.168.1.20:3000' },
    });
    expect(link.statusCode).toBe(409);
  });
});
