/**
 * ADR-0015 access matrix: every authenticated route of the contract, as an admin's three kinds of
 * member (user group A; user groups A and B; none) on the real composition root. A route that is
 * not classified here fails the coverage check, so a new route cannot go unswept.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  CandidateListResponse,
  CommandRecord,
  Device,
  DeviceListResponse,
  EventPage,
  Group,
  GroupListResponse,
  LoginResponse,
  MeResponse,
  ROUTES,
  User,
  UserGroup,
  UserGroupList,
  type RouteDef,
} from '@nexus/contracts';
import { concretePath, protectedRoutes } from '../../../../harness/src/security/routes.js';
import {
  createFixtures,
  fingerprint,
  freshIp,
  quiet,
  startSecurityHub,
  type SecurityHub,
} from './setup.js';

const MEMBERS = ['inA', 'inAB', 'inNone'] as const;
type Member = (typeof MEMBERS)[number];
const GROUPS = ['A', 'B', 'C'] as const;
/** U is the ungrouped device (admin only). */
const DEVICES = ['A', 'B', 'C', 'U'] as const;
type Key = (typeof DEVICES)[number];
/** What each member was granted. */
const GRANTS: Record<Member, Key[]> = { inA: ['A'], inAB: ['A', 'B'], inNone: [] };

/** Routes a member may call whatever their groups; they act on the caller's own account. */
const OWN_ACCOUNT = [
  'getServerInfo',
  'getMe',
  'changePassword',
  'listSessions',
  'revokeSession',
  'revokeOtherSessions',
  'linkGoogle',
  'unlinkGoogle',
  // 2.4.0, the caller's own account (answered "not available" until BE-017).
  'setEmail',
  'resendEmailVerification',
  'deleteAccount',
  'logout',
  'listSimulatorProfiles',
  'listNetworks',
  // Leaving is open to everyone; removing someone else is checked in network-matrix.test.ts.
  'removeNetworkMember',
];
const BY_DEVICE = [
  'getDevice',
  'getDeviceState',
  'executeCommand',
  'listDeviceCommands',
  'getCommand',
];
const BY_GROUP = ['executeGroupCommand'];
/** Open to every account, and good for nothing without a valid code (2.3.0). */
const BY_CODE = ['createNetwork', 'previewJoinCode', 'joinNetwork'];
const LISTS = ['listDevices', 'listGroups', 'listEvents'];

const def = (op: string) => ROUTES.find((r) => r.operationId === op)!;
const AUTHED = protectedRoutes();
/** Hub-owner routes and, since 2.2.0, the routes of a network's admins. */
const MANAGEMENT = AUTHED.filter((r) => r.admin || r.manage);

let hub: SecurityHub;
let admin: string;
const tokens = {} as Record<Member, string>;
const userIds = {} as Record<Member, string>;
const groups = {} as Record<(typeof GROUPS)[number], string>;
const devices = {} as Record<Key, string>;
const commands = {} as Record<Key, string>;
let adminIds: Record<string, string>;
let cells = 0;

async function call(token: string, r: RouteDef, path: string, body?: unknown) {
  const res = await hub.inject({
    method: r.method,
    url: path,
    headers: { authorization: `Bearer ${token}` },
    ...(body !== undefined ? { payload: body as object } : {}),
    remoteAddress: freshIp(),
  });
  cells++;
  return { status: res.statusCode, body: res.body ? (res.json() as unknown) : undefined };
}
const send = async (method: string, url: string, body: unknown, status: number) => {
  const res = await hub.inject({
    method: method as 'POST',
    url: `${API_PREFIX}${url}`,
    headers: { authorization: `Bearer ${admin}` },
    ...(body !== undefined ? { payload: body as object } : {}),
  });
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(status);
  return res.body ? (res.json() as unknown) : undefined;
};
/** The error without the parts that differ by request, with the id blanked. */
const errorShape = (body: unknown, id: string) => {
  const { requestId: _r, ...error } = (body as { error: Record<string, unknown> }).error;
  return JSON.stringify(error).replaceAll(id, '<id>');
};

