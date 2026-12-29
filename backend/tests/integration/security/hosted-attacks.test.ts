/**
 * QA-004 (docs/security/WAVE8_THREAT_MODEL.md): attacks on the composed hosted hub that the card
 * tests did not cover. A test written with `it.fails` states what should hold and does not yet: it
 * turns red when the defect is fixed, and is then made an ordinary `it`.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { API_PREFIX } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { runCli } from '../../../src/cli/run.js';
import { databaseFile, MIGRATIONS_DIR, openDatabase } from '../../../src/database/connection.js';
import { hashPassword, type AuthModule } from '../../../src/modules/auth/index.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';
import { CLIENT_ID, CLIENT_SECRET, startIssuer, type Issuer } from '../../helpers/oidc-issuer.js';

const HOST = 'hub.example.test';
const ORIGIN = `https://${HOST}`;
const DAY = 24 * 60 * 60_000;
const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
let n = 0;
const freshIp = () => `198.51.${(++n >> 8) & 255}.${n & 255}`;

let issuer: Issuer;
beforeAll(async () => {
  issuer = await startIssuer();
});
afterAll(() => issuer.close());

const hubs: NexusApp[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of hubs.splice(0)) await h.app.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-qa004-'));
  dirs.push(dir);
  return dir;
};

interface Mail {
  to: string;
  kind?: string;
  token?: string;
}

async function start(dataDir = tempDir(), extra: NodeJS.ProcessEnv = {}) {
  const code = randomBytes(5).toString('hex');
  const config = {
    ...loadConfig({
      NEXUS_HOSTED: '1',
      NEXUS_PUBLIC_URL: ORIGIN,
      NEXUS_DATA_DIR: dataDir,
      NEXUS_SETUP_CODE: code,
    }),
    webDistDir: path.join(dataDir, 'none'),
  };
  const clock = new FakeClock(new Date().toISOString());
  const h = await createNexusApp(config, {
    clock,
    env: {
      NEXUS_ENV: 'test',
      NEXUS_MAIL_TRANSPORT: 'file',
      NEXUS_OIDC_TEST_ISSUER: issuer.url,
      NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
      NEXUS_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      ...extra,
    },
  });
  hubs.push(h);
  const call = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    body?: object,
    token?: string,
    ip = freshIp(),
  ) => {
    const res = await h.app.inject({
      method,
      url: `${API_PREFIX}${url}`,
      remoteAddress: '127.0.0.1',
      ...(body ? { payload: body } : {}),
      headers: {
        host: HOST,
        'x-real-ip': ip,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    return {
      status: res.statusCode,
      text: res.body,
      headers: res.headers,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      body: (res.body ? JSON.parse(res.body) : undefined) as any,
    };
  };
  const mailer = (h.modules.auth as AuthModule).services.mailer;
  const seen = new Set<string>();
  const mails = async (): Promise<Mail[]> => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    await mailer.idle();
    const dir = path.join(dataDir, 'outbox');
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !seen.has(f)) : [];
    return names.map((f) => {
      seen.add(f);
      const raw = fs
        .readFileSync(path.join(dir, f), 'utf8')
        .replace(/=\r?\n/g, '')
        .replace(/=3D/g, '=');
      const link = /\/(verify|reset)\/([A-Za-z0-9_-]{43})/.exec(raw);
      return {
        to: /^To: (.+)$/m.exec(raw)![1]!.trim(),
        ...(link ? { kind: link[1]!, token: link[2]! } : {}),
      };
    });
  };
  const tokenFor = async (to: string, kind: 'verify' | 'reset') => {
    const mail = (await mails()).find((m) => m.to === to && m.kind === kind);
    expect(mail, `${kind} mail to ${to}`).toBeDefined();
    return mail!.token!;
  };
  const setup = async () => {
    const password = pw();
    const res = await call('POST', '/auth/setup', {
      username: 'owner',
      password,
      clientType: 'android',
      setupCode: code,
    });
    expect(res.status, res.text).toBe(200);
    return { token: res.body.token as string, password };
  };
  const signUp = async (username: string, email: string) => {
    const password = pw();
    const res = await call('POST', '/auth/signup', {
      username,
      password,
      email,
      clientType: 'android',
    });
    expect(res.status, res.text).toBe(200);
    return { token: res.body.token as string, id: res.body.user.id as string, password };
  };
  const signIn = (username: string, password: string) =>
    call('POST', '/auth/login', { username, password, clientType: 'android' });
  /** A Google ID token carrying one of the hub's nonces, as the app would post it. */
  const idToken = async (sub: string, email: string) => {
    const { body } = await call('POST', '/auth/google/nonce', {});
    return issuer.sign({ sub, email, nonce: body.nonce }, clock.now().getTime());
  };
  /** A sign-up with Google, under the address of `name`. */
  const googleSignUp = async (name: string) => {
    const offer = await call('POST', '/auth/google/token', {
      idToken: await idToken(`sub-${name}`, `${name}@example.test`),
      offerSignup: true,
      clientType: 'android',
    });
    const res = await call('POST', '/auth/google/signup', {
      ticket: offer.body.signup.ticket,
      username: name,
      clientType: 'android',
    });
    expect(res.status, res.text).toBe(200);
    return { token: res.body.token as string, id: res.body.user.id as string };
  };
  const names = () => h.deps.repos.users.list().map((u) => u.username);
  return {
    ...h,
    ...{ call, clock, mails, tokenFor, setup, signUp, signIn, idToken, googleSignUp, names },
    dataDir,
  };
}

