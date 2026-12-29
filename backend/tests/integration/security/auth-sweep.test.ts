/**
 * TST-003 auth sweep (NFR-SEC-01, NFR-SEC-05, ADR-0003), generated from contracts ROUTES so a new
 * route is covered without editing this file:
 *  - every protected route (and HEAD of every protected GET) refuses missing, bogus, malformed,
 *    revoked and expired credentials with 401 UNAUTHENTICATED;
 *  - cookie writes need an Origin that matches Host (403 FORBIDDEN otherwise);
 *  - Bearer writes need no Origin;
 *  - the WebSocket upgrade follows the same rules and never opens on a refusal.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import { API_PREFIX, ROUTES, SESSION_COOKIE, type RouteDef } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import {
  concretePath,
  describeRoute,
  isWrite,
  protectedRoutes,
  publicRoutes,
} from '../../../../harness/src/security/routes.js';
import { envelopeProblems } from '../../../../harness/src/security/fuzz.js';
import { tryConnect } from '../ws/helpers.js';
import { INJECT_HOST, startSecurityHub, type SecurityHub } from './setup.js';

const PROTECTED = protectedRoutes();
/** Every protected request shape: each route, plus HEAD for each GET (Fastify adds HEAD routes). */
const REQUESTS: { r: RouteDef; method: string }[] = PROTECTED.flatMap((r) =>
  r.method === 'GET'
    ? [
        { r, method: 'GET' },
        { r, method: 'HEAD' },
      ]
    : [{ r, method: r.method }],
);
const WRITES = PROTECTED.filter(isWrite);

/**
 * "METHOD /full/path" for every route in Fastify's printRoutes tree, e.g.
 * "├── /api/v1/devices (GET, HEAD, POST)" / "│   └── /:id (GET, …)". Each level indents 4 chars.
 */
function registeredRoutes(tree: string): string[] {
  const stack: string[] = [];
  const out: string[] = [];
  for (const line of tree.split('\n')) {
    const m = /^([│├└─\s]*?)(\/\S*)(?: \(([^)]+)\))?$/.exec(line.trimEnd());
    if (!m) continue;
    const depth = m[1]!.length / 4;
    const full = (stack[depth - 1] ?? '') + m[2]!;
    stack.length = depth;
    stack[depth] = full;
    for (const method of (m[3] ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean))
      out.push(`${method} ${full}`);
  }
  return out;
}

function expectError(res: LightMyRequestResponse, status: number, code: string, label: string) {
  expect(res.statusCode, `${label}: ${res.body.slice(0, 200)}`).toBe(status);
  if (label.startsWith('HEAD ')) {
    expect(res.body, label).toBe(''); // HEAD carries no body
    return;
  }
  expect(envelopeProblems(res.statusCode, res.json(), code), label).toEqual([]);
}

const send = (hub: SecurityHub, r: RouteDef, method: string, headers: Record<string, string>) =>
  hub.inject({
    method: method as 'GET',
    url: concretePath(r),
    headers,
    ...(r.body && method !== 'HEAD' ? { payload: {} } : {}),
  });

describe('route table (NFR-SEC-05)', () => {
  it('[NFR-SEC-05] only health, sign-in, setup, sign-up, join, reset, email links and Google are public in the contract', () => {
    expect(
      publicRoutes()
        .map((r) => r.operationId)
        .sort(),
    ).toEqual([
      'completeGoogleSignIn',
      'completeGoogleSignup',
      'completeJoin',
      'completePasswordReset',
      'completeSetup',
      'createGoogleNonce',
      'forgotPassword',
      'getGoogleSignup',
      'getHealth',
      'getJoinInfo',
      'getPasswordReset',
      'getSetupStatus',
      'googleSignIn',
      'login',
      'signup',
      'startGoogleSignIn',
      'verifyEmail',
    ]);
    expect(PROTECTED.length).toBe(ROUTES.length - 17);
  });

  it('[NFR-SEC-05] the hub registers no API route outside the contract table (and the WS path)', async () => {
    const hub = await startSecurityHub();
    try {
      const registered = registeredRoutes(hub.nexus.app.printRoutes({ commonPrefix: false }));
      const declared = new Set(
        ROUTES.flatMap((r) => {
          const p = `${API_PREFIX}${r.path}`;
          return r.method === 'GET' ? [`GET ${p}`, `HEAD ${p}`] : [`${r.method} ${p}`];
        }),
      );
      declared.add(`GET ${API_PREFIX}/ws`).add(`HEAD ${API_PREFIX}/ws`);
      expect(registered.length).toBeGreaterThanOrEqual(ROUTES.length);
      expect(registered.filter((x) => x.includes('/api/') && !declared.has(x))).toEqual([]);
    } finally {
      await hub.close();
    }
  });
});

