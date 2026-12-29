/**
 * TST-003 secret exposure (NFR-SEC-02, NFR-SEC-05, ADR-0003): during a scripted session that uses
 * every route, no password, password hash, session token or token hash appears in any API
 * response (other than the android login's own `token` and the web login's Set-Cookie), in any
 * stored event payload, in any domain event on the bus, or in any WebSocket message.
 * (Log lines are checked black-box against the production hub: harness/tests/security.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, ROUTES, SESSION_COOKIE } from '@nexus/contracts';
import { validBodies } from '../../../../harness/src/security/fuzz.js';
import { concretePath } from '../../../../harness/src/security/routes.js';
import {
  findSecrets,
  tokenHash,
  tokenSecrets,
  visibleText,
  type Exchange,
  type Leak,
  type Secret,
} from '../../../../harness/src/security/secrets.js';
import { connect } from '../ws/helpers.js';
import {
  createFixtures,
  freshIp,
  startSecurityHub,
  USERNAME,
  type Fixtures,
  type SecurityHub,
} from './setup.js';

let hub: SecurityHub;
let fx: Fixtures;
const exchanges: { x: Exchange; allowTokenField: boolean }[] = [];
const wsFrames: string[] = [];
const secrets: Secret[] = [];

beforeAll(async () => {
  hub = await startSecurityHub();
  await hub.listen();
});
afterAll(() => hub.close());

async function call(
  label: string,
  method: string,
  url: string,
  headers: Record<string, string>,
  payload?: unknown,
) {
  const res = await hub.inject({
    method: method as 'GET',
    url,
    headers,
    remoteAddress: freshIp(),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  exchanges.push({
    x: { label, status: res.statusCode, headers: res.headers, body: res.body },
    allowTokenField: label === 'login android',
  });
  return res;
}

describe('secret exposure during a scripted session (NFR-SEC-02)', () => {
  it('[NFR-SEC-02][NFR-SEC-05] no secret in API responses, events, bus events or WS messages', async () => {
    secrets.push({ label: 'password', value: hub.password });
    const login = (clientType: 'web' | 'android') =>
      call(
        `login ${clientType}`,
        'POST',
        `${API_PREFIX}/auth/login`,
        {},
        { username: USERNAME, password: hub.password, clientType },
      );

    const androidRes = await login('android');
    const bearer = androidRes.json().token as string;
    const webRes = await login('web');
    const cookie = webRes.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    secrets.push(...tokenSecrets('android token', bearer), ...tokenSecrets('web token', cookie));
    const userHash = hub.nexus.deps.repos.users.findByUsername(USERNAME)!.passwordHash;
    secrets.push({ label: 'password hash', value: userHash });

    // A WS client sees everything that happens.
    const ws = await connect(hub.wsUrl!, { bearer });
    ws.ws.on('message', (d) => wsFrames.push(String(d)));
    await ws.hello();
    ws.subscribe('all');
    await ws.roundTrip('subscribed');

    // Failed logins: wrong password (with the real password as a prefix), unknown user.
    await call(
      'login wrong',
      'POST',
      `${API_PREFIX}/auth/login`,
      {},
      { username: USERNAME, password: `${hub.password}x`, clientType: 'web' },
    );
    await call(
      'login unknown',
      'POST',
      `${API_PREFIX}/auth/login`,
      {},
      { username: 'nobody', password: hub.password, clientType: 'web' },
    );
    // Invalid login bodies that carry the password in an unexpected place.
    await call(
      'login invalid',
      'POST',
      `${API_PREFIX}/auth/login`,
      {},
      { username: USERNAME, password: hub.password, clientType: 'web', extra: hub.password },
    );
    await call(
      'login bad type',
      'POST',
      `${API_PREFIX}/auth/login`,
      {},
      { username: hub.password, password: 42, clientType: 'web' },
    );

    fx = await createFixtures(hub, bearer);
    const auth = { authorization: `Bearer ${bearer}` };
    const web = { cookie: `${SESSION_COOKIE}=${cookie}`, origin: hub.origin };
    // Every route once, with a valid body where it has one; logout last.
    const ordered = [
      ...ROUTES.filter((r) => r.operationId !== 'logout'),
      ROUTES.find((r) => r.operationId === 'logout')!,
    ];
    for (const r of ordered) {
      if (
        r.operationId === 'login' ||
        r.operationId === 'deleteDevice' ||
        r.operationId === 'deleteGroup'
      )
        continue;
      const body = r.body ? validBodies(r, fx.byPrefix)[0] : undefined;
      for (const [via, headers] of [
        ['web', web],
        ['android', auth],
      ] as const) {
        if (r.operationId === 'logout' && via === 'android') continue;
        await call(
          `${r.operationId} (${via})`,
          r.method,
          concretePath(r, fx.byKind),
          headers,
          body,
        );
      }
    }
    // Mistakes with credentials: malformed header, the token in the query, a revoked cookie.
    await call('malformed auth', 'GET', `${API_PREFIX}/auth/me`, {
      authorization: `Basic ${bearer}`,
    });
    await call('token in query', 'GET', `${API_PREFIX}/auth/me?token=${bearer}`, {});
    await call('revoked cookie', 'GET', `${API_PREFIX}/auth/me`, {
      cookie: `${SESSION_COOKIE}=${cookie}`,
    });
    // Delete last so the earlier calls had something to act on.
    await call('deleteDevice', 'DELETE', `${API_PREFIX}/devices/${fx.byKind.device}`, auth);
    await call('deleteGroup', 'DELETE', `${API_PREFIX}/groups/${fx.byKind.group}`, auth);
    await call('events', 'GET', `${API_PREFIX}/events?limit=200`, auth);
    await call('logout android', 'POST', `${API_PREFIX}/auth/logout`, auth);
    await ws.closed;

    const leaks: Leak[] = [];
    for (const { x, allowTokenField } of exchanges)
      leaks.push(...findSecrets(`HTTP ${x.label}`, visibleText(x, { allowTokenField }), secrets));
    // The android token is only in its own login response; the web token never in a body.
    for (const { x } of exchanges)
      if (x.label !== 'login android')
        leaks.push(
          ...findSecrets(
            `HTTP body ${x.label}`,
            x.body,
            secrets.filter((s) => s.label === 'android token'),
          ),
        );
    for (const [i, f] of wsFrames.entries())
      leaks.push(...findSecrets(`WS frame ${i}`, f, secrets));
    for (const e of hub.events)
      leaks.push(...findSecrets(`bus ${e.type}`, JSON.stringify(e), secrets));
    const stored = hub.nexus.deps.repos.events.list({ limit: 200 }).items;
    for (const e of stored)
      leaks.push(...findSecrets(`event ${e.type}`, JSON.stringify(e), secrets));

    expect(exchanges.length).toBeGreaterThan(2 * ROUTES.length);
    expect(wsFrames.length).toBeGreaterThan(5);
    expect(stored.length).toBeGreaterThan(5);
    expect(leaks).toEqual([]);
    // Control: the scanner does see a token where one legitimately is.
    expect(findSecrets('control', androidRes.body, secrets).map((l) => l.what)).toContain(
      'android token',
    );
    expect(findSecrets('control', userHash, secrets).map((l) => l.what)).toContain('argon2 hash');
  });

  it('[NFR-SEC-02] the password is stored only as an argon2id hash', () => {
    const user = hub.nexus.deps.repos.users.findByUsername(USERNAME)!;
    expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(user.passwordHash).not.toContain(hub.password);
  });

  it('[NFR-SEC-02] sessions store only the sha256 of the token', async () => {
    const token = await hub.login('android');
    const row = hub.nexus.deps.repos.sessions.findByTokenHash(tokenHash(token));
    expect(row).toBeDefined();
    expect(JSON.stringify(row)).not.toContain(token);
  });
});
