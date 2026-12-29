/**
 * WAVE8_PLAN §4.3, §5.1 to §5.3, §5.5 on the composed hub (temp SQLite, `file` mail, FakeClock):
 * verified email, forgotten password, the per-account sign-in delay and deleting your account.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, SetupStatus } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { HOME_NETWORK_ID } from '../../../src/core/repositories.js';
import type { AuthModule } from '../../../src/modules/auth/index.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig, type NexusConfig } from '../../../src/server/config.js';
import { CLIENT_ID, startIssuer, type Issuer } from '../../helpers/oidc-issuer.js';

const HOUR = 60 * 60_000;
const pw = () => `Kf7-${randomBytes(9).toString('base64url')}`;
let ip = 0;
const freshIp = () => `10.30.${(++ip >> 8) & 255}.${ip & 255}`;

let issuer: Issuer;
beforeAll(async () => {
  issuer = await startIssuer();
});
afterAll(() => issuer.close());

const open: NexusApp[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.app.close();
});

interface Mail {
  to: string;
  subject: string;
  text: string;
  token?: string;
  kind?: string;
}

async function hub(opts: { env?: NodeJS.ProcessEnv; config?: Partial<NexusConfig> } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-recovery-'));
  const clock = new FakeClock('2026-12-29T10:00:00.000Z');
  const config = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'none'),
    ...opts.config,
  };
  const h = await createNexusApp(config, {
    clock,
    env: {
      NEXUS_MAIL_TRANSPORT: 'file',
      NEXUS_PUBLIC_URL: 'http://hub.local:3000',
      NEXUS_ENV: 'test',
      NEXUS_OIDC_TEST_ISSUER: issuer.url,
      NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
      ...opts.env,
    },
  });
  open.push(h);
  const call = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    token?: string,
    payload?: object,
    address = freshIp(),
  ) => {
    const res = await h.app.inject({
      method,
      url: `${API_PREFIX}${url}`,
      remoteAddress: address,
      ...(payload ? { payload } : {}),
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    return {
      status: res.statusCode,
      text: res.body,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      body: (res.body ? JSON.parse(res.body) : undefined) as any,
    };
  };
  const mailer = (h.modules.auth as AuthModule).services.mailer;
  const seen = new Set<string>();
  /** Mails written since the last call, after any work deferred past a reply. */
  const mails = async (): Promise<Mail[]> => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    await mailer.idle();
    const dir = path.join(dataDir, 'outbox');
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => !seen.has(n)) : [];
    return names.map((n) => {
      seen.add(n);
      const raw = fs
        .readFileSync(path.join(dir, n), 'utf8')
        .replace(/=\r?\n/g, '')
        .replace(/=3D/g, '=');
      const link = /\/(verify|reset|join)\/([A-Za-z0-9_-]{43})/.exec(raw);
      return {
        to: /^To: (.+)$/m.exec(raw)![1]!.trim(),
        subject: /^Subject: (.+)$/m.exec(raw)![1]!.trim(),
        text: raw,
        ...(link ? { kind: link[1]!, token: link[2]! } : {}),
      };
    });
  };
  const password = pw();
  // From this Mac, so no setup code is needed.
  const setup = await call(
    'POST',
    '/auth/setup',
    undefined,
    { username: 'boss', password, clientType: 'android' },
    '127.0.0.1',
  );
  const owner = setup.body.token as string;

  const signIn = (username: string, password: string) =>
    call('POST', '/auth/login', undefined, { username, password, clientType: 'android' });
  const signUp = async (username: string, email?: string) => {
    const password = pw();
    const res = await call('POST', '/auth/signup', undefined, {
      username,
      password,
      clientType: 'android',
      ...(email ? { email } : {}),
    });
    expect(res.status, res.text).toBe(200);
    return { token: res.body.token as string, id: res.body.user.id as string, password, res };
  };
  /** A signed-up account whose address is verified. */
  const verified = async (username: string, email: string) => {
    const account = await signUp(username, email);
    // By address: an earlier sign-up may have left mail unread.
    const mail = (await mails()).find((m) => m.to === email);
    const res = await call('POST', '/auth/email/verify', undefined, { token: mail!.token });
    expect(res.status).toBe(204);
    return account;
  };
  const me = async (token: string) => (await call('GET', '/auth/me', token)).body.user;
  const events = async () =>
    (await call('GET', '/account-events?limit=200', owner)).body.items as {
      type: string;
      username: string;
    }[];
  return {
    h,
    clock,
    repos: h.deps.repos,
    call,
    mails,
    owner: { token: owner, password },
    signIn,
    signUp,
    verified,
    me,
    events,
  };
}

