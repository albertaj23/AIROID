/**
 * TST-003 black-box exposure checks on the production build:
 *  - NFR-SEC-07 / ADR-0006: started with no network settings at all (no NEXUS_HOST, no NEXUS_LAN,
 *    no .env), the hub listens on 127.0.0.1 only: checked with lsof on the real process and in the
 *    hub's own "Server listening at" log lines. LAN mode is never started here.
 *  - NFR-SEC-02: during a scripted session over every route, no password, password hash, token or
 *    token hash appears in any HTTP response (apart from the credential each login hands out), any
 *    WebSocket message, or any line the hub logs.
 */
import '../../src/net-guard.setup.js';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { API_PREFIX, ROUTES, SESSION_COOKIE, ServerInfo, WS_PATH } from '@nexus/contracts';
import { validBodies } from '../../src/security/fuzz.js';
import {
  listeningAddresses,
  loggedListenHosts,
  startDefaultHub,
  startSecurityHub,
  USERNAME,
} from '../../src/security/hub.js';
import { concretePath } from '../../src/security/routes.js';
import {
  findSecrets,
  tokenSecrets,
  visibleText,
  type Exchange,
  type Leak,
  type Secret,
} from '../../src/security/secrets.js';

describe('default bind address (NFR-SEC-07)', () => {
  it('[NFR-SEC-07] with no network settings the production hub listens on 127.0.0.1 only', async () => {
    const hub = await startDefaultHub();
    try {
      const logged = loggedListenHosts(hub.logs());
      expect(logged.length, hub.logs().slice(-1000)).toBeGreaterThan(0);
      expect([...new Set(logged)]).toEqual(['127.0.0.1']);
      const real = listeningAddresses(hub.pid);
      // lsof is on every macOS and most Linux hosts; without it the log lines above still count.
      if (real !== undefined) expect([...new Set(real)]).toEqual(['127.0.0.1']);
    } finally {
      await hub.stop();
    }
  }, 240_000);
});