describe('QA-004: claiming a new hub', () => {
  it('[NFR-SEC-01] neither sign-up nor Google can make the first account', async () => {
    const s = await start();
    const signup = await s.call('POST', '/auth/signup', {
      username: 'mallory',
      password: pw(),
      email: 'mallory@example.test',
      clientType: 'android',
    });
    expect(signup.status, signup.text).toBe(409);
    const google = await s.call('POST', '/auth/google/token', {
      idToken: await s.idToken('sub-mallory', 'mallory@example.test'),
      offerSignup: true,
      clientType: 'android',
    });
    expect(google.status, google.text).toBe(409);
    expect((await s.call('GET', '/auth/setup')).body).toMatchObject({ needsSetup: true });
  });
});

describe('QA-004: one-time links under parallel use', () => {
  it('[NFR-SEC-01] one verify link and one reset link each work exactly once', async () => {
    const s = await start();
    await s.setup();
    await s.signUp('priya', 'priya@example.test');
    const verify = await s.tokenFor('priya@example.test', 'verify');
    const verified = await Promise.all(
      Array.from({ length: 12 }, () => s.call('POST', '/auth/email/verify', { token: verify })),
    );
    expect(verified.map((r) => r.status).sort()).toEqual([204, ...Array<number>(11).fill(410)]);

    await s.call('POST', '/auth/forgot', { identifier: 'priya' });
    const reset = await s.tokenFor('priya@example.test', 'reset');
    const done = await Promise.all(
      Array.from({ length: 12 }, () =>
        s.call('POST', '/auth/reset', { token: reset, password: pw() }),
      ),
    );
    expect(done.map((r) => r.status).sort()).toEqual([204, ...Array<number>(11).fill(410)]);
  });

  it('[NFR-SEC-01] a Google account that verified an address beats a pending claim on it', async () => {
    const s = await start();
    await s.setup();
    const squatter = await s.signUp('squatter', 'sam@example.test');
    const link = await s.tokenFor('sam@example.test', 'verify');
    const offer = await s.call('POST', '/auth/google/token', {
      idToken: await s.idToken('sub-sam', 'sam@example.test'),
      offerSignup: true,
      clientType: 'android',
    });
    const sam = await s.call('POST', '/auth/google/signup', {
      ticket: offer.body.signup.ticket,
      username: 'sam',
      clientType: 'android',
    });
    expect(sam.status, sam.text).toBe(200);
    expect((await s.call('POST', '/auth/email/verify', { token: link })).status).toBe(409);
    const me = await s.call('GET', '/auth/me', undefined, squatter.token);
    expect(me.body.user.email).toBeUndefined();
  });
});