describe('password rule at every door (§5.1)', () => {
  it('[NFR-SEC-02] sign-up, change, admin create and reset, reset link refuse with the field', async () => {
    const t = await hub();
    const bad = async (
      method: 'POST',
      url: string,
      token: string | undefined,
      body: object,
      field: string,
    ) => {
      const res = await t.call(method, url, token, body);
      expect(res.status, `${url} ${res.text}`).toBe(400);
      expect(res.body.error.details).toMatchObject({ field });
    };
    const signup = { username: 'meera', clientType: 'android' };
    await bad(
      'POST',
      '/auth/signup',
      undefined,
      { ...signup, password: 'aaaaaaaaaaaa' },
      'password',
    );
    await bad(
      'POST',
      '/auth/signup',
      undefined,
      { ...signup, password: `meera-${pw()}` },
      'password',
    );
    await bad(
      'POST',
      '/auth/signup',
      undefined,
      { ...signup, email: 'wanderer@example.com', password: `Wanderer-${pw()}` },
      'password',
    );
    const user = await t.verified('devika', 'devika@example.com');
    await bad(
      'POST',
      '/auth/password',
      user.token,
      { currentPassword: user.password, newPassword: `devika-${pw()}` },
      'newPassword',
    );
    await bad(
      'POST',
      '/users',
      t.owner.token,
      { username: 'kiran', role: 'member', password: `kiran-${pw()}` },
      'password',
    );
    await bad(
      'POST',
      `/users/${user.id}/password`,
      t.owner.token,
      { newPassword: `devika-${pw()}` },
      'newPassword',
    );
    await t.call('POST', '/auth/forgot', undefined, { identifier: 'devika' });
    const [mail] = await t.mails();
    await bad(
      'POST',
      '/auth/reset',
      undefined,
      { token: mail!.token, password: `devika-${pw()}` },
      'password',
    );
  });
});