describe('REST sweep (NFR-SEC-01)', () => {
  let hub: SecurityHub;
  beforeAll(async () => {
    hub = await startSecurityHub();
  });
  afterAll(() => hub.close());

  it('[NFR-SEC-01] no credentials → 401 on every protected route and HEAD', async () => {
    for (const { r, method } of REQUESTS) {
      expectError(
        await send(hub, r, method, {}),
        401,
        'UNAUTHENTICATED',
        `${method} ${describeRoute(r)}`,
      );
      // A matching Origin alone is not a credential.
      expectError(
        await send(hub, r, method, { origin: hub.origin }),
        401,
        'UNAUTHENTICATED',
        `${method} ${describeRoute(r)} + Origin`,
      );
    }
  });

  it('[NFR-SEC-01] bogus, malformed and query-string credentials → 401', async () => {
    const variants: Record<string, string>[] = [
      { authorization: `Bearer ${'A'.repeat(43)}` },
      { authorization: 'Bearer' },
      { authorization: 'Bearer a b' },
      { authorization: 'Basic YWRtaW46YWRtaW4=' },
      { authorization: '' },
      { cookie: `${SESSION_COOKIE}=${'A'.repeat(43)}`, origin: hub.origin },
      { cookie: `${SESSION_COOKIE}=`, origin: hub.origin },
      { cookie: `other=1`, origin: hub.origin },
    ];
    for (const { r, method } of REQUESTS)
      for (const h of variants)
        expectError(
          await send(hub, r, method, h),
          401,
          'UNAUTHENTICATED',
          `${method} ${describeRoute(r)} ${JSON.stringify(h)}`,
        );
    // A token in the query string is never read (ADR-0003: no tokens in URLs).
    const token = await hub.login('android');
    for (const key of ['token', 'access_token', 'session', SESSION_COOKIE]) {
      const res = await hub.inject({ method: 'GET', url: `${API_PREFIX}/auth/me?${key}=${token}` });
      expectError(res, 401, 'UNAUTHENTICATED', `?${key}=`);
    }
  });

  it('[NFR-SEC-01][FR-AUTH-04] a revoked session (logout) → 401 everywhere, cookie and Bearer', async () => {
    const bearer = await hub.login('android');
    const cookie = await hub.login('web');
    const out1 = await hub.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/logout`,
      headers: { authorization: `Bearer ${bearer}` },
    });
    const out2 = await hub.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/logout`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}`, origin: hub.origin },
    });
    expect([out1.statusCode, out2.statusCode]).toEqual([204, 204]);
    for (const { r, method } of REQUESTS) {
      const label = `${method} ${describeRoute(r)}`;
      expectError(
        await send(hub, r, method, { authorization: `Bearer ${bearer}` }),
        401,
        'UNAUTHENTICATED',
        `${label} revoked bearer`,
      );
      expectError(
        await send(hub, r, method, { cookie: `${SESSION_COOKIE}=${cookie}`, origin: hub.origin }),
        401,
        'UNAUTHENTICATED',
        `${label} revoked cookie`,
      );
    }
  });

  it('[NFR-SEC-05] cookie writes with a missing or foreign Origin → 403 on every write route', async () => {
    const cookie = await hub.login('web');
    const port = INJECT_HOST.split(':')[1];
    const foreign = [
      undefined,
      '',
      'null',
      'http://evil.example',
      `http://localhost:${Number(port) + 1}`,
      'https://localhost',
      'http://localhost:80.evil.example',
      'http://localhost.evil.example',
      'http://evil.example/http://localhost',
      'file://',
      'chrome-extension://abcdef',
      'not a url',
    ];
    for (const r of WRITES)
      for (const origin of foreign) {
        const headers: Record<string, string> = { cookie: `${SESSION_COOKIE}=${cookie}` };
        if (origin !== undefined) headers.origin = origin;
        expectError(
          await send(hub, r, r.method, headers),
          403,
          'FORBIDDEN',
          `${describeRoute(r)} Origin=${JSON.stringify(origin)}`,
        );
      }
    // The refusals did not end the session: a same-origin read still works.
    const me = await hub.inject({
      method: 'GET',
      url: `${API_PREFIX}/auth/me`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(me.statusCode).toBe(200);
  });

  it('[NFR-SEC-05] positive controls: cookie + matching Origin and Bearer without Origin pass auth', async () => {
    let cookie = await hub.login('web');
    let bearer = await hub.login('android');
    // Session-ending routes go last: revoke-others ends every other session of the user (ADR-0008),
    // so it runs with the Bearer first and then with a fresh cookie session; logout ends its own.
    const ending = ['revokeOtherSessions', 'logout'];
    const ordered = [
      ...WRITES.filter((r) => !ending.includes(r.operationId)),
      ...ending.flatMap((op) => WRITES.filter((r) => r.operationId === op)),
    ];
    for (const r of ordered) {
      if (r.operationId === 'revokeOtherSessions') {
        const first = await send(hub, r, r.method, { authorization: `Bearer ${bearer}` });
        expect([401, 403], `${describeRoute(r)} bearer: ${first.body}`).not.toContain(
          first.statusCode,
        );
        cookie = await hub.login('web');
      }
      const viaCookie = await send(hub, r, r.method, {
        cookie: `${SESSION_COOKIE}=${cookie}`,
        origin: hub.origin,
      });
      expect([401, 403], `${describeRoute(r)} cookie+Origin: ${viaCookie.body}`).not.toContain(
        viaCookie.statusCode,
      );
      if (r.operationId === 'revokeOtherSessions') {
        bearer = await hub.login('android'); // the cookie call ended the old Bearer session
        continue;
      }
      const viaBearer = await send(hub, r, r.method, { authorization: `Bearer ${bearer}` });
      expect([401, 403], `${describeRoute(r)} bearer: ${viaBearer.body}`).not.toContain(
        viaBearer.statusCode,
      );
      expect(viaBearer.statusCode, `${describeRoute(r)} bearer`).toBeLessThan(500);
    }
    // Reads with a cookie need no Origin (SameSite=Strict keeps cross-site reads cookieless).
    const cookie2 = await hub.login('web');
    for (const r of PROTECTED.filter((x) => x.method === 'GET')) {
      const res = await send(hub, r, 'GET', { cookie: `${SESSION_COOKIE}=${cookie2}` });
      expect([401, 403], describeRoute(r)).not.toContain(res.statusCode);
    }
  });

  // FINDING TST-003-F1 (low): API_GUIDE "The Origin rule" says a Bearer request that does send an
  // Origin must match too, and the WS upgrade enforces that, but REST requireAuth only checks
  // Origin for cookie sessions. Fix: in requireAuth, also refuse `via === 'bearer'` when an Origin
  // is present and does not match (same expression as websocket authenticateUpgrade).
  it('[NFR-SEC-05][TST-003-F1] Bearer write with a foreign Origin → 403 (as documented)', async () => {
    const bearer = await hub.login('android');
    const r = ROUTES.find((x) => x.operationId === 'createGroup')!;
    const res = await send(hub, r, r.method, {
      authorization: `Bearer ${bearer}`,
      origin: 'http://evil.example',
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('expired sessions (NFR-SEC-01, FR-AUTH-04)', () => {
  it('[NFR-SEC-01] a session past expiresAt → 401 on every route; exactly at expiry included', async () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const hub = await startSecurityHub({ clock });
    try {
      const bearer = await hub.login('android');
      const cookie = await hub.login('web');
      const me = await hub.inject({
        method: 'GET',
        url: `${API_PREFIX}/auth/me`,
        headers: { authorization: `Bearer ${bearer}` },
      });
      expect(me.statusCode).toBe(200);
      const expiresAt = Date.parse(me.json().session.expiresAt);
      // Exactly at expiresAt the session is over (ADR-0003). set() fires no timers.
      clock.set(new Date(expiresAt));
      for (const { r, method } of REQUESTS) {
        expectError(
          await send(hub, r, method, { authorization: `Bearer ${bearer}` }),
          401,
          'UNAUTHENTICATED',
          `${method} ${describeRoute(r)} expired bearer`,
        );
        expectError(
          await send(hub, r, method, { cookie: `${SESSION_COOKIE}=${cookie}`, origin: hub.origin }),
          401,
          'UNAUTHENTICATED',
          `${method} ${describeRoute(r)} expired cookie`,
        );
      }
    } finally {
      await hub.close();
    }
  });
});

/**
 * tryConnect, retried when the connection is reset: a refused upgrade is occasionally answered with
 * a TCP reset instead of a readable 401/403 (TST-003-F11: @fastify/websocket destroys the socket in
 * onResponse). A retry still has to get the right status.
 */
async function tryConnectRetrying(...args: Parameters<typeof tryConnect>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tryConnect(...args);
    } catch (e) {
      if (attempt >= 3 || !/ECONNRESET|socket hang up/.test(String(e))) throw e;
    }
  }
}

describe('WebSocket upgrade sweep (NFR-SEC-01, ADR-0003)', () => {
  let hub: SecurityHub;
  beforeAll(async () => {
    hub = await startSecurityHub();
    await hub.listen();
  });
  afterAll(() => hub.close());

  const status = async (creds: Parameters<typeof tryConnect>[1], url = hub.wsUrl!) => {
    const r = await tryConnectRetrying(url, creds);
    if (r.client) {
      await r.client.hello();
      await r.client.closeAndWait();
      return 101;
    }
    return r.status;
  };

  it('[NFR-SEC-01] missing, bogus, malformed and query-string credentials → 401, never opens', async () => {
    const token = await hub.login('android');
    expect(await status({})).toBe(401);
    expect(await status({ origin: `http://${hub.host}` })).toBe(401);
    expect(await status({ bearer: 'A'.repeat(43) })).toBe(401);
    expect(await status({ authorization: 'Basic YWRtaW46YWRtaW4=' })).toBe(401);
    expect(await status({ authorization: 'Bearer' })).toBe(401);
    expect(await status({ cookie: 'A'.repeat(43), origin: `http://${hub.host}` })).toBe(401);
    for (const key of ['token', 'access_token', SESSION_COOKIE])
      expect(await status({}, `${hub.wsUrl}?${key}=${token}`), key).toBe(401);
  });

  it('[NFR-SEC-01] revoked sessions → 401 (cookie and Bearer)', async () => {
    const bearer = await hub.login('android');
    const cookie = await hub.login('web');
    expect(await status({ bearer })).toBe(101);
    expect(await status({ cookie, origin: `http://${hub.host}` })).toBe(101);
    for (const h of [
      { authorization: `Bearer ${bearer}` },
      { cookie: `${SESSION_COOKIE}=${cookie}`, origin: `http://${hub.host}` },
    ]) {
      const res = await fetch(`${hub.base}${API_PREFIX}/auth/logout`, {
        method: 'POST',
        headers: h,
      });
      expect(res.status).toBe(204);
    }
    expect(await status({ bearer })).toBe(401);
    expect(await status({ cookie, origin: `http://${hub.host}` })).toBe(401);
  });

  it('[NFR-SEC-05] cookie upgrade with a missing or foreign Origin → 403; Bearer without Origin → opens', async () => {
    const cookie = await hub.login('web');
    const bearer = await hub.login('android');
    const port = Number(hub.host!.split(':')[1]);
    for (const origin of [
      undefined,
      'null',
      'http://evil.example',
      `http://127.0.0.1:${port + 1}`,
      `http://localhost:${port}`,
      `ws://${hub.host}`,
    ])
      expect(
        await status({ cookie, ...(origin !== undefined ? { origin } : {}) }),
        String(origin),
      ).toBe(403);
    expect(await status({ cookie, origin: `http://${hub.host}` })).toBe(101);
    expect(await status({ bearer })).toBe(101);
    expect(await status({ bearer, origin: 'http://evil.example' })).toBe(403);
  });

  // FINDING TST-003-F2 (info): originMatchesHost compares host and port but not the scheme, so
  // `https://127.0.0.1:<port>` is accepted for a hub on `http://127.0.0.1:<port>` when the port is
  // explicit. API_GUIDE says scheme, host and port must match. Not exploitable today (nothing else
  // can serve TLS on the hub's own port), but it will matter once TLS arrives (ADR-0006).
  // Fix: also require `o.protocol === h.protocol` in modules/auth/origin.ts.
  it('[NFR-SEC-05][TST-003-F2] an https Origin with the hub port is refused for an http hub', async () => {
    const cookie = await hub.login('web');
    expect(await status({ cookie, origin: `https://${hub.host}` })).toBe(403);
  });

  it('[NFR-SEC-01] an expired session cannot upgrade', async () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const h2 = await startSecurityHub({ clock });
    try {
      await h2.listen();
      const bearer = await h2.login('android');
      const cookie = await h2.login('web');
      const okBefore = await tryConnectRetrying(h2.wsUrl!, { bearer });
      expect(okBefore.opened).toBe(true);
      await okBefore.client!.closeAndWait();
      clock.set(new Date(clock.now().getTime() + 30 * 24 * 3600 * 1000));
      expect((await tryConnectRetrying(h2.wsUrl!, { bearer })).status).toBe(401);
      expect(
        (await tryConnectRetrying(h2.wsUrl!, { cookie, origin: `http://${h2.host}` })).status,
      ).toBe(401);
    } finally {
      await h2.close();
    }
  });
});
