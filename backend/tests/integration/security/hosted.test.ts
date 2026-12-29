/**
 * ADR-0018 (BE-020): the composed hub in hosted mode, under attack. Host, Origin, forwarded
 * headers, cookies, client addresses, the first owner, proven accounts, health and the daily copy.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { API_PREFIX, SESSION_COOKIE, WS_PATH } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';
import { CLIENT_ID, CLIENT_SECRET, startIssuer, type Issuer } from '../../helpers/oidc-issuer.js';

const HOST = 'hub.example.test';
const ORIGIN = `https://${HOST}`;
const COOKIE = `__Host-${SESSION_COOKIE}`;
const HSTS = 'max-age=31536000';
const CODE = randomBytes(5).toString('hex');
const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
let n = 0;
const freshIp = () => `203.0.${(++n >> 8) & 255}.${n & 255}`;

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hosted-'));
  dirs.push(dir);
  return dir;
};

interface Opts {
  body?: object;
  token?: string;
  /** The session cookie's value, sent under its hosted name with the public Origin. */
  cookie?: string;
  headers?: Record<string, string>;
  /** X-Real-IP, as the proxy would set it. */
  ip?: string | null;
  peer?: string;
}

async function start(
  opts: { code?: string | null; dataDir?: string; setup?: boolean; later?: number } = {},
) {
  const dataDir = opts.dataDir ?? tempDir();
  const code = opts.code === undefined ? CODE : opts.code;
  const config = {
    ...loadConfig({
      NEXUS_HOSTED: '1',
      NEXUS_PUBLIC_URL: ORIGIN,
      NEXUS_DATA_DIR: dataDir,
      ...(code ? { NEXUS_SETUP_CODE: code } : {}),
    }),
    webDistDir: path.join(dataDir, 'none'),
  };
  const clock = new FakeClock(new Date(Date.now() + (opts.later ?? 0)).toISOString());
  const h = await createNexusApp(config, {
    clock,
    env: {
      NEXUS_ENV: 'test',
      NEXUS_OIDC_TEST_ISSUER: issuer.url,
      NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
      NEXUS_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    },
  });
  hubs.push(h);
  const call = (method: 'GET' | 'HEAD' | 'POST' | 'DELETE', url: string, o: Opts = {}) => {
    const ip = o.ip === undefined ? freshIp() : o.ip;
    return h.app.inject({
      method,
      url: url.startsWith('/api/') || url === '/' ? url : `${API_PREFIX}${url}`,
      remoteAddress: o.peer ?? '127.0.0.1',
      ...(o.body ? { payload: o.body } : {}),
      headers: {
        host: HOST,
        ...(ip ? { 'x-real-ip': ip } : {}),
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.cookie ? { cookie: `${COOKIE}=${o.cookie}`, origin: ORIGIN } : {}),
        ...o.headers,
      },
    });
  };
  const password = pw();
  let owner = '';
  if (opts.setup !== false && !opts.dataDir) {
    const res = await call('POST', '/auth/setup', {
      body: { username: 'owner', password, clientType: 'android', setupCode: code },
    });
    expect(res.statusCode, res.body).toBe(200);
    owner = res.json().token;
  }
  const signUp = async (name: string) => {
    const secret = pw();
    const res = await call('POST', '/auth/signup', {
      body: {
        username: name,
        password: secret,
        email: `${name}@example.test`,
        clientType: 'android',
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    return {
      token: res.json().token as string,
      id: res.json().user.id as string,
      password: secret,
    };
  };
  return { ...h, call, clock, config, dataDir, password, owner, signUp };
}

describe('hosted: the Host rule', () => {
  it('[NFR-SEC-07] only the public host, with HSTS on every answer', async () => {
    const s = await start();
    for (const host of [HOST, `${HOST}:443`, HOST.toUpperCase()])
      expect((await s.call('GET', '/auth/setup', { headers: { host } })).statusCode).toBe(200);
    const bad = [
      '127.0.0.1',
      '127.0.0.1:3000',
      '10.0.0.5',
      '[::1]',
      'localhost',
      'localhost:3000',
      'hub.localhost',
      'mac.local',
      os.hostname(),
      `${os.hostname().replace(/\.local$/i, '')}.local`,
      'healthcheck.railway.app',
      `evil.${HOST}`,
      `${HOST}.evil.test`,
      `${HOST}.`,
      `${HOST}:8443`,
      `evil@${HOST}`,
      'evil.test',
      '',
    ];
    for (const host of bad) {
      const res = await s.call('GET', '/auth/setup', {
        headers: { host, 'x-forwarded-host': HOST },
      });
      expect(res.statusCode, host).toBe(403);
      expect(res.headers['strict-transport-security'], host).toBe(HSTS);
    }
    for (const url of ['/', '/api/v1/nothing', '/api/v1/%zz'])
      expect((await s.call('GET', url)).headers['strict-transport-security'], url).toBe(HSTS);
    const res = await s.call('GET', '/auth/setup');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('[NFR-SEC-07] the platform and the container may ask for health, and only that', async () => {
    const s = await start();
    for (const host of ['healthcheck.railway.app', 'localhost', 'localhost:3000'])
      for (const method of ['GET', 'HEAD'] as const)
        expect((await s.call(method, '/health', { headers: { host } })).statusCode, host).toBe(200);
    const headers = { host: 'healthcheck.railway.app' };
    expect((await s.call('POST', '/health', { headers })).statusCode).toBe(403);
    expect((await s.call('GET', '/health/x', { headers })).statusCode).toBe(403);
    expect((await s.call('POST', '/auth/login', { headers })).statusCode).toBe(403);
    for (const host of ['127.0.0.1', '10.0.0.5', 'mac.local'])
      expect((await s.call('GET', '/health', { headers: { host } })).statusCode).toBe(403);
  });
});

describe('hosted: Origin and cookies', () => {
  it('[NFR-SEC-02] the session cookie is __Host-, Secure, and the plain name is nothing', async () => {
    const s = await start();
    const login = await s.call('POST', '/auth/login', {
      body: { username: 'owner', password: s.password, clientType: 'web' },
    });
    const [set] = login.cookies;
    expect(set).toMatchObject({ name: COOKIE, path: '/', secure: true, httpOnly: true });
    expect(set!.sameSite).toBe('Strict');
    expect(set!.domain).toBeUndefined();
    const cookie = set!.value;
    expect((await s.call('GET', '/auth/me', { cookie })).statusCode).toBe(200);
    for (const name of [SESSION_COOKIE, `__Secure-${SESSION_COOKIE}`])
      expect(
        (await s.call('GET', '/auth/me', { headers: { cookie: `${name}=${cookie}` } })).statusCode,
      ).toBe(401);
    s.clock.advance(2 * 60_000);
    const touched = await s.call('GET', '/auth/me', { cookie });
    expect(touched.cookies[0]).toMatchObject({ name: COOKIE, secure: true, path: '/' });
    const out = await s.call('POST', '/auth/logout', { cookie });
    expect(out.statusCode).toBe(204);
    expect(out.cookies[0]).toMatchObject({ name: COOKIE, value: '', secure: true, path: '/' });
  });

  it('[NFR-SEC-02] deleting the account clears the same cookie', async () => {
    const s = await start();
    const meera = await s.signUp('meera');
    const login = await s.call('POST', '/auth/login', {
      body: { username: 'meera', password: meera.password, clientType: 'web' },
    });
    const res = await s.call('DELETE', '/auth/me', {
      cookie: login.cookies[0]!.value,
      body: { currentPassword: meera.password },
    });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.cookies[0]).toMatchObject({ name: COOKIE, value: '', secure: true });
  });

  it('[NFR-SEC-02] cross-origin writes are refused, forwarded headers change nothing', async () => {
    const s = await start();
    const login = await s.call('POST', '/auth/login', {
      body: { username: 'owner', password: s.password, clientType: 'web' },
    });
    const cookie = `${COOKIE}=${login.cookies[0]!.value}`;
    const origins = [
      `http://${HOST}`,
      `https://evil.test`,
      `${ORIGIN}:8443`,
      `${ORIGIN}.evil.test`,
      'https://localhost',
      'null',
      undefined,
    ];
    for (const origin of origins) {
      const res = await s.call('POST', '/auth/logout', {
        headers: {
          cookie,
          ...(origin ? { origin } : {}),
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'evil.test',
        },
      });
      expect(res.statusCode, String(origin)).toBe(403);
    }
    const bearer = await s.call('GET', '/auth/me', {
      token: s.owner,
      headers: { origin: 'https://evil.test' },
    });
    expect(bearer.statusCode).toBe(403);
    // nothing forwarded is needed, or heeded, for the real origin
    const ok = await s.call('POST', '/auth/logout', {
      headers: { cookie, origin: ORIGIN, 'x-forwarded-proto': 'http' },
    });
    expect(ok.statusCode, ok.body).toBe(204);
  });

  it('[NFR-SEC-02] a WebSocket upgrade needs the public host and origin', async () => {
    const s = await start();
    const login = await s.call('POST', '/auth/login', {
      body: { username: 'owner', password: s.password, clientType: 'web' },
    });
    const value = login.cookies[0]!.value;
    await s.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = s.app.server.address() as AddressInfo;
    const upgrade = (headers: Record<string, string>) =>
      new Promise<number | 'open'>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`, { headers });
        ws.once('open', () => {
          resolve('open');
          ws.close();
        });
        ws.once('unexpected-response', (_req, res) => {
          resolve(res.statusCode!);
          res.resume();
          ws.terminate();
        });
        ws.once('error', reject);
      });
    const good = { host: HOST, origin: ORIGIN, cookie: `${COOKIE}=${value}` };
    const open = () =>
      new Promise<number>((resolve) => s.app.server.getConnections((_e, count) => resolve(count)));
    expect(await upgrade(good)).toBe('open');
    // an accepted socket is left alone
    const live = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`, { headers: good });
    const types: string[] = [];
    live.on('message', (d) => types.push((JSON.parse(String(d)) as { type: string }).type));
    await vi.waitFor(() => expect(types).toContain('server:hello'));
    live.send(JSON.stringify({ type: 'client:ping', data: {} }));
    await vi.waitFor(() => expect(types).toContain('pong'));
    expect(live.readyState).toBe(WebSocket.OPEN);
    const gone = new Promise((resolve) => live.once('close', resolve));
    live.close();
    await gone;
    expect(await upgrade({ ...good, origin: 'https://evil.test' })).toBe(403);
    expect(await upgrade({ ...good, origin: `http://${HOST}` })).toBe(403);
    expect(await upgrade({ ...good, host: `127.0.0.1:${port}` })).toBe(403);
    expect(await upgrade({ ...good, host: 'localhost', origin: 'https://localhost' })).toBe(403);
    expect(await upgrade({ ...good, cookie: `${SESSION_COOKIE}=${value}` })).toBe(401);
    // a refused upgrade is closed by the hub, not left for the caller to hold
    for (const url of [WS_PATH, `${API_PREFIX}/health`]) {
      const socket = net.connect(port, '127.0.0.1');
      let answer = '';
      socket.on('data', (d) => (answer += String(d)));
      const closed = new Promise<void>((resolve) => socket.once('end', () => resolve()));
      socket.write(
        `GET ${url} HTTP/1.1\r\nHost: evil.test\r\nConnection: Upgrade\r\n` +
          'Upgrade: websocket\r\n\r\n',
      );
      await closed;
      expect(answer).toMatch(/^HTTP\/1.1 403/);
      socket.destroy();
    }
    await vi.waitFor(async () => expect(await open()).toBe(0));
  });
});

describe('hosted: address limits', () => {
  it('[NFR-SEC-01] without X-Real-IP everyone shares one limit', async () => {
    const s = await start();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push(
        (
          await s.call('POST', '/auth/login', {
            body: { username: `nobody${i}`, password: 'x', clientType: 'web' },
            ip: null,
            headers: { 'x-forwarded-for': freshIp() },
          })
        ).statusCode,
      );
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
  });

  it('[NFR-SEC-01] a new X-Real-IP each time does not undo the delay on a name', async () => {
    const s = await start();
    const guess = (username: string) =>
      s.call('POST', '/auth/login', {
        body: { username, password: 'wrong-password', clientType: 'web' },
      });
    for (let i = 0; i < 10; i++) expect((await guess('owner')).statusCode).toBe(401);
    expect((await guess('OWNER')).statusCode).toBe(429);
  });

  it('[NFR-SEC-01] sign-ups are counted by X-Real-IP, IPv6 by /64', async () => {
    const s = await start();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push(
        (
          await s.call('POST', '/auth/signup', {
            body: { username: 'owner', password: pw(), email: 'a@example.test', clientType: 'web' },
            ip: `2001:db8:1:2::${i + 1}`,
          })
        ).statusCode,
      );
    expect(statuses[10]).toBe(429);
    expect(statuses.slice(0, 10)).not.toContain(429);
  });
});

describe('hosted: the first owner', () => {
  const setup = (s: Awaited<ReturnType<typeof start>>, setupCode?: string, o: Opts = {}) =>
    s.call('POST', '/auth/setup', {
      ...o,
      body: { username: 'owner', password: pw(), clientType: 'web', setupCode },
    });

  it('[NFR-SEC-01] loopback never skips the code', async () => {
    const s = await start({ setup: false });
    const status = await s.call('GET', '/auth/setup', { ip: null });
    expect(status.json()).toMatchObject({ needsSetup: true, codeRequired: true, hosted: true });
    for (const code of [undefined, 'AAAAA-AAAAA']) {
      const res = await setup(s, code, { ip: null });
      expect(res.statusCode, res.body).toBe(403);
      expect(res.body).not.toContain(CODE);
    }
    expect(s.modules.auth).toBeDefined();
    const typed = `${CODE.slice(0, 5)}-${CODE.slice(5)}`.toUpperCase();
    expect((await setup(s, typed)).statusCode).toBe(200);
  });

  it('[NFR-SEC-01] without NEXUS_SETUP_CODE nobody can set the hub up', async () => {
    const s = await start({ setup: false, code: null });
    for (const code of [undefined, 'AAAAA-AAAAA']) {
      const res = await setup(s, code);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.message).toContain('NEXUS_SETUP_CODE');
    }
    expect(s.deps.repos.users.count()).toBe(0);
  });

  it('[NFR-SEC-01] guesses are limited per address and over all addresses', async () => {
    const s = await start({ setup: false });
    const one = freshIp();
    for (let i = 0; i < 10; i++)
      expect((await setup(s, 'AAAAA-AAAAA', { ip: one })).statusCode).toBe(403);
    expect((await setup(s, 'AAAAA-AAAAA', { ip: one })).statusCode).toBe(429);
    for (let i = 0; i < 10; i++) expect((await setup(s, 'AAAAA-AAAAA')).statusCode).toBe(403);
    const refused = await setup(s, CODE);
    expect(refused.statusCode, 'even a right code waits').toBe(429);
    expect(refused.headers['retry-after']).toBeDefined();
    s.clock.advance(60_000); // never a lockout
    expect((await setup(s, CODE)).statusCode).toBe(200);
  });

  it('[NFR-SEC-02] no address but the public one is named', async () => {
    const s = await start();
    const info = await s.call('GET', '/server/info', { token: s.owner });
    expect(info.json()).toMatchObject({ lan: false, mdns: false, urls: [ORIGIN] });
    expect(info.json().udp).toBeUndefined();
  });
});

describe('hosted: Google', () => {
  it('[NFR-SEC-02] redirects to the public address with Secure cookies, and clears them so', async () => {
    const s = await start();
    const begin = await s.call('GET', '/auth/google/start');
    expect(begin.statusCode).toBe(302);
    const to = new URL(begin.headers.location as string);
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}${API_PREFIX}/auth/google/callback`);
    const [state] = begin.cookies;
    expect(state).toMatchObject({ name: 'nexus_oauth', secure: true });
    expect(state!.path).toBe(`${API_PREFIX}/auth/google`);

    const back = await issuer.authorize(to.href, { sub: 'g-1', email: 'meera@example.com' });
    const res = await s.call('GET', `/auth/google/callback?${new URLSearchParams(back)}`, {
      headers: { cookie: `nexus_oauth=${state!.value}` },
    });
    expect(res.headers.location).toBe('/signup/google');
    const cleared = res.cookies.find((c) => c.name === 'nexus_oauth')!;
    const ticket = res.cookies.find((c) => c.name === 'nexus_signup')!;
    expect(cleared).toMatchObject({ value: '', secure: true });
    expect(ticket).toMatchObject({ secure: true, path: `${API_PREFIX}/auth/google` });

    const finish = (origin: string) =>
      s.call('POST', '/auth/google/signup', {
        body: { username: 'meera', clientType: 'web' },
        headers: { cookie: `nexus_signup=${ticket.value}`, origin },
      });
    expect((await finish('https://evil.test')).statusCode).toBe(403);
    const made = await finish(ORIGIN);
    expect(made.statusCode, made.body).toBe(200);
    expect(made.cookies.find((c) => c.name === 'nexus_signup')).toMatchObject({
      value: '',
      secure: true,
    });
    expect(made.cookies.find((c) => c.name === COOKIE)).toMatchObject({ secure: true });
  });

  it('[NFR-SEC-02] linking starts from the public host', async () => {
    const s = await start();
    const res = await s.call('POST', '/auth/google/link', {
      token: s.owner,
      body: { currentPassword: s.password },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().authorizationUrl).toContain(encodeURIComponent(`${ORIGIN}/api/v1/auth`));
  });
});

describe('hosted: only proven accounts make or join networks', () => {
  it('[NFR-SEC-01] 409 email_unverified before any code is looked at or counted', async () => {
    const s = await start();
    const meera = await s.signUp('meera');
    const post = (url: string, body: object, token = meera.token) =>
      s.call('POST', url, { token, body, ip: '203.0.113.77' });
    // far more than the 10 tries an address or account gets: none is counted
    for (let i = 0; i < 12; i++) {
      const res = await post('/networks/join', { code: 'AAAAA-AAAAA' });
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error.details.reason).toBe('email_unverified');
    }
    const create = await post('/networks', { name: 'Flat', hubCode: 'AAAAA-AAAAA' });
    expect(create.json().error.details.reason).toBe('email_unverified');

    // the owner is exempt, with or without an address
    const made = await post('/networks', { name: 'Office' }, s.owner);
    expect(made.statusCode, made.body).toBe(201);
    const code = made.json().joinCode.code;

    s.deps.repos.users.setEmail(meera.id, 'meera@example.test');
    expect((await post('/networks/join', { code })).statusCode).toBe(200);

    const sam = await s.signUp('sam');
    s.deps.repos.googleIdentities.link({
      sub: 'g-sam',
      userId: sam.id,
      email: 'sam@example.test',
      linkedAt: s.clock.nowIso(),
    });
    expect((await post('/networks/join', { code }, sam.token)).statusCode).toBe(200);
  });
});

describe('health', () => {
  it('[NFR-REL-02] asks the database, and says nothing about why it failed', async () => {
    const s = await start();
    const spy = vi.spyOn(s.deps.repos.users, 'count').mockImplementation(() => {
      throw new Error('SQLITE_CORRUPT: /data/nexus.db');
    });
    const res = await s.call('GET', '/health', { headers: { host: 'localhost' } });
    spy.mockRestore();
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatchObject({ code: 'INTERNAL' });
    expect(res.body).not.toContain('SQLITE');
    expect(res.body).not.toContain('nexus.db');
    expect((await s.call('GET', '/health')).statusCode).toBe(200);
  });
});

describe('hosted: the daily copy', () => {
  it('[NFR-REL-02] restores: opened as nexus.db with the same key, the owner signs in', async () => {
    const s = await start();
    const meera = await s.signUp('meera');
    await s.call('POST', '/networks', { token: s.owner, body: { name: 'Office' } });
    // The first copy was made at start, before any account. A start a day later makes the next.
    await s.app.close();
    const later = await start({ dataDir: s.dataDir, later: 25 * 60 * 60_000 });
    const copy = path.join(s.dataDir, `nexus.db.daily-${later.clock.nowIso().slice(0, 10)}`);
    await vi.waitFor(() => expect(fs.existsSync(copy)).toBe(true));
    const restored = tempDir();
    fs.copyFileSync(copy, path.join(restored, 'nexus.db'));
    fs.copyFileSync(path.join(s.dataDir, 'secret.key'), path.join(restored, 'secret.key'));

    const again = await start({ dataDir: restored });
    for (const [username, password] of [
      ['owner', s.password],
      ['meera', meera.password],
    ]) {
      const res = await again.call('POST', '/auth/login', {
        body: { username, password, clientType: 'android' },
      });
      expect(res.statusCode, res.body).toBe(200);
    }
  });
});