describe('verified email (§5.2)', () => {
  it('[FR-AUTH-01] sign-up stores it as pending, and the link moves it to email', async () => {
    const t = await hub();
    const a = await t.signUp('asha', 'Asha@Example.com');
    expect(a.res.body.user).toMatchObject({ pendingEmail: 'asha@example.com' });
    expect(a.res.body.user.email).toBeUndefined();
    expect(t.repos.users.findByEmail('asha@example.com')).toBeUndefined();
    const [mail] = await t.mails();
    expect(mail).toMatchObject({ to: 'asha@example.com', kind: 'verify' });
    const verify = () => t.call('POST', '/auth/email/verify', undefined, { token: mail!.token });
    expect((await verify()).status).toBe(204);
    expect(await t.me(a.token)).toMatchObject({ email: 'asha@example.com' });
    expect((await t.me(a.token)).pendingEmail).toBeUndefined();
    expect((await verify()).status).toBe(410);
    expect((await t.events())[0]).toMatchObject({ type: 'account.email_verified' });
  });

  it('[NFR-SEC-01] a taken address gets the same answer, and its owner is told', async () => {
    const t = await hub();
    await t.verified('first', 'taken@example.com');
    const free = await t.signUp('second', 'free@example.com');
    await t.mails();
    const taken = await t.signUp('third', 'taken@example.com');
    const shape = (u: Record<string, unknown>) => Object.keys(u).sort();
    expect(shape(taken.res.body.user)).toEqual(shape(free.res.body.user));
    expect(await t.me(taken.token)).toMatchObject({ pendingEmail: 'taken@example.com' });
    const sent = await t.mails();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'taken@example.com' });
    expect(sent[0]!.subject).toMatch(/already have/i);
    expect(sent[0]!.token).toBeUndefined();
    expect((await t.call('POST', '/auth/email/resend', taken.token)).status).toBe(202);
    expect((await t.mails())[0]!.token).toBeUndefined();
  });

  it('[NFR-SEC-01] 409 when someone else verified the address first', async () => {
    const t = await hub();
    await t.signUp('one', 'race@example.com');
    const [first] = await t.mails();
    await t.signUp('two', 'race@example.com');
    const [second] = await t.mails();
    const verify = (token?: string) => t.call('POST', '/auth/email/verify', undefined, { token });
    expect((await verify(second!.token)).status).toBe(204);
    const late = await verify(first!.token);
    expect(late.status).toBe(409);
    expect(late.body.error.message).toMatch(/another account/i);
  });

  it('[NFR-SEC-01] setting an address needs the current password; newer links replace older', async () => {
    const t = await hub();
    const a = await t.signUp('nila');
    const set = (body: object) => t.call('POST', '/auth/email', a.token, body);
    expect((await set({ email: 'nila@example.com' })).status).toBe(400);
    expect((await set({ email: 'nila@example.com', currentPassword: 'not-it' })).status).toBe(403);
    expect(await t.mails()).toEqual([]);
    expect((await set({ email: 'nila@example.com', currentPassword: a.password })).status).toBe(
      202,
    );
    const [one] = await t.mails();
    expect((await t.call('POST', '/auth/email/resend', a.token)).status).toBe(202);
    const [two] = await t.mails();
    const verify = (token?: string) => t.call('POST', '/auth/email/verify', undefined, { token });
    expect((await verify(one!.token)).status).toBe(410);
    expect((await set({ email: 'other@example.com', currentPassword: a.password })).status).toBe(
      202,
    );
    expect((await verify(two!.token)).status).toBe(410);
    const [three] = await t.mails();
    t.clock.advance(48 * HOUR + 1);
    expect((await verify(three!.token)).status).toBe(410);
  });

  it('[NFR-SEC-01] setting an address is limited per account', async () => {
    const t = await hub();
    const a = await t.signUp('spammy', 'spam@example.com');
    let last = 202;
    for (let i = 0; i < 6 && last === 202; i++)
      last = (await t.call('POST', '/auth/email/resend', a.token)).status;
    expect(last).toBe(429);
  });

  it('[ADR-0019] emailRequired refuses a sign-up without one', async () => {
    const t = await hub({ config: { emailRequired: true } });
    const res = await t.call('POST', '/auth/signup', undefined, {
      username: 'noemail',
      password: pw(),
      clientType: 'android',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toMatchObject({ field: 'email' });
    expect(SetupStatus.parse((await t.call('GET', '/auth/setup')).body)).toMatchObject({
      recovery: true,
      emailRequired: true,
    });
  });

  it('[ADR-0019] without mail, the hub says so', async () => {
    const t = await hub({ env: { NEXUS_MAIL_TRANSPORT: 'none' } });
    const status = SetupStatus.parse((await t.call('GET', '/auth/setup')).body);
    expect(status.recovery ?? false).toBe(false);
    expect(status.emailRequired ?? false).toBe(false);
    const forgot = await t.call('POST', '/auth/forgot', undefined, { identifier: 'boss' });
    expect(forgot.status).toBe(409);
    expect(forgot.body.error.message).toMatch(/cannot send email/i);
    const set = await t.call('POST', '/auth/email', t.owner.token, {
      email: 'b@example.com',
      currentPassword: t.owner.password,
    });
    expect(set.status).toBe(409);
  });
});

