import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorResponse, LoginResponse, MeResponse } from '@nexus/contracts';
import { createAuthModule } from '../../../src/modules/auth/index.js';
import { SESSION_TTL_MS, SWEEP_INTERVAL_MS } from '../../../src/modules/auth/session.js';
import { makeDeps } from '../../helpers/test-app.js';
import {
  LOGIN,
  LOGOUT,
  ME,
  PROBE,
  USERNAME,
  cookieValue,
  newPassword,
  setupAuth,
} from './setup.js';

type Setup = Awaited<ReturnType<typeof setupAuth>>;
let current: Setup | undefined;
const setup = async (...args: Parameters<typeof setupAuth>) => (current = await setupAuth(...args));
afterEach(async () => {
  await current?.t.close();
  current = undefined;
});

const DAY = 24 * 60 * 60 * 1000;

describe('login (FR-AUTH-01, ADR-0003)', () => {
  it('[NFR-SEC-05] bootstrap creates the first admin from env, once', async () => {
    const s = await setup();
    expect(s.t.deps.repos.users.count()).toBe(1);
    expect(s.t.deps.repos.users.findByUsername(USERNAME)?.passwordHash).toMatch(/^\$argon2id\$/);
    await s.t.module.start?.(); // a second start does not add another user
    expect(s.t.deps.repos.users.count()).toBe(1);
  });

  it('[FR-AUTH-01] web login sets an HttpOnly SameSite=Strict cookie and returns no token', async () => {
    const s = await setup();
    const res = await s.login('web');
    expect(res.statusCode).toBe(200);
    const body = LoginResponse.parse(res.json());
    expect(body.token).toBeUndefined();
    expect('token' in res.json()).toBe(false);
    expect(body.user).toMatchObject({ username: USERNAME, role: 'admin' });
    expect(JSON.stringify(res.json())).not.toContain('passwordHash');
    expect(body.session).toMatchObject({
      clientType: 'web',
      expiresAt: new Date(s.t.deps.clock.now().getTime() + SESSION_TTL_MS).toISOString(),
    });
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(/^nexus_session=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`);
  });

  it('[FR-AUTH-01] android login returns a bearer token and sets no cookie', async () => {
    const s = await setup();
    const res = await s.login('android');
    expect(res.statusCode).toBe(200);
    const body = LoginResponse.parse(res.json());
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.session.clientType).toBe('android');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('[FR-AUTH-01] wrong password and unknown user get the same generic 401', async () => {
    const s = await setup();
    const wrong = await s.login('web', newPassword());
    const unknown = await s.login('web', s.password, 'nobody');
    for (const res of [wrong, unknown]) {
      expect(res.statusCode).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(ErrorResponse.parse(res.json()).error).toMatchObject({
        code: 'UNAUTHENTICATED',
        message: 'Invalid username or password',
      });
    }
  });

  it('[NFR-SEC-03] malformed login bodies are rejected with 400', async () => {
    const s = await setup();
    const res = await s.t.inject({
      method: 'POST',
      url: LOGIN,
      payload: { username: USERNAME, password: s.password, clientType: 'ios' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('[FR-AUTH-01] the 11th login attempt within a minute is rate limited (429)', async () => {
    const s = await setup();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await s.login('android', newPassword())).statusCode);
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(codes[10]).toBe(429);
    const limited = await s.login('android'); // even the right password is refused now
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('RATE_LIMITED');
  });

  it('[NFR-SEC-05] a too-short bootstrap password is refused at start', async () => {
    const deps = makeDeps();
    const auth = createAuthModule(deps, {
      env: { NEXUS_BOOTSTRAP_USER: 'admin', NEXUS_BOOTSTRAP_PASSWORD: 'short' },
    });
    await expect(auth.start!()).rejects.toThrow(/at least 10/);
    expect(deps.repos.users.count()).toBe(0);
  });

  it('[NFR-SEC-05] without bootstrap env no user is created', async () => {
    const deps = makeDeps();
    const auth = createAuthModule(deps, { env: {} });
    await auth.start!();
    expect(deps.repos.users.count()).toBe(0);
    await auth.stop!();
  });
});

describe('requireAuth (FR-AUTH-02/03, NFR-SEC-01)', () => {
  it('[NFR-SEC-01] no credentials → 401 UNAUTHENTICATED', async () => {
    const s = await setup();
    for (const url of [ME, PROBE]) {
      const res = await s.t.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
      expect(ErrorResponse.parse(res.json()).error.code).toBe('UNAUTHENTICATED');
    }
    const logout = await s.t.inject({ method: 'POST', url: LOGOUT });
    expect(logout.statusCode).toBe(401);
  });

  it('[FR-AUTH-03] unknown token, unknown cookie and malformed header → 401', async () => {
    const s = await setup();
    const fake = 'A'.repeat(43);
    const cases = [
      { headers: { authorization: `Bearer ${fake}` } },
      { cookies: { nexus_session: fake } },
      { headers: { authorization: 'Basic abc' } },
    ];
    for (const c of cases) {
      const res = await s.t.inject({ method: 'GET', url: ME, ...c });
      expect(res.statusCode).toBe(401);
    }
  });

  it('[FR-AUTH-02] cookie path: me returns the user and session', async () => {
    const s = await setup();
    const token = await s.webToken();
    const res = await s.t.inject({ method: 'GET', url: ME, cookies: { nexus_session: token } });
    expect(res.statusCode).toBe(200);
    const me = MeResponse.parse(res.json());
    expect(me.user.username).toBe(USERNAME);
    expect(me.session.clientType).toBe('web');
    const probe = await s.t.inject({
      method: 'GET',
      url: PROBE,
      cookies: { nexus_session: token },
    });
    expect(probe.json()).toMatchObject({ via: 'cookie', username: USERNAME });
  });

  it('[FR-AUTH-02] bearer path: me works with Authorization: Bearer', async () => {
    const s = await setup();
    const token = await s.androidToken();
    const res = await s.t.inject({
      method: 'GET',
      url: ME,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(MeResponse.parse(res.json()).session.clientType).toBe('android');
    const probe = await s.t.inject({
      method: 'GET',
      url: PROBE,
      headers: { authorization: `bearer ${token}` },
    });
    expect(probe.json()).toMatchObject({ via: 'bearer' });
  });

  it('[FR-AUTH-03] the service resolves tokens for other transports (WS upgrade)', async () => {
    const s = await setup();
    const token = await s.androidToken();
    expect(s.auth.services.authenticateToken(token, 'bearer').user.username).toBe(USERNAME);
    expect(() => s.auth.services.authenticateToken('nope', 'bearer')).toThrow(/expired or invalid/);
  });

  it('[FR-AUTH-04] an expired session is refused', async () => {
    const s = await setup();
    const token = await s.androidToken();
    s.t.deps.clock.advance(SESSION_TTL_MS);
    const res = await s.t.inject({
      method: 'GET',
      url: ME,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('[FR-AUTH-04] sliding expiry: use extends the session by 30 days', async () => {
    const s = await setup();
    const token = await s.webToken();
    const me = () => s.t.inject({ method: 'GET', url: ME, cookies: { nexus_session: token } });
    for (let i = 0; i < 3; i++) {
      s.t.deps.clock.advance(29 * DAY);
      const res = await me();
      expect(res.statusCode).toBe(200);
      expect(res.json().session.expiresAt).toBe(
        new Date(s.t.deps.clock.now().getTime() + SESSION_TTL_MS).toISOString(),
      );
      // The browser cookie is renewed with the server-side expiry.
      expect(String(res.headers['set-cookie'])).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`);
    }
    s.t.deps.clock.advance(31 * DAY);
    expect((await me()).statusCode).toBe(401);
  });

  it('[FR-AUTH-04] sessions are touched at most once per minute', async () => {
    const s = await setup();
    const token = await s.androidToken();
    const touch = vi.spyOn(s.t.deps.repos.sessions, 'touch');
    const me = () =>
      s.t.inject({ method: 'GET', url: ME, headers: { authorization: `Bearer ${token}` } });
    await me();
    s.t.deps.clock.advance(30_000);
    await me();
    expect(touch).not.toHaveBeenCalled();
    s.t.deps.clock.advance(30_000);
    await me();
    await me();
    expect(touch).toHaveBeenCalledTimes(1);
  });
});