beforeAll(async () => {
  hub = await startSecurityHub();
  admin = await hub.login('android');
  // A new hub's "Everyone" shares every device group (D4): narrowed here to test single grants.
  const listed = await call(admin, def('listUserGroups'), `${API_PREFIX}/user-groups`);
  for (const g of UserGroupList.parse(listed.body).items)
    await send('DELETE', `/user-groups/${g.id}`, undefined, 204);
  adminIds = (await createFixtures(hub, admin)).byKind;
  for (const g of GROUPS)
    groups[g] = Group.parse(await send('POST', '/groups', { name: `Room ${g}` }, 201)).id;
  for (const k of DEVICES) {
    devices[k] = Device.parse(
      await send(
        'POST',
        '/devices',
        {
          name: `Lamp ${k}`,
          type: 'light',
          connection: 'simulator',
          capabilities: [{ name: 'power', type: 'boolean', writable: true }],
          adapterConfig: { tickMs: 0, latencyMs: 1 },
          ...(k !== 'U' ? { groupIds: [groups[k]] } : {}),
        },
        201,
      ),
    ).id;
  }
  await quiet(hub, admin);
  for (const k of DEVICES)
    commands[k] = CommandRecord.parse(
      await send(
        'POST',
        `/devices/${devices[k]}/commands`,
        { type: 'toggle', capability: 'power' },
        200,
      ),
    ).id;

  for (const m of MEMBERS) {
    const password = randomBytes(12).toString('base64url');
    userIds[m] = User.parse(
      await send('POST', '/users', { username: m, password, role: 'member' }, 201),
    ).id;
    const res = await hub.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      remoteAddress: freshIp(),
      payload: { username: m, password, clientType: 'android' },
    });
    tokens[m] = LoginResponse.parse(res.json()).token!;
  }
  for (const g of ['A', 'B'] as const)
    UserGroup.parse(
      await send(
        'POST',
        '/user-groups',
        {
          name: `Users ${g}`,
          userIds: MEMBERS.filter((m) => GRANTS[m].includes(g)).map((m) => userIds[m]),
          deviceGroupIds: [groups[g]],
        },
        201,
      ),
    );
});
afterAll(async () => {
  console.warn(`access matrix: ${cells} requests over ${AUTHED.length} routes`);
  await hub.close();
});