describe('takeover and mail abuse', () => {
  const link = (
    t: Awaited<ReturnType<typeof hub>>,
    token: string,
    email: string,
    password?: string,
  ) =>
    t.call('POST', '/auth/email', token, {
      email,
      ...(password ? { currentPassword: password } : {}),
    });

  it('[NFR-SEC-01] an account without a password cannot set or change its email', async () => {
    const t = await hub();
    const a = await t.verified('devi', 'devi@example.com');
    t.repos.users.setPasswordHash(a.id, '');
    const refused = await link(t, a.token, 'thief@example.com');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(
      'Your account has no password yet. Use “Forgot password?” to set one, then change your email',
    );
    const bare = await t.signUp('bare');
    t.repos.users.setPasswordHash(bare.id, '');
    expect((await link(t, bare.token, 'thief@example.com')).status).toBe(409);
    expect(await t.mails()).toEqual([]);
    expect((await t.me(a.token)).pendingEmail).toBeUndefined();
    expect((await t.me(bare.token)).pendingEmail).toBeUndefined();
    // The way back in goes to the verified address.
    await t.call('POST', '/auth/forgot', undefined, { identifier: 'devi' });
    expect((await t.mails())[0]).toMatchObject({ to: 'devi@example.com', kind: 'reset' });
  });

  it('[NFR-SEC-01] the old address is told when a verified one replaces it', async () => {
    const t = await hub();
    const a = await t.verified('ila', 'old@example.com');
    expect((await link(t, a.token, 'new@example.com', a.password)).status).toBe(202);
    const [verify] = await t.mails();
    await t.call('POST', '/auth/email/verify', undefined, { token: verify!.token });
    const told = await t.mails();
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ to: 'old@example.com' });
    expect(told[0]!.subject).toBe('The email of your AIROID account was changed');
    expect(told[0]!.text).not.toContain('new@example.com');
    expect(told[0]!.text).toMatch(/owner/);
    // An admin's change of an active account replaces a verified address too.
    await t.call('PATCH', `/users/${a.id}`, t.owner.token, { email: 'admin-set@example.com' });
    const again = await t.mails();
    expect(again.map((m) => m.to)).toEqual(['new@example.com']);
    expect(again[0]!.text).not.toContain('admin-set@example.com');
  });

  it('[NFR-SEC-01] 3 verify or already-registered mails per address an hour, silently', async () => {
    const t = await hub();
    await t.verified('holder', 'held@example.com');
    t.clock.advance(HOUR + 1); // the holder's own link counted for that address
    for (const [email, names] of [
      ['held@example.com', ['a1', 'a2', 'a3', 'a4', 'a5']],
      ['victim@example.com', ['b1', 'b2', 'b3', 'b4', 'b5']],
    ] as const) {
      let sent = 0;
      let last: Awaited<ReturnType<typeof t.signUp>> | undefined;
      for (const name of names) {
        last = await t.signUp(name, email);
        sent += (await t.mails()).length;
      }
      expect(sent, email).toBe(3);
      expect(last!.res.body.user).toMatchObject({ pendingEmail: email });
      expect((await t.call('POST', '/auth/email/resend', last!.token)).status).toBe(202);
      expect(await t.mails()).toEqual([]);
    }
    t.clock.advance(HOUR + 1);
    await t.signUp('later', 'victim@example.com');
    expect(await t.mails()).toHaveLength(1);
  });

  it('[NFR-SEC-01] a dropped resend leaves the last link working', async () => {
    const t = await hub();
    const a = await t.signUp('keep', 'keep@example.com');
    const tokens = (await t.mails()).map((m) => m.token);
    for (let i = 0; i < 3; i++) {
      await t.call('POST', '/auth/email/resend', a.token);
      tokens.push(...(await t.mails()).map((m) => m.token));
    }
    expect(tokens).toHaveLength(3);
    const res = await t.call('POST', '/auth/email/verify', undefined, { token: tokens[2] });
    expect(res.status).toBe(204);
  });

  it('[NFR-SEC-01] they use at most 60% of the daily cap, so resets still go out', async () => {
    const t = await hub({ env: { NEXUS_MAIL_DAILY_MAX: '10' } });
    await t.verified('real', 'real@example.com');
    let sent = 1;
    for (let i = 0; i < 9; i++) {
      await t.signUp(`flood${i}`, `flood${i}@example.com`);
      sent += (await t.mails()).length;
    }
    expect(sent).toBe(6);
    await t.call('POST', '/auth/forgot', undefined, { identifier: 'real' });
    expect((await t.mails())[0]).toMatchObject({ to: 'real@example.com', kind: 'reset' });
    expect((await t.events()).some((e) => e.type === 'mail.failed')).toBe(true);
  });
});