/** A signed-in attacker moves the pending address to their own; the victim then resets. */
async function takeoverThenReset() {
  const s = await start();
  await s.setup();
  const victim = await s.signUp('priya', 'priya@example.test');
  await s.call('POST', '/auth/email/verify', {
    token: await s.tokenFor('priya@example.test', 'verify'),
  });
  // Someone who learned the password asks to move the address to their own, and waits.
  const set = await s.call(
    'POST',
    '/auth/email',
    { email: 'thief@example.test', currentPassword: victim.password },
    victim.token,
  );
  expect(set.status, set.text).toBe(202);
  const waiting = await s.tokenFor('thief@example.test', 'verify');
  // The victim takes the account back.
  await s.call('POST', '/auth/forgot', { identifier: 'priya@example.test' });
  const reset = await s.tokenFor('priya@example.test', 'reset');
  const done = await s.call('POST', '/auth/reset', {
    token: reset,
    password: pw(),
  });
  expect(done.status, done.text).toBe(204);
  return { s, waiting };
}

describe('QA-004: recovering a taken-over account', () => {
  it('[NFR-SEC-01] the reset signs the attacker out', async () => {
    const { s } = await takeoverThenReset();
    expect((await s.mails()).filter((m) => m.to === 'thief@example.test')).toEqual([]);
  });

  it('[NFR-SEC-01] F-1: a password reset also ends a waiting email change', async () => {
    const { s, waiting } = await takeoverThenReset();
    expect((await s.call('POST', '/auth/email/verify', { token: waiting })).status).toBe(410);
  });

  it('[NFR-SEC-01] F-3: whoever pre-registered an address is out after its reset', async () => {
    const s = await start();
    await s.setup();
    const planted = await s.signUp('priya.k', 'priya@example.test');
    const linked = await s.call(
      'POST',
      '/auth/google/link',
      {
        idToken: await s.idToken('sub-thief', 'thief@example.test'),
        currentPassword: planted.password,
      },
      planted.token,
    );
    expect(linked.status, linked.text).toBe(200);
    // The owner of the address presses the button in the mail, then resets to get in.
    await s.call('POST', '/auth/email/verify', {
      token: await s.tokenFor('priya@example.test', 'verify'),
    });
    await s.call('POST', '/auth/forgot', { identifier: 'priya@example.test' });
    await s.call('POST', '/auth/reset', {
      token: await s.tokenFor('priya@example.test', 'reset'),
      password: pw(),
    });
    const thief = await s.call('POST', '/auth/google/token', {
      idToken: await s.idToken('sub-thief', 'thief@example.test'),
      clientType: 'android',
    });
    expect(thief.status).toBe(403);
  });
});

describe('QA-004: unused accounts', () => {
  async function afterAWeek(how: 'password' | 'google') {
    const s = await start();
    await s.setup();
    if (how === 'password') await s.signUp('idle', 'idle@example.test');
    else {
      const offer = await s.call('POST', '/auth/google/token', {
        idToken: await s.idToken('sub-idle', 'idle@example.test'),
        offerSignup: true,
        clientType: 'android',
      });
      const made = await s.call('POST', '/auth/google/signup', {
        ticket: offer.body.signup.ticket,
        username: 'idle',
        clientType: 'android',
      });
      expect(made.status, made.text).toBe(200);
    }
    s.clock.advance(8 * DAY);
    return s.deps.repos.users.list().map((u) => u.username);
  }

  it('[NFR-SEC-01] a password sign-up that was never used is removed', async () => {
    expect(await afterAWeek('password')).toEqual(['owner']);
  });

  it('[ADR-0019] F-4: a Google sign-up that was never used is removed', async () => {
    expect(await afterAWeek('google')).toEqual(['owner']);
  });
});

