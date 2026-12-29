/**
 * The security sweep as a member (ADR-0015), against the production hub: every management route
 * answers 403, and a member in no user group reaches no device or group.
 */
import '../../src/net-guard.setup.js';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  Device,
  DeviceListResponse,
  Group,
  GroupListResponse,
  LoginResponse,
  SESSION_COOKIE,
  UserGroupList,
  type RouteDef,
} from '@nexus/contracts';
import { envelopeProblems } from '../../src/security/fuzz.js';
import { startSecurityHub, type SecurityHub } from '../../src/security/hub.js';
import { concretePath, describeRoute, protectedRoutes } from '../../src/security/routes.js';

let hub: SecurityHub;
let admin: string;
let bearer: string;
let cookie: string;
let ids: Record<string, string>;

const request = async (
  r: RouteDef,
  headers: Record<string, string>,
  body: unknown,
  path = concretePath(r, ids),
) => {
  const res = await fetch(`${hub.url}${path}`, {
    method: r.method,
    headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, text: await res.text() };
};

beforeAll(async () => {
  hub = await startSecurityHub();
  admin = await hub.login('android');
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${hub.url}${API_PREFIX}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status !== 201) throw new Error(`POST ${path} -> ${res.status} ${await res.text()}`);
    return res.json() as Promise<unknown>;
  };
  // A new hub's "Everyone" shares every device group (D4): this member is to be in no user group.
  const auth = { headers: { authorization: `Bearer ${admin}` } };
  const listed = await fetch(`${hub.url}${API_PREFIX}/user-groups`, auth);
  for (const g of UserGroupList.parse(await listed.json()).items) {
    const url = `${hub.url}${API_PREFIX}/user-groups/${g.id}`;
    const res = await fetch(url, { ...auth, method: 'DELETE' });
    if (res.status !== 204) throw new Error(`DELETE user group -> ${res.status}`);
  }
  const group = Group.parse(await post('/groups', { name: 'Room' }));
  const device = Device.parse(
    await post('/devices', {
      name: 'Lamp',
      type: 'light',
      connection: 'simulator',
      capabilities: [{ name: 'power', type: 'boolean', writable: true }],
      groupIds: [group.id],
    }),
  );
  ids = { group: group.id, device: device.id };
  const password = randomBytes(15).toString('base64url');
  await post('/users', { username: 'member', password, role: 'member' });
  const login = async (clientType: 'web' | 'android') => {
    const res = await fetch(`${hub.url}${API_PREFIX}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'member', password, clientType }),
    });
    if (res.status !== 200) throw new Error(`login -> ${res.status}`);
    return res;
  };
  bearer = LoginResponse.parse(await (await login('android')).json()).token!;
  const set = (await login('web')).headers.getSetCookie();
  cookie = set.find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.split(';')[0]!;
}, 240_000);
afterAll(async () => {
  expect(hub.hub.netViolations()).toEqual([]);
  await hub.dispose();
});

describe('member sweep (production build, ADR-0015)', () => {
  it('[NFR-SEC-01] every management route answers 403 to a member', async () => {
    const management = protectedRoutes().filter((r) => r.admin || r.manage);
    expect(management.length).toBeGreaterThan(30);
    for (const r of management)
      for (const headers of [
        { authorization: `Bearer ${bearer}` },
        { cookie, origin: hub.url },
      ] as Record<string, string>[]) {
        const res = await request(r, headers, r.body ? {} : undefined);
        expect(res.status, `${describeRoute(r)}: ${res.text.slice(0, 200)}`).toBe(403);
        expect(envelopeProblems(403, JSON.parse(res.text), 'FORBIDDEN')).toEqual([]);
      }
  });

  it('[NFR-SEC-01] a member without a hub code cannot create a network', async () => {
    const create = protectedRoutes().find((r) => r.operationId === 'createNetwork')!;
    for (const headers of [
      { authorization: `Bearer ${bearer}` },
      { cookie, origin: hub.url },
    ] as Record<string, string>[]) {
      const res = await request(create, headers, { name: 'Mine' });
      expect(res.status, res.text.slice(0, 200)).toBe(403);
    }
  });

  it('[NFR-SEC-01] a member in no user group reaches no device or group', async () => {
    const auth = { authorization: `Bearer ${bearer}` };
    const bodies: Record<string, unknown> = {
      executeCommand: { type: 'toggle', capability: 'power' },
      executeGroupCommand: { capability: 'power', value: true },
    };
    const scoped = protectedRoutes().filter(
      (r) => !r.admin && !r.manage && /^\/(devices|groups|commands)\/:/.test(r.path),
    );
    expect(scoped.map((r) => r.operationId).sort()).toEqual([
      'executeCommand',
      'executeGroupCommand',
      'getCommand',
      'getDevice',
      'getDeviceState',
      'listDeviceCommands',
    ]);
    for (const r of scoped) {
      const res = await request(r, auth, bodies[r.operationId]);
      expect(res.status, `${describeRoute(r)}: ${res.text.slice(0, 200)}`).toBe(404);
    }
    const get = async (path: string) =>
      (await fetch(`${hub.url}${API_PREFIX}${path}`, { headers: auth })).json();
    expect(DeviceListResponse.parse(await get('/devices')).items).toEqual([]);
    expect(GroupListResponse.parse(await get('/groups')).items).toEqual([]);
    expect(await get('/events')).toEqual({ items: [] });
  });
});