describe('forgotten password (§5.3)', () => {
  it('[NFR-SEC-01] the same answer for anything; a link only for a verified, active account', async () => {
    const t = await hub();
    await t.verified('lata', 'lata@example.com');
    await t.signUp('unverified', 'un@example.com');
    const gone = await t.verified('gone', 'gone@example.com');
    await t.call('POST', `/users/${gone.id}/disable`, t.owner.token);
    await t.call('POST', '/users', t.owner.token, {
      username: 'invitee',
      email: 'invitee@example.com',
      role: 'member',
    });
    await t.mails();
    const before = (await t.events()).length;
    for (const identifier of [
      'nobody',
      'no@example.com',
      'unverified',
      'un@example.com',
      'gone',
      'invitee',
    ]) {
      const res = await t.call('POST', '/auth/forgot', undefined, { identifier });
      expect([res.status, res.text], identifier).toEqual([202, '{}']);
    }
    expect(await t.mails()).toEqual([]);
    expect((await t.events()).length).toBe(before);
    for (const identifier of ['lata', 'LATA@example.com']) {
      const res = await t.call('POST', '/auth/forgot', undefined, { identifier });
      expect([res.status, res.text]).toEqual([202, '{}']);
      expect((await t.mails())[0]).toMatchObject({ to: 'lata@example.com', kind: 'reset' });
    }
    expect((await t.events())[0]).toMatchObject({ type: 'password.reset_requested' });
  });

  it('[NFR-SEC-01] the link lasts 1 hour, signs out everywhere and sends a notice', async () => {
    const t = await hub();
    const a = await t.verified('mani', 'mani@example.com');
    const ask = async () => {
      await t.call('POST', '/auth/forgot', undefined, { identifier: 'mani' });
      return (await t.mails())[0]!.token!;
    };
    const complete = (token: string, password: string) =>
      t.call('POST', '/auth/reset', undefined, { token, password });
    const old = await ask();
    t.clock.advance(HOUR + 1);
    expect((await complete(old, pw())).status).toBe(410);
    const token = await ask();
    const next = pw();
    expect((await complete(token, next)).status).toBe(204);
    expect((await t.call('GET', '/auth/me', a.token)).status).toBe(401);
    expect((await t.signIn('mani', next)).status).toBe(200);
    const [notice] = await t.mails();
    expect(notice).toMatchObject({ to: 'mani@example.com' });
    expect(notice!.subject).toMatch(/password was changed/i);
    expect(notice!.text).not.toContain(next);
  });

  it('[NFR-SEC-01] a change by the person or the admin also sends the notice', async () => {
    const t = await hub();
    const a = await t.verified('ojas', 'ojas@example.com');
    const next = pw();
    await t.call('POST', '/auth/password', a.token, {
      currentPassword: a.password,
      newPassword: next,
    });
    expect((await t.mails())[0]!.subject).toMatch(/password was changed/i);
    await t.call('POST', `/users/${a.id}/password`, t.owner.token, { newPassword: pw() });
    expect((await t.mails())[0]!.subject).toMatch(/password was changed/i);
  });

  it('[NFR-SEC-01] 3 links per account per hour, and a limit per address', async () => {
    const t = await hub();
    await t.verified('ruchi', 'ruchi@example.com');
    let sent = 0;
    for (let i = 0; i < 6; i++) {
      await t.call('POST', '/auth/forgot', undefined, { identifier: 'ruchi' });
      sent += (await t.mails()).length;
    }
    expect(sent).toBe(3);
    t.clock.advance(HOUR + 1);
    await t.call('POST', '/auth/forgot', undefined, { identifier: 'ruchi' });
    expect(await t.mails()).toHaveLength(1);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++)
      statuses.push(
        (await t.call('POST', '/auth/forgot', undefined, { identifier: 'x' }, '10.99.0.1')).status,
      );
    expect(statuses).toContain(429);
  });

  it('[NFR-SEC-01] the daily cap marks further mail failed', async () => {
    const t = await hub({ env: { NEXUS_MAIL_DAILY_MAX: '1' } });
    const invite = (username: string) =>
      t.call('POST', '/users', t.owner.token, {
        username,
        email: `${username}@example.com`,
        role: 'member',
      });
    await invite('aone');
    await invite('btwo');
    expect(await t.mails()).toHaveLength(1);
    const users = (await t.call('GET', '/users', t.owner.token)).body.items as {
      username: string;
      invitation?: { delivery: string };
    }[];
    expect(users.find((u) => u.username === 'btwo')!.invitation!.delivery).toBe('failed');
    expect((await t.events())[0]).toMatchObject({ type: 'mail.failed', username: 'btwo' });
  });
});