describe('access matrix (ADR-0015)', () => {
  it('classifies every authenticated route', () => {
    const classified = [
      ...MANAGEMENT.map((r) => r.operationId),
      ...OWN_ACCOUNT,
      ...BY_DEVICE,
      ...BY_GROUP,
      ...LISTS,
      ...BY_CODE,
    ];
    expect(AUTHED.map((r) => r.operationId).sort()).toEqual(classified.sort());
  });

  it('a member without a hub code cannot create a network', async () => {
    const before = await fingerprint(hub, admin);
    for (const m of MEMBERS) {
      const res = await call(tokens[m], def('createNetwork'), `${API_PREFIX}/networks`, {
        name: 'x',
      });
      expect(res.status, m).toBe(403);
    }
    expect(await fingerprint(hub, admin)).toBe(before);
  });

  it('management routes answer 403 to every member and change nothing', async () => {
    const before = await fingerprint(hub, admin);
    for (const m of MEMBERS)
      for (const r of MANAGEMENT) {
        const ids = { ...adminIds, group: groups.A, device: devices.A, user: userIds.inNone };
        // Twice: with no body and with a body naming real things the member can see.
        for (const body of [undefined, { name: 'x', deviceIds: [devices.A], userIds: [] }]) {
          if (body && !r.body) continue;
          const res = await call(tokens[m], r, concretePath(r, ids), body);
          expect(res.status, `${m} ${r.operationId}`).toBe(403);
        }
      }
    await quiet(hub, admin);
    expect(await fingerprint(hub, admin)).toBe(before);
  });

  it('routes about one device answer 404 for hidden ones, exactly like unknown ids', async () => {
    const unknownDevice = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0009';
    const unknownCommand = 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0009';
    for (const m of MEMBERS)
      for (const op of BY_DEVICE) {
        const r = def(op);
        const isCommand = op === 'getCommand';
        const path = (k: Key) => concretePath(r, { device: devices[k], command: commands[k] });
        const body = op === 'executeCommand' ? { type: 'toggle', capability: 'power' } : undefined;
        const unknownId = isCommand ? unknownCommand : unknownDevice;
        const unknown = await call(
          tokens[m],
          r,
          concretePath(r, { device: unknownDevice, command: unknownCommand }),
          body,
        );
        expect(unknown.status, `${m} ${op} unknown`).toBe(404);
        for (const k of DEVICES) {
          const res = await call(tokens[m], r, path(k), body);
          const label = `${m} ${op} device ${k}`;
          if (GRANTS[m].includes(k)) {
            expect([200, 202], label).toContain(res.status);
          } else {
            expect(res.status, label).toBe(404);
            const id = isCommand ? commands[k] : devices[k];
            expect(errorShape(res.body, id), label).toBe(errorShape(unknown.body, unknownId));
          }
        }
      }
  });

  it('a hidden device gets no command, also not by idempotency key', async () => {
    const r = def('executeCommand');
    const body = { type: 'toggle', capability: 'power', idempotencyKey: 'matrix-key-1' };
    expect((await call(admin, r, concretePath(r, { device: devices.C }), body)).status).toBe(200);
    await quiet(hub, admin);
    const before = await fingerprint(hub, admin);
    expect((await call(tokens.inA, r, concretePath(r, { device: devices.C }), body)).status).toBe(
      404,
    );
    expect(await fingerprint(hub, admin)).toBe(before);
  });

  it('group actions work only on granted groups', async () => {
    const r = def('executeGroupCommand');
    for (const m of MEMBERS)
      for (const g of GROUPS) {
        const res = await call(tokens[m], r, concretePath(r, { group: groups[g] }), {
          capability: 'power',
          value: true,
        });
        expect(res.status, `${m} group ${g}`).toBe(GRANTS[m].includes(g) ? 202 : 404);
      }
  });

  it('lists hold exactly what each member was granted', async () => {
    for (const m of MEMBERS) {
      const visible = GRANTS[m].map((k) => devices[k]).sort();
      const granted = GRANTS[m].map((k) => groups[k as 'A']).sort();
      const get = async (path: string, op: string) => {
        const res = await call(tokens[m], def(op), `${API_PREFIX}${path}`);
        expect(res.status, `${m} ${path}`).toBe(200);
        return res.body;
      };
      const list = DeviceListResponse.parse(await get('/devices?include=state', 'listDevices'));
      expect(list.items.map((d) => d.id).sort()).toEqual(visible);
      for (const g of GROUPS) {
        const byGroup = DeviceListResponse.parse(
          await get(`/devices?groupId=${groups[g]}`, 'listDevices'),
        );
        expect(byGroup.items.length, `${m} filter ${g}`).toBe(GRANTS[m].includes(g) ? 1 : 0);
      }
      expect(
        GroupListResponse.parse(await get('/groups', 'listGroups'))
          .items.map((g) => g.id)
          .sort(),
      ).toEqual(granted);

      const events = EventPage.parse(await get('/events?limit=200', 'listEvents')).items;
      const seen = [...new Set(events.map((e) => e.deviceId))].sort();
      expect(seen, `${m} events`).toEqual(visible);
      for (const k of DEVICES) {
        const one = EventPage.parse(await get(`/events?deviceId=${devices[k]}`, 'listEvents'));
        expect(one.items.length > 0, `${m} events of ${k}`).toBe(GRANTS[m].includes(k));
      }
      for (const g of GROUPS) {
        const one = EventPage.parse(await get(`/events?groupId=${groups[g]}`, 'listEvents'));
        expect(one.items.length > 0, `${m} events of group ${g}`).toBe(GRANTS[m].includes(g));
      }
      const hub_ = EventPage.parse(await get('/events?type=server.started', 'listEvents'));
      expect(hub_.items).toEqual([]);

      const me = MeResponse.parse(
        (await call(tokens[m], def('getMe'), `${API_PREFIX}/auth/me`)).body,
      );
      expect(me.access).toEqual({
        admin: false,
        deviceGroupIds: granted,
        networks: [
          { id: 'net_00000000000000000000000001', name: 'Home', role: 'member', status: 'active' },
        ],
      });
    }
  });

  it('the admin sees and manages everything', async () => {
    const list = DeviceListResponse.parse(await hub.get(admin, '/devices'));
    for (const k of DEVICES) expect(list.items.map((d) => d.id)).toContain(devices[k]);
    const me = MeResponse.parse(await hub.get(admin, '/auth/me'));
    expect(me.access!.admin).toBe(true);
    for (const g of GROUPS) expect(me.access!.deviceGroupIds).toContain(groups[g]);
    CandidateListResponse.parse(await hub.get(admin, '/discovery/candidates'));
  });

  it('own-account routes stay open to members', async () => {
    for (const m of MEMBERS)
      for (const op of OWN_ACCOUNT.filter((o) => !['logout', 'changePassword'].includes(o))) {
        const r = def(op);
        const res = await call(tokens[m], r, concretePath(r), r.body ? {} : undefined);
        expect([401, 403], `${m} ${op}`).not.toContain(res.status);
      }
  });

  it('hides ids of groups that were not granted from move events', async () => {
    await send('POST', `/groups/${groups.A}/members`, { deviceIds: [devices.C] }, 200);
    const res = await call(
      tokens.inA,
      def('listEvents'),
      `${API_PREFIX}/events?deviceId=${devices.C}&type=device.moved`,
    );
    const moves = EventPage.parse(res.body).items;
    expect(moves.map((e) => e.payload)).toContainEqual({ toGroupId: groups.A });
    expect(JSON.stringify(moves)).not.toContain(groups.C);
    await send('POST', `/groups/${groups.C}/members`, { deviceIds: [devices.C] }, 200);
  });

  it('user-group routes validate ids, names and grants', async () => {
    const unknown = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0009';
    await send('POST', '/user-groups', { name: 'Users A' }, 409);
    await send('POST', '/user-groups', { name: 'Bad', userIds: [unknown] }, 400);
    const g = UserGroup.parse(await send('POST', '/user-groups', { name: 'Temp' }, 201));
    await send('PATCH', `/user-groups/${g.id}`, { name: 'Users B' }, 409);
    await send('PATCH', `/user-groups/${g.id}`, { description: 'd' }, 200);
    await send('PUT', `/user-groups/${g.id}/members`, { userIds: [unknown] }, 400);
    await send(
      'PUT',
      `/user-groups/${g.id}/grants`,
      { deviceGroupIds: ['grp_01JF8Z3W5Q9V2K7M4N6P8R0009'] },
      400,
    );
    await send('PUT', `/user-groups/${g.id}/members`, { userIds: [userIds.inNone] }, 200);
    await send('PUT', `/user-groups/${g.id}/grants`, { deviceGroupIds: [groups.C] }, 200);
    const list = () =>
      call(tokens.inNone, def('listDevices'), `${API_PREFIX}/devices`).then((r) =>
        DeviceListResponse.parse(r.body).items.map((d) => d.id),
      );
    expect(await list()).toEqual([devices.C]);
    await send('DELETE', `/user-groups/${g.id}`, {}, 204);
    expect(await list()).toEqual([]);
    await send('DELETE', `/user-groups/${g.id}`, {}, 404);
  });
});