describe('QA-004: the day’s mail', () => {
  /**
   * One visitor at one address: ten accounts, each mailing five addresses it typed itself an hour
   * (all one real inbox, by plus-addressing), and the ten "forgot password" an address may ask.
   */
  async function abuseThenVictimResets(hours: number, address: (n: number) => string) {
    const s = await start();
    await s.setup();
    await s.signUp('priya', 'priya@example.test');
    await s.call('POST', '/auth/email/verify', {
      token: await s.tokenFor('priya@example.test', 'verify'),
    });
    const ip = '192.0.2.66';
    let sent = 1;
    let box = 0;
    const own: string[] = [];
    const next = () => address(++box);
    const accounts: { password: string; token: string }[] = [];
    for (let hour = 0; hour < hours; hour++) {
      // Ten accounts in the first hour, then five new addresses for each, every hour.
      for (let a = 0; hour === 0 && a < 10; a++) {
        const password = pw();
        const made = await s.call(
          'POST',
          '/auth/signup',
          { username: `eve${a}`, password, email: next(), clientType: 'android' },
          undefined,
          ip,
        );
        expect(made.status, made.text).toBe(200);
        accounts.push({ password, token: made.body.token as string });
        const mine = await s.mails();
        sent += mine.length;
        // Not every sign-up is mailed once plus addresses count as one inbox.
        if (own.length < 4 && mine.length) {
          await s.call('POST', '/auth/email/verify', { token: mine[0]!.token }, undefined, ip);
          own.push(`eve${a}`);
        }
      }
      for (const account of accounts) {
        for (let k = 0; k < (hour === 0 ? 4 : 5); k++) {
          await s.call(
            'POST',
            '/auth/email',
            { email: next(), currentPassword: account.password },
            account.token,
            ip,
          );
          s.clock.advance(7_000);
        }
        sent += (await s.mails()).length;
      }
      // Reset links to the visitor's own accounts: three an hour each, ten an hour per address.
      for (let k = 0; k < 10; k++)
        await s.call(
          'POST',
          '/auth/forgot',
          { identifier: own[k % own.length]! },
          undefined,
          `192.0.2.${hour}`,
        );
      sent += (await s.mails()).length;
      s.clock.advance(60 * 60_000);
    }
    await s.call('POST', '/auth/forgot', { identifier: 'priya' });
    const reset = (await s.mails()).filter((m) => m.to === 'priya@example.test');
    return { sent, reset: reset.length };
  }

  it('[NFR-SEC-01] verification mail stops at its share, so a reset still goes out', async () => {
    const r = await abuseThenVictimResets(2, (k) => `eve${k}@example.test`);
    expect(r.sent).toBeLessThan(100);
    expect(r.reset).toBe(1);
  });

  it('[NFR-SEC-01] F-5: a visitor cannot use up the mail another person needs', async () => {
    const r = await abuseThenVictimResets(3, (k) => `eve+${k}@example.test`);
    expect(r.reset).toBe(1);
  });
});

describe('QA-004: slow requests', () => {
  it('[NFR-REL-02] F-6: a request that never finishes is given up on', async () => {
    const s = await start();
    expect(s.app.server.requestTimeout).toBeGreaterThan(0);
  });
});

describe('QA-004: personal answers', () => {
  it('[NFR-SEC-02] carry no-store, also when they refuse', async () => {
    const s = await start();
    const owner = await s.setup();
    for (const url of ['/auth/me', '/auth/sessions', '/users', '/server/info', '/networks'])
      for (const token of [owner.token, 'not-a-session']) {
        const res = await s.app.inject({
          method: 'GET',
          url: `${API_PREFIX}${url}`,
          headers: { host: HOST, authorization: `Bearer ${token}` },
        });
        expect(res.headers['cache-control'], url).toBe('no-store');
      }
  });
});