describe('sign-in delay per account (§4.3)', () => {
  it('[NFR-SEC-01] known and unknown names alike, whatever the address or capitals', async () => {
    const t = await hub();
    for (const [name, password] of [
      ['boss', t.owner.password],
      ['nobody', pw()],
    ] as const) {
      for (let i = 0; i < 10; i++)
        expect((await t.signIn(i % 2 ? name.toUpperCase() : name, 'wrong')).status).toBe(401);
      expect((await t.signIn(name, password)).status, name).toBe(429);
    }
    // Existing sessions are not affected.
    expect((await t.call('GET', '/auth/me', t.owner.token)).status).toBe(200);
    t.clock.advance(1000);
    expect((await t.signIn('boss', t.owner.password)).status).toBe(200);
    expect((await t.signIn('boss', 'wrong')).status).toBe(401);
  });

  it('[NFR-SEC-01] a password reset clears it', async () => {
    const t = await hub();
    await t.verified('sena', 'sena@example.com');
    for (let i = 0; i < 10; i++) await t.signIn('sena', 'wrong');
    await t.call('POST', '/auth/forgot', undefined, { identifier: 'sena' });
    const [mail] = await t.mails();
    const next = pw();
    await t.call('POST', '/auth/reset', undefined, {
      token: mail!.token,
      password: next,
    });
    expect((await t.signIn('sena', next)).status).toBe(200);
  });
});

