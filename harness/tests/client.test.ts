/**
 * HAR-001: the smoke client against a tiny local stub (no real hub needed).
 * Covers both auth styles (ADR-0003), cookie capture/resend, and error mapping.
 */
import '../src/net-guard.setup.js';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MeResponse, SESSION_COOKIE } from '@nexus/contracts';
import { expectHubError, HubClient, HubError, parseSetCookie } from '../src/client.js';
import { prettyLogs } from '../src/server.js';

const TOKEN = 'stub-token-0123456789-0123456789-0123456789';
const COOKIE = 'stub-cookie-value';
const user = {
  id: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001',
  username: 'tester',
  role: 'admin',
  status: 'active',
  createdAt: '2026-12-23T10:00:00.000Z',
};
const session = (clientType: string) => ({
  id: 'ses_01JF8Z3W5Q9V2K7M4N6P8R0001',
  clientType,
  expiresAt: '2027-01-22T10:00:00.000Z',
});

/** Last request headers seen by the stub, per path. */
const seen = new Map<string, http.IncomingHttpHeaders>();
const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const unauth = (res: http.ServerResponse) =>
  json(res, 401, { error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const path = (req.url ?? '').replace('/api/v1', '');
    seen.set(path, req.headers);
    const authed =
      req.headers.authorization === `Bearer ${TOKEN}` ||
      (req.headers.cookie ?? '').split('; ').includes(`${SESSION_COOKIE}=${COOKIE}`);
    switch (`${req.method} ${path}`) {
      case 'POST /auth/login': {
        const body = JSON.parse(raw) as { clientType: string; password: string };
        if (body.password !== 'right-password') return unauth(res);
        if (body.clientType === 'web') {
          res.setHeader('set-cookie', [
            `${SESSION_COOKIE}=${COOKIE}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict`,
            'other=1; Path=/',
          ]);
          return json(res, 200, { user, session: session('web') });
        }
        return json(res, 200, { user, session: session('android'), token: TOKEN });
      }
      case 'POST /auth/logout':
        if (!authed) return unauth(res);
        res.setHeader(
          'set-cookie',
          `${SESSION_COOKIE}=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
        );
        res.writeHead(204);
        return res.end();
      case 'GET /auth/me':
        return authed ? json(res, 200, { user, session: session('web') }) : unauth(res);
      case 'POST /echo':
        return json(res, 200, { ok: true, body: raw });
      case 'GET /bad-shape':
        return json(res, 200, { user: { id: 'nope' } });
      case 'GET /range':
        return json(res, 422, {
          error: {
            code: 'VALUE_OUT_OF_RANGE',
            message: 'brightness must be 0-100',
            details: { commandId: 'cmd_x' },
          },
        });
      case 'GET /plain-500':
        res.writeHead(500, { 'content-type': 'text/plain' });
        return res.end('boom');
      case 'DELETE /thing':
        res.writeHead(204);
        return res.end();
      case 'DELETE /chatty':
        return json(res, 200, { unexpected: true });
      default:
        return json(res, 404, { error: { code: 'NOT_FOUND', message: `No route ${path}` } });
    }
  });
});

let base = '';
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const creds = { username: 'tester', password: 'right-password' };
const anyBody = { parse: (x: unknown) => x as Record<string, unknown> };

describe('parseSetCookie', () => {
  it('[AC-4] parses name, value and attributes (flags and key=value, case-insensitive)', () => {
    expect(parseSetCookie('nexus_session=a=b; Path=/; HttpOnly; SameSite=Strict')).toEqual({
      name: 'nexus_session',
      value: 'a=b',
      attributes: { path: '/', httponly: true, samesite: 'Strict' },
    });
    expect(parseSetCookie('garbage')).toBeUndefined();
    expect(parseSetCookie('=x')).toBeUndefined();
  });
});

describe('HubClient — android style (Bearer)', () => {
  it('[AC-4][FR-AUTH-01] keeps the login token and sends it as a Bearer header', async () => {
    const c = new HubClient(base);
    const login = await c.login(creds, 'android');
    expect(login.token).toBe(TOKEN);
    expect(c.cookies.size).toBe(0);
    await c.get('/auth/me', MeResponse);
    expect(seen.get('/auth/me')?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen.get('/auth/me')?.cookie).toBeUndefined();
    // Bearer clients are not browsers: no Origin on state-changing requests
    await c.post('/echo', { a: 1 }, anyBody);
    expect(seen.get('/echo')?.origin).toBeUndefined();
    expect(seen.get('/echo')?.['content-type']).toBe('application/json');
  });

  it('[AC-4] login itself is sent without credentials', async () => {
    const c = new HubClient(base);
    c.token = TOKEN;
    await c.login(creds, 'android');
    expect(seen.get('/auth/login')?.authorization).toBeUndefined();
  });
});

describe('HubClient — web style (cookie)', () => {
  it('[AC-4] captures the HttpOnly session cookie and resends it, with Origin on writes', async () => {
    const c = new HubClient(base);
    const login = await c.login(creds, 'web');
    expect(login.token).toBeUndefined();
    expect(c.token).toBeUndefined();
    expect(c.sessionCookie).toMatchObject({
      value: COOKIE,
      attributes: { httponly: true, samesite: 'Strict', path: '/' },
    });

    await c.get('/auth/me', MeResponse);
    const me = seen.get('/auth/me');
    expect(me?.cookie).toContain(`${SESSION_COOKIE}=${COOKIE}`);
    expect(me?.authorization).toBeUndefined();
    expect(me?.origin).toBeUndefined(); // browsers omit Origin on same-origin GET

    await c.post('/echo', {}, anyBody);
    expect(seen.get('/echo')?.origin).toBe(base);
    expect(seen.get('/echo')?.cookie).toBe(`${SESSION_COOKIE}=${COOKIE}; other=1`);
  });

  it('[AC-4] a header override replaces the default Origin (CSRF probe)', async () => {
    const c = new HubClient(base);
    await c.login(creds, 'web');
    await c.post('/echo', {}, anyBody, { headers: { origin: 'http://evil.example' } });
    expect(seen.get('/echo')?.origin).toBe('http://evil.example');
  });

  it('[AC-4] an undefined header override removes the default header', async () => {
    const c = new HubClient(base);
    await c.login(creds, 'web');
    await c.post('/echo', {}, anyBody, { headers: { Origin: undefined } });
    expect(seen.get('/echo')?.origin).toBeUndefined();
    expect(seen.get('/echo')?.cookie).toContain(`${SESSION_COOKIE}=${COOKIE}`);
  });

  it('[FR-AUTH-04] logout drops the cookie the hub expired; later calls are anonymous', async () => {
    const c = new HubClient(base);
    await c.login(creds, 'web');
    await c.logout();
    expect(c.sessionCookie).toBeUndefined();
    await expectHubError(c.get('/auth/me', MeResponse), { status: 401, code: 'UNAUTHENTICATED' });
    expect(seen.get('/auth/me')?.cookie).toBe('other=1');
  });

  it('[AC-4] a web login whose body carries a token is a contract violation', async () => {
    const leaky = http.createServer((_req, res) => {
      res.setHeader('set-cookie', `${SESSION_COOKIE}=x; HttpOnly; Path=/`);
      json(res, 200, { user, session: session('web'), token: TOKEN });
    });
    await new Promise<void>((r) => leaky.listen(0, '127.0.0.1', r));
    try {
      const c = new HubClient(`http://127.0.0.1:${(leaky.address() as AddressInfo).port}`);
      await expect(c.login(creds, 'web')).rejects.toMatchObject({
        kind: 'contract',
        message: expect.stringContaining('exposed a token'),
      });
    } finally {
      await new Promise<void>((r) => leaky.close(() => r()));
    }
  });
});