describe('secrets in responses, WS messages and logs (NFR-SEC-02)', () => {
  it('[NFR-SEC-02][NFR-SEC-05] a scripted session over every route leaks no credential anywhere', async () => {
    const hub = await startSecurityHub();
    try {
      const exchanges: { x: Exchange; allowTokenField: boolean }[] = [];
      const call = async (
        label: string,
        method: string,
        path: string,
        headers: Record<string, string>,
        body?: unknown,
      ) => {
        const res = await fetch(`${hub.url}${path}`, {
          method,
          headers: {
            ...headers,
            ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const x: Exchange = {
          label,
          status: res.status,
          headers: Object.fromEntries(res.headers.entries()),
          body: await res.text(),
        };
        exchanges.push({ x, allowTokenField: label === 'login android' });
        return { res, x };
      };
      const login = (clientType: 'web' | 'android') =>
        call(
          `login ${clientType}`,
          'POST',
          `${API_PREFIX}/auth/login`,
          {},
          { username: USERNAME, password: hub.password, clientType },
        );

      const android = await login('android');
      const bearer = (JSON.parse(android.x.body) as { token: string }).token;
      const web = await login('web');
      const cookie = web.res.headers
        .getSetCookie()
        .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
        .split(';')[0]!
        .slice(SESSION_COOKIE.length + 1);
      const secrets: Secret[] = [
        { label: 'password', value: hub.password },
        ...tokenSecrets('android token', bearer),
        ...tokenSecrets('web token', cookie),
      ];

      // A subscribed WS client records every frame of the session.
      const frames: string[] = [];
      const ws = new WebSocket(`ws://${hub.host}${WS_PATH}`, {
        headers: { authorization: `Bearer ${bearer}` },
      });
      ws.on('message', (d) => frames.push(String(d)));
      await new Promise((r) => ws.once('open', r));
      ws.send(JSON.stringify({ type: 'client:subscribe', data: { scope: 'all' } }));
      const closed = new Promise((r) => ws.once('close', r));

      await call(
        'login wrong',
        'POST',
        `${API_PREFIX}/auth/login`,
        {},
        { username: USERNAME, password: `${hub.password}x`, clientType: 'web' },
      );
      await call(
        'login invalid',
        'POST',
        `${API_PREFIX}/auth/login`,
        {},
        { username: hub.password, password: 7, clientType: 'web' },
      );

      const auth = { authorization: `Bearer ${bearer}` };
      const webH = { cookie: `${SESSION_COOKIE}=${cookie}`, origin: hub.url };
      // Real objects for the routes to act on.
      const group = JSON.parse(
        (await call('group', 'POST', `${API_PREFIX}/groups`, auth, { name: 'Den' })).x.body,
      ) as { id: string };
      const createDevice = ROUTES.find((r) => r.operationId === 'createDevice')!;
      const device = JSON.parse(
        (
          await call(
            'device',
            'POST',
            `${API_PREFIX}/devices`,
            auth,
            validBodies(createDevice, { grp: group.id })[0],
          )
        ).x.body,
      ) as { id: string };
      const scan = JSON.parse(
        (await call('scan', 'POST', `${API_PREFIX}/discovery/scan`, auth, {})).x.body,
      ) as { items: { id: string }[] };
      const byKind = { group: group.id, device: device.id, candidate: scan.items[0]!.id };
      const byPrefix = { grp: group.id, dev: device.id, cand: scan.items[0]!.id };
      for (const r of ROUTES) {
        // session-ending routes run at the end (revoke-others would end the Bearer used below)
        if (
          ['login', 'logout', 'deleteDevice', 'deleteGroup', 'revokeOtherSessions'].includes(
            r.operationId,
          )
        )
          continue;
        const body = r.body ? validBodies(r, byPrefix)[0] : undefined;
        await call(`${r.operationId} web`, r.method, concretePath(r, byKind), webH, body);
        await call(`${r.operationId} android`, r.method, concretePath(r, byKind), auth, body);
      }
      await call('deleteDevice', 'DELETE', `${API_PREFIX}/devices/${device.id}`, auth);
      await call('events', 'GET', `${API_PREFIX}/events?limit=200`, auth);
      const info = ServerInfo.parse(
        JSON.parse((await call('info', 'GET', `${API_PREFIX}/server/info`, auth)).x.body),
      );
      expect(info.lan).toBe(false);
      await call('revokeOthers web', 'POST', `${API_PREFIX}/auth/sessions/revoke-others`, webH);
      await call('logout web', 'POST', `${API_PREFIX}/auth/logout`, webH);
      await call('logout android', 'POST', `${API_PREFIX}/auth/logout`, auth);
      await closed; // logout closes the socket with 4001

      const leaks: Leak[] = [];
      for (const { x, allowTokenField } of exchanges)
        leaks.push(...findSecrets(`HTTP ${x.label}`, visibleText(x, { allowTokenField }), secrets));
      for (const [i, f] of frames.entries())
        leaks.push(...findSecrets(`WS frame ${i}`, f, secrets));
      await hub.flushLogs();
      const logLines = hub.hub.logs().split('\n');
      for (const [i, line] of logLines.entries())
        leaks.push(
          ...findSecrets(`log line ${i + 1}`, line, secrets).map((l) => ({
            ...l,
            what: `${l.what}: ${line.slice(0, 300)}`,
          })),
        );

      expect(exchanges.length).toBeGreaterThan(2 * ROUTES.length);
      expect(frames.length).toBeGreaterThan(3);
      expect(logLines.length).toBeGreaterThan(50);
      expect(leaks).toEqual([]);
      expect(hub.hub.netViolations()).toEqual([]);
    } finally {
      await hub.dispose();
    }
  }, 240_000);

  // FINDING TST-003-F10 (info): the request log line records the full URL, query string included,
  // so a credential a client wrongly puts in a URL (`?token=…`, which the hub ignores) is written
  // to the log in clear. Fix: a pino `req` serializer in createHttpServer that drops the query
  // string or redacts token/access_token/password/session keys.
  it('[NFR-SEC-02][TST-003-F10] a token sent in a URL query is not written to the log', async () => {
    const hub = await startSecurityHub();
    try {
      const token = await hub.login('android');
      const res = await fetch(`${hub.url}${API_PREFIX}/auth/me?token=${token}`);
      expect(res.status).toBe(401);
      await res.text();
      await hub.flushLogs();
      expect(findSecrets('log', hub.hub.logs(), tokenSecrets('token', token))).toEqual([]);
    } finally {
      await hub.dispose();
    }
  }, 240_000);
});