describe('delete my account (§5.5)', () => {
  const del = (t: Awaited<ReturnType<typeof hub>>, token: string, body: object) =>
    t.call('DELETE', '/auth/me', token, body);

  it('[FR-AUTH-01] needs the current password; sessions, memberships and codes go', async () => {
    const t = await hub();
    const a = await t.verified('tara', 'tara@example.com');
    const code = (await t.call('POST', `/networks/${HOME_NETWORK_ID}/join-code`, t.owner.token, {}))
      .body.code as string;
    expect((await t.call('POST', '/networks/join', a.token, { code })).status).toBe(200);
    expect((await del(t, a.token, {})).status).toBe(400);
    expect((await del(t, a.token, { currentPassword: 'not-it' })).status).toBe(403);
    const other = (await t.signIn('tara', a.password)).body.token as string;
    expect((await del(t, a.token, { currentPassword: a.password })).status).toBe(204);
    expect((await t.call('GET', '/auth/me', other)).status).toBe(401);
    expect(t.repos.users.get(a.id)).toBeUndefined();
    expect(t.repos.networks.members(HOME_NETWORK_ID).map((m) => m.userId)).not.toContain(a.id);
    const late = await t.signUp('late');
    expect((await t.call('POST', '/networks/join', late.token, { code })).status).not.toBe(200);
    expect((await t.events()).some((e) => e.type === 'account.deleted')).toBe(true);
  });

  it('[NFR-SEC-01] refused for the last hub owner', async () => {
    const t = await hub();
    const res = await del(t, t.owner.token, { currentPassword: t.owner.password });
    expect(res.status).toBe(409);
    expect(res.body.error.details).toMatchObject({ reason: 'last_hub_owner' });
  });

  it('[NFR-SEC-01] another owner who cannot sign in does not let the last one leave', async () => {
    const t = await hub();
    const made = await t.call('POST', '/users', t.owner.token, {
      username: 'second',
      password: pw(),
      role: 'admin',
    });
    await t.call('POST', `/users/${made.body.id}/disable`, t.owner.token);
    await t.call('POST', '/users', t.owner.token, {
      username: 'third',
      email: 'third@example.com',
      role: 'admin',
    });
    const res = await del(t, t.owner.token, { currentPassword: t.owner.password });
    expect(res.status).toBe(409);
    expect(res.body.error.details).toMatchObject({ reason: 'last_hub_owner' });
  });

  it('[NFR-SEC-01] refused for the only member or the last admin of a network', async () => {
    const t = await hub();
    const a = await t.signUp('uma');
    const b = await t.signUp('veer');
    const hubCode = (await t.call('POST', '/hub/codes', t.owner.token)).body.code as string;
    const made = await t.call('POST', '/networks', a.token, { name: 'Cabin', hubCode });
    expect(made.status, made.text).toBe(201);
    const id = made.body.network.id as string;
    const alone = await del(t, a.token, { currentPassword: a.password });
    expect(alone.status).toBe(409);
    expect(alone.body.error.details).toMatchObject({ reason: 'only_member' });
    expect(alone.body.error.message).toMatch(/Cabin.*delete/i);
    await t.call('POST', '/networks/join', b.token, { code: made.body.joinCode.code });
    const last = await del(t, a.token, { currentPassword: a.password });
    expect(last.status).toBe(409);
    expect(last.body.error.details).toMatchObject({ reason: 'last_network_admin' });
    await t.call('PATCH', `/networks/${id}/members/${b.id}`, a.token, { role: 'admin' });
    expect((await del(t, a.token, { currentPassword: a.password })).status).toBe(204);
  });

  it('[NFR-SEC-01] an account without a password needs a fresh Google ID token', async () => {
    const t = await hub();
    const a = await t.signUp('gita');
    t.repos.users.setPasswordHash(a.id, '');
    const at = () => Math.floor(t.clock.now().getTime() / 1000);
    t.repos.googleIdentities.link({
      sub: 'sub-gita',
      userId: a.id,
      email: 'gita@example.com',
      linkedAt: t.clock.nowIso(),
    });
    const token = (sub: string, age = 0) =>
      issuer.sign({
        sub,
        email: 'gita@example.com',
        email_verified: true,
        iat: at() - age,
        exp: at() + 3600,
      });
    expect((await del(t, a.token, {})).status).toBe(400);
    expect((await del(t, a.token, { currentPassword: 'anything-at-all' })).status).toBe(400);
    expect((await del(t, a.token, { idToken: await token('sub-other') })).status).toBe(403);
    expect((await del(t, a.token, { idToken: await token('sub-gita', 600) })).status).toBe(403);
    expect((await del(t, a.token, { idToken: 'not.a.token' })).status).toBe(403);
    expect((await del(t, a.token, { idToken: await token('sub-gita') })).status).toBe(204);
  });
});