describe('HubClient — error mapping', () => {
  it('[FR-CMD-07] surfaces status, code and body of a contract error response', async () => {
    const c = new HubClient(base);
    const err = await expectHubError(c.get('/range', anyBody), {
      status: 422,
      code: 'VALUE_OUT_OF_RANGE',
    });
    expect(err).toBeInstanceOf(HubError);
    expect(err.kind).toBe('http');
    expect(err.message).toContain('GET /range -> 422 VALUE_OUT_OF_RANGE');
    expect(err.body).toMatchObject({ error: { details: { commandId: 'cmd_x' } } });
  });

  it('[NFR-SEC-01] a bad password maps to 401 UNAUTHENTICATED', async () => {
    const c = new HubClient(base);
    await expectHubError(c.login({ ...creds, password: 'wrong' }, 'android'), {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  });

  it('[ADR-0002] an error body that is not an ErrorResponse is a contract violation', async () => {
    const c = new HubClient(base);
    await expect(c.get('/plain-500', anyBody)).rejects.toMatchObject({
      kind: 'contract',
      status: 500,
      code: undefined,
    });
    // expectHubError does not swallow contract violations
    await expect(expectHubError(c.get('/plain-500', anyBody))).rejects.toMatchObject({
      kind: 'contract',
    });
  });

  it('[ADR-0002] a 2xx body that fails the schema is a contract violation', async () => {
    const c = new HubClient(base);
    await expect(c.get('/bad-shape', MeResponse)).rejects.toMatchObject({
      kind: 'contract',
      status: 200,
      message: expect.stringContaining('response violates the contract'),
    });
  });

  it('[ADR-0002] null schema: 204 resolves, an unexpected body fails', async () => {
    const c = new HubClient(base);
    await expect(c.delete('/thing')).resolves.toBeUndefined();
    await expect(c.delete('/chatty')).rejects.toMatchObject({ kind: 'contract', status: 200 });
  });

  it('expectHubError fails on success and on a mismatched status or code', async () => {
    const c = new HubClient(base);
    await expect(expectHubError(c.post('/echo', {}, anyBody))).rejects.toThrow(/expected an error/);
    await expect(expectHubError(c.get('/range', anyBody), { status: 400 })).rejects.toThrow(
      /expected 400/,
    );
    await expect(
      expectHubError(c.get('/range', anyBody), { code: 'CAPABILITY_READ_ONLY' }),
    ).rejects.toThrow(/expected CAPABILITY_READ_ONLY/);
  });
});

describe('prettyLogs', () => {
  it('formats pino JSON lines and keeps other lines', () => {
    const line = JSON.stringify({
      level: 30,
      time: Date.UTC(2026, 11, 23, 10, 0, 1, 234),
      pid: 1,
      hostname: 'h',
      reqId: 'req-5',
      res: { statusCode: 201 },
      responseTime: 3.14,
      msg: 'request completed',
    });
    expect(prettyLogs(`${line}\nplain text`)).toBe(
      '10:00:01.234 INFO  req-5 -> 201 (3.1 ms) request completed\nplain text',
    );
  });
});