describe('logout (FR-AUTH-04)', () => {
  it('[FR-AUTH-04] web logout revokes the session and clears the cookie', async () => {
    const s = await setup();
    const token = await s.webToken();
    const res = await s.t.inject({
      method: 'POST',
      url: LOGOUT,
      cookies: { nexus_session: token },
      headers: { host: 'hub.local:3000', origin: 'http://hub.local:3000' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    const cleared = res.cookies.find((c) => c.name === 'nexus_session');
    expect(cleared?.value).toBe('');
    expect(String(res.headers['set-cookie'])).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);
    const after = await s.t.inject({ method: 'GET', url: ME, cookies: { nexus_session: token } });
    expect(after.statusCode).toBe(401);
  });

  it('[FR-AUTH-04] android logout revokes only that session', async () => {
    const s = await setup();
    const a = await s.androidToken();
    const b = await s.androidToken();
    const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
    expect((await s.t.inject({ method: 'POST', url: LOGOUT, headers: bearer(a) })).statusCode).toBe(
      204,
    );
    expect((await s.t.inject({ method: 'GET', url: ME, headers: bearer(a) })).statusCode).toBe(401);
    expect((await s.t.inject({ method: 'GET', url: ME, headers: bearer(b) })).statusCode).toBe(200);
  });

  it('[FR-AUTH-04] the hourly sweep deletes revoked and expired sessions; stop cancels it', async () => {
    const s = await setup();
    const a = await s.androidToken();
    await s.androidToken();
    await s.t.inject({ method: 'POST', url: LOGOUT, headers: { authorization: `Bearer ${a}` } });
    const del = vi.spyOn(s.t.deps.repos.sessions, 'deleteExpired');
    s.t.deps.clock.advance(SWEEP_INTERVAL_MS);
    expect(del).toHaveBeenCalledTimes(1);
    expect(del.mock.results[0]?.value).toBe(1); // the revoked one
    s.t.deps.clock.advance(SESSION_TTL_MS);
    expect(del.mock.results.at(-1)?.value).toBe(1); // the expired one
    await s.t.module.stop?.();
    expect(s.t.deps.clock.pendingTimers()).toBe(0);
  });
});

describe('Origin check (ADR-0003, NFR-SEC-05)', () => {
  const host = 'localhost:3000';
  it('[NFR-SEC-05] cookie POST/DELETE from another origin → 403 FORBIDDEN', async () => {
    const s = await setup();
    const token = await s.webToken();
    for (const method of ['POST', 'DELETE'] as const) {
      for (const origin of ['http://evil.example', 'null', 'http://localhost:5173']) {
        const res = await s.t.inject({
          method,
          url: PROBE,
          cookies: { nexus_session: token },
          headers: { host, origin },
        });
        expect(res.statusCode).toBe(403);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('FORBIDDEN');
      }
    }
    // Logout from a foreign origin is refused too, and the session stays valid.
    const out = await s.t.inject({
      method: 'POST',
      url: LOGOUT,
      cookies: { nexus_session: token },
      headers: { host, origin: 'http://evil.example' },
    });
    expect(out.statusCode).toBe(403);
    const me = await s.t.inject({ method: 'GET', url: ME, cookies: { nexus_session: token } });
    expect(me.statusCode).toBe(200);
  });

  it('[NFR-SEC-05] same origin or a GET are allowed with the cookie; a write without Origin is refused', async () => {
    const s = await setup();
    const token = await s.webToken();
    const cookies = { nexus_session: token };
    const same = await s.t.inject({
      method: 'POST',
      url: PROBE,
      cookies,
      headers: { host, origin: `http://${host}` },
    });
    expect(same.statusCode).toBe(200);
    const none = await s.t.inject({ method: 'POST', url: PROBE, cookies, headers: { host } });
    expect(none.statusCode).toBe(403);
    expect(none.json().error.code).toBe('FORBIDDEN');
    const get = await s.t.inject({
      method: 'GET',
      url: PROBE,
      cookies,
      headers: { host, origin: 'http://evil.example' },
    });
    expect(get.statusCode).toBe(200);
  });

  it('[NFR-SEC-05] bearer requests need no Origin, but one they send must match (TST-003-F1)', async () => {
    const s = await setup();
    const token = await s.androidToken();
    const none = await s.t.inject({
      method: 'POST',
      url: PROBE,
      headers: { host, authorization: `Bearer ${token}` },
    });
    expect(none.statusCode).toBe(200);
    expect(none.json().via).toBe('bearer');
    const foreign = await s.t.inject({
      method: 'POST',
      url: PROBE,
      headers: { host, origin: 'http://evil.example', authorization: `Bearer ${token}` },
    });
    expect(foreign.statusCode).toBe(403);
  });

  it('[FR-AUTH-03] bearer wins when both a header and a cookie are sent', async () => {
    const s = await setup();
    const web = await s.webToken();
    const android = await s.androidToken();
    const res = await s.t.inject({
      method: 'GET',
      url: PROBE,
      cookies: { nexus_session: web },
      headers: { authorization: `Bearer ${android}` },
    });
    expect(res.json().via).toBe('bearer');
    expect(cookieValue(await s.login('web'))).not.toBe(web);
  });
});