describe('QA-004: a Wave 7 database opened by the hosted hub', () => {
  const TS = '2026-12-01T10:00:00.000Z';
  const id = (prefix: string, k: number) => `${prefix}_${String(k).padStart(26, '0')}`;

  /** The schema as 2.3.0 left it: every migration before 0009. */
  function wave7Database(file: string) {
    const folder = tempDir();
    fs.cpSync(MIGRATIONS_DIR, folder, { recursive: true });
    const journalFile = path.join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8')) as {
      entries: { tag: string }[];
    };
    const cut = journal.entries.findIndex((e) => e.tag === '0009_online');
    expect(cut).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, cut);
    fs.writeFileSync(journalFile, JSON.stringify(journal));
    const sqlite = new Database(file);
    sqlite.pragma('foreign_keys = ON');
    migrate(drizzle(sqlite), { migrationsFolder: folder });
    return sqlite;
  }

  it('[NFR-REL-03] people still sign in, and stored addresses count as verified', async () => {
    const dataDir = tempDir();
    const sqlite = wave7Database(path.join(dataDir, 'nexus.db'));
    const people = [
      { username: 'boss', role: 'admin', email: null, password: pw() },
      { username: 'meera', role: 'member', email: 'meera@example.test', password: pw() },
      { username: 'ravi', role: 'member', email: null, password: pw() },
    ];
    let k = 0;
    for (const p of people)
      sqlite
        .prepare(
          "insert into users (id, username, password_hash, role, status, email, created_at) values (?,?,?,?,'active',?,?)",
        )
        .run(id('usr', ++k), p.username, await hashPassword(p.password), p.role, p.email, TS);
    sqlite.close();

    const s = await start(dataDir);
    const [boss, meera, ravi] = people;
    const tokens: string[] = [];
    for (const p of [boss!, meera!, ravi!]) {
      const res = await s.signIn(p.username, p.password);
      expect(res.status, res.text).toBe(200);
      tokens.push(res.body.token as string);
    }
    expect((await s.call('GET', '/auth/setup')).body.needsSetup).toBe(false);
    const me = await s.call('GET', '/auth/me', undefined, tokens[1]);
    expect(me.body.user).toMatchObject({ email: 'meera@example.test' });
    expect(me.body.user.pendingEmail).toBeUndefined();

    // A stored address is proof enough to ask with a code, and to reset; none is not.
    const join = (token: string) =>
      s.call('POST', '/networks/join', { code: 'ABCDE-FGHJK' }, token);
    expect((await join(tokens[1]!)).status).toBe(403); // the code is wrong, the account is fine
    expect((await join(tokens[2]!)).body.error.details.reason).toBe('email_unverified');
    await s.call('POST', '/auth/forgot', { identifier: 'meera@example.test' });
    await s.tokenFor('meera@example.test', 'reset');
    expect(fs.existsSync(path.join(dataDir, 'nexus.db.before-0009'))).toBe(true);
  });
});

/** A verified account whose thief has asked to move the address, and is waiting. */
async function waitingChange() {
  const s = await start();
  const owner = await s.setup();
  const victim = await s.signUp('priya', 'priya@example.test');
  await s.call('POST', '/auth/email/verify', {
    token: await s.tokenFor('priya@example.test', 'verify'),
  });
  await s.call(
    'POST',
    '/auth/email',
    { email: 'thief@example.test', currentPassword: victim.password },
    victim.token,
  );
  const link = await s.tokenFor('thief@example.test', 'verify');
  const ended = async () => {
    expect(s.deps.repos.users.get(victim.id)!.pendingEmail).toBeUndefined();
    expect((await s.call('POST', '/auth/email/verify', { token: link })).status).toBe(410);
  };
  return { s, owner, victim, ended };
}

describe('SEC-W8: every change of password ends links and the waiting address (F-1)', () => {
  it('[NFR-SEC-01] the person’s own change', async () => {
    const { s, victim, ended } = await waitingChange();
    const res = await s.call(
      'POST',
      '/auth/password',
      { currentPassword: victim.password, newPassword: pw() },
      victim.token,
    );
    expect(res.status, res.text).toBe(204);
    await ended();
  });

  it('[NFR-SEC-01] the admin’s reset', async () => {
    const { s, owner, victim, ended } = await waitingChange();
    const res = await s.call(
      'POST',
      `/users/${victim.id}/password`,
      { newPassword: pw() },
      owner.token,
    );
    expect(res.status, res.text).toBe(204);
    await ended();
  });

  it('[NFR-SEC-01] the command line’s reset', async () => {
    const { s, ended } = await waitingChange();
    let out = '';
    const sink = { write: (t: string) => (out += t) };
    const code = await runCli(['user:reset-password', '--username', 'priya'], {
      stdin: process.stdin,
      stdout: sink as never,
      stderr: sink,
      env: { NEXUS_DATA_DIR: s.dataDir, NEXUS_ADMIN_PASSWORD: pw() },
    });
    expect(code, out).toBe(0);
    await ended();
  });
});

describe('SEC-W8: confirming an address and a Google account (F-3)', () => {
  async function linkedThenAsked() {
    const s = await start();
    await s.setup();
    const planted = await s.signUp('priya.k', 'priya@example.test');
    const linked = await s.call(
      'POST',
      '/auth/google/link',
      {
        idToken: await s.idToken('sub-thief', 'thief@example.test'),
        currentPassword: planted.password,
      },
      planted.token,
    );
    expect(linked.status, linked.text).toBe(200);
    const link = await s.tokenFor('priya@example.test', 'verify');
    return { s, planted, link };
  }

  it('[NFR-SEC-01] unlinks a Google account of another address, and says so', async () => {
    const { s, planted, link } = await linkedThenAsked();
    expect((await s.call('POST', '/auth/email/verify', { token: link })).status).toBe(204);
    expect(s.deps.repos.googleIdentities.findByUser(planted.id)).toBeUndefined();
    const events = s.deps.repos.accountEvents.list({ limit: 20 }).items.map((e) => e.type);
    expect(events).toContain('google.unlinked');
  });

  it('[NFR-SEC-01] refuses instead when the account has no password', async () => {
    const { s, planted, link } = await linkedThenAsked();
    s.deps.repos.users.setPasswordHash(planted.id, '');
    expect((await s.call('POST', '/auth/email/verify', { token: link })).status).toBe(409);
    expect(s.deps.repos.googleIdentities.findByUser(planted.id)).toBeDefined();
    expect(s.deps.repos.users.get(planted.id)!.email).toBeUndefined();
  });
});

describe('SEC-W8: the mail budget (F-5)', () => {
  const VISITOR = '192.0.2.77';

  it('[NFR-SEC-05] 15 a day per address over sign-up, set and resend, before any look-up', async () => {
    const s = await start();
    await s.setup();
    const signup = (name: string, email: string) =>
      s.call(
        'POST',
        '/auth/signup',
        { username: name, password: pw(), email, clientType: 'android' },
        undefined,
        VISITOR,
      );
    const mine = await s.signUp('mine', 'mine@example.test'); // another address
    for (let i = 0; i < 9; i++)
      expect((await signup(`v${i}`, `v${i}@example.test`)).status).toBe(200);
    s.clock.advance(60 * 60_000); // past sign-up's own hourly limit
    for (let i = 0; i < 4; i++)
      expect((await s.call('POST', '/auth/email/resend', {}, mine.token, VISITOR)).status).toBe(
        202,
      );
    const set = () =>
      s.call(
        'POST',
        '/auth/email',
        { email: 'x@example.test', currentPassword: mine.password },
        mine.token,
        VISITOR,
      );
    expect((await set()).status).toBe(202);
    expect((await signup('last', 'last@example.test')).status).toBe(200);
    // A taken name and a taken address are answered like free ones: 429.
    for (const res of [
      await signup('owner', 'mine@example.test'),
      await signup('free', 'free@example.test'),
      await set(),
      await s.call('POST', '/auth/email/resend', {}, mine.token, VISITOR),
    ]) {
      expect(res.status, res.text).toBe(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(20 * 60 * 60);
    }
    expect((await s.signUp('elsewhere', 'elsewhere@example.test')).id).toBeDefined();
    s.clock.advance(DAY);
    expect((await signup('tomorrow', 'tomorrow@example.test')).status).toBe(200);
  });

  it('[NFR-SEC-05] forgot: 20 a day per address', async () => {
    const s = await start();
    await s.setup();
    const ask = async () =>
      (await s.call('POST', '/auth/forgot', { identifier: 'nobody' }, undefined, VISITOR)).status;
    // The route's per-minute limit runs on the real clock: step that one too.
    const real = Date.now.bind(Date);
    let skipped = 0;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + skipped);
    try {
      for (let hour = 0; hour < 2; hour++) {
        for (let i = 0; i < 10; i++) expect(await ask()).toBe(202);
        s.clock.advance(60 * 60_000);
        skipped += 60 * 60_000;
      }
      expect(await ask()).toBe(429);
    } finally {
      spy.mockRestore();
    }
  });

  it('[NFR-SEC-05] +tags, and Google’s dots and domains, are one inbox', async () => {
    const s = await start();
    await s.setup();
    const forms = [
      'some.one@gmail.com',
      'someone+a@gmail.com',
      's.o.m.e.o.n.e@googlemail.com',
      'someone+b@googlemail.com',
    ];
    for (const [i, email] of forms.entries()) await s.signUp(`g${i}`, email);
    expect((await s.mails()).map((m) => m.to).sort()).toEqual(forms.slice(0, 3).sort());
    expect(s.deps.repos.users.findByUsername('g3')!.pendingEmail).toBe(forms[3]);
    for (let i = 0; i < 4; i++) await s.signUp(`p${i}`, `pq+${i}@example.test`);
    expect(await s.mails()).toHaveLength(3);
    // Dots count elsewhere.
    await s.signUp('dot', 'p.q@example.test');
    expect(await s.mails()).toHaveLength(1);
  });

  it('[NFR-SEC-05] resets per account: 3 an hour and 5 a day', async () => {
    const s = await start();
    await s.setup();
    await s.signUp('priya', 'priya@example.test');
    await s.call('POST', '/auth/email/verify', {
      token: await s.tokenFor('priya@example.test', 'verify'),
    });
    let sent = 0;
    for (let hour = 0; hour < 3; hour++) {
      for (let i = 0; i < 5; i++) await s.call('POST', '/auth/forgot', { identifier: 'priya' });
      sent += (await s.mails()).length;
      s.clock.advance(60 * 60_000);
    }
    expect(sent).toBe(5);
  });

  it('[NFR-SEC-01] a used-up share stops only its own kind', async () => {
    const s = await start(undefined, { NEXUS_MAIL_DAILY_MAX: '10' }); // 6, 3 and 1
    const owner = await s.setup();
    const invite = (username: string) =>
      s.call(
        'POST',
        '/users',
        { username, email: `${username}@example.test`, role: 'member' },
        owner.token,
      );
    const verified = async (name: string) => {
      await s.signUp(name, `${name}@example.test`);
      await s.call('POST', '/auth/email/verify', {
        token: await s.tokenFor(`${name}@example.test`, 'verify'),
      });
    };
    await verified('ana');
    await verified('ben');
    for (let i = 0; i < 6; i++) await s.signUp(`f${i}`, `f${i}@example.test`);
    expect(await s.mails()).toHaveLength(4); // verification stopped at 6
    for (const identifier of ['ana', 'ana', 'ana', 'ben'])
      await s.call('POST', '/auth/forgot', { identifier });
    expect(await s.mails()).toHaveLength(3); // resets stopped at 3
    await invite('cyd');
    await invite('dee');
    expect((await s.mails()).map((m) => m.to)).toEqual(['cyd@example.test']);
    expect(s.deps.repos.accountEvents.list({ limit: 1 }).items[0]!.type).toBeDefined();
  });
});

describe('SEC-W8: places on the hub (F-15, F-4)', () => {
  const HOUR = 60 * 60_000;

  it('[NFR-SEC-05] an unconfirmed password sign-up goes after 48 h', async () => {
    const s = await start();
    await s.setup();
    await s.signUp('idle', 'idle@example.test');
    s.clock.advance(48 * HOUR - HOUR);
    expect(s.names()).toContain('idle');
    s.clock.advance(2 * HOUR);
    expect(s.names()).toEqual(['owner']);
  });

  it('[NFR-SEC-05] confirming the address gives 7 days from then, once', async () => {
    const s = await start();
    await s.setup();
    await s.signUp('priya', 'priya@example.test');
    const token = await s.tokenFor('priya@example.test', 'verify');
    s.clock.advance(47 * HOUR);
    expect((await s.call('POST', '/auth/email/verify', { token })).status).toBe(204);
    s.clock.advance(7 * DAY - HOUR);
    expect(s.names()).toContain('priya');
    s.clock.advance(2 * HOUR);
    expect(s.names()).toEqual(['owner']);
  });

  it('[NFR-SEC-05] linking Google keeps an account that was there before', async () => {
    const s = await start();
    await s.setup();
    const a = await s.signUp('lee', 'lee@example.test');
    const res = await s.call(
      'POST',
      '/auth/google/link',
      { idToken: await s.idToken('sub-lee', 'lee@example.test'), currentPassword: a.password },
      a.token,
    );
    expect(res.status, res.text).toBe(200);
    s.clock.advance(30 * DAY);
    expect(s.names()).toContain('lee');
  });

  it('[NFR-SEC-01] a Google sign-up that was used in any way is never removed', async () => {
    const s = await start();
    const owner = await s.setup();
    const made = await s.call('POST', '/networks', { name: 'Flat' }, owner.token);
    expect(made.status, made.text).toBe(201);
    const net = made.body.network.id as string;
    // Removing a member replaces the codes they knew: a fresh one each time.
    const join = async (token: string) => {
      const issued = await s.call('POST', `/networks/${net}/join-code`, {}, owner.token);
      return s.call('POST', '/networks/join', { code: issued.body.code }, token);
    };
    const ok = (res: { status: number; text: string }) =>
      expect(res.status, res.text).toBeLessThan(300);

    const joined = await s.googleSignUp('joined');
    ok(await join(joined.token));
    ok(await s.call('DELETE', `/networks/${net}/members/${joined.id}`, {}, owner.token));
    ok(await s.call('PATCH', `/networks/${net}`, { approveJoins: true }, owner.token));
    const asked = await s.googleSignUp('asked');
    ok(await join(asked.token));
    ok(await s.call('DELETE', `/networks/${net}/members/${asked.id}`, {}, owner.token));
    const maker = await s.googleSignUp('maker');
    const hubCode = (await s.call('POST', '/hub/codes', {}, owner.token)).body.code as string;
    const own = await s.call('POST', '/networks', { name: 'Mine', hubCode }, maker.token);
    ok(own);
    ok(await s.call('DELETE', `/networks/${own.body.network.id}`, { name: 'Mine' }, maker.token));
    const promoted = await s.googleSignUp('promoted');
    ok(await s.call('PATCH', `/users/${promoted.id}`, { role: 'admin' }, owner.token));
    ok(await s.call('PATCH', `/users/${promoted.id}`, { role: 'member' }, owner.token));
    // Made by the admin, invited or with a password.
    for (const body of [
      { username: 'invited', email: 'invited@example.test', role: 'member' },
      { username: 'byadmin', password: pw(), role: 'member' },
    ]) {
      const res = await s.call('POST', '/users', { ...body, networkId: net }, owner.token);
      ok(res);
      // Out of every network again: being made by the admin is enough.
      ok(await s.call('DELETE', `/networks/${net}/members/${res.body.id}`, {}, owner.token));
    }
    await s.googleSignUp('idle');
    s.clock.advance(8 * DAY);
    expect(s.names().sort()).toEqual(
      ['asked', 'byadmin', 'invited', 'joined', 'maker', 'owner', 'promoted'].sort(),
    );
  });
});

describe('SEC-W8: the database’s files (F-7)', () => {
  it.skipIf(process.platform === 'win32')(
    '[NFR-SEC-02] an existing database that others can read is tightened on opening',
    () => {
      const file = databaseFile(tempDir());
      const first = openDatabase(file);
      const files = [file, `${file}-wal`, `${file}-shm`];
      for (const f of files) fs.chmodSync(f, 0o644);
      const second = openDatabase(file);
      for (const f of files) expect(fs.statSync(f).mode & 0o777, f).toBe(0o600);
      second.close();
      first.close();
    },
  );
});
