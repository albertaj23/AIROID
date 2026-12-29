/**
 * Two-network access matrix (contract 2.2.0; risks N1, N3, N4): every authenticated route of the
 * contract against objects of another network, for every kind of account. A route that is not
 * classified here fails the coverage check.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  CandidateListResponse,
  CommandPage,
  CommandRecord,
  Device,
  DeviceListResponse,
  EventPage,
  GroupListResponse,
  HubNetworkList,
  MeResponse,
  NetworkList,
  ROUTES,
  UserGroupList,
  type RouteDef,
} from '@nexus/contracts';
import { concretePath, protectedRoutes } from '../../../../harness/src/security/routes.js';
import { quiet } from './setup.js';
import {
  ACTORS,
  errorShape,
  lamp,
  startWorld,
  type Actor,
  type Side,
  type World,
} from './networks-setup.js';

const UNKNOWN = {
  device: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0009',
  group: 'grp_01JF8Z3W5Q9V2K7M4N6P8R0009',
  userGroup: 'ugr_01JF8Z3W5Q9V2K7M4N6P8R0009',
  network: 'net_01JF8Z3W5Q9V2K7M4N6P8R0009',
  user: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0009',
  command: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0009',
  candidate: 'cand_01JF8Z3W5Q9V2K7M4N6P8R0009',
  bridge: 'brg_01JF8Z3W5Q9V2K7M4N6P8R0009',
};
type Kind = keyof typeof UNKNOWN;

const AUTHED = protectedRoutes();
const def = (op: string) => ROUTES.find((r) => r.operationId === op)!;
const rel = (r: RouteDef, ids: Record<string, string> = {}) =>
  concretePath(r, ids).slice(API_PREFIX.length);

const HUB = AUTHED.filter((r) => r.admin);
const MANAGE = AUTHED.filter((r) => r.manage === 'network');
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
];
const BY_DEVICE = [
  'getDevice',
  'getDeviceState',
  'executeCommand',
  'listDeviceCommands',
  'getCommand',
];
const BY_GROUP = ['executeGroupCommand'];
const LISTS = ['listDevices', 'listGroups', 'listEvents', 'listNetworks'];
const MEMBERSHIP = ['removeNetworkMember'];
/** Open to every account, and good for nothing without a valid code (2.3.0). */
const BY_CODE = ['createNetwork', 'previewJoinCode', 'joinNetwork'];

/** Who administers what (both: A only; owner: Home only). */
const ADMINS: Partial<Record<Actor, 'Home' | Side>> = {
  owner: 'Home',
  aAdmin: 'A',
  bAdmin: 'B',
  both: 'A',
};
const NON_ADMINS = ACTORS.filter((a) => !ADMINS[a]);
/** Devices each account sees: [network, keys]. */
const SEES: Record<Actor, [Side, ('1' | '2' | 'U')[]][]> = {
  owner: [],
  aAdmin: [['A', ['1', '2', 'U']]],
  bAdmin: [['B', ['1', '2', 'U']]],
  aMember: [['A', ['1']]],
  bMember: [['B', ['1']]],
  pending: [],
  nobody: [],
  both: [
    ['A', ['1', '2', 'U']],
    ['B', ['1']],
  ],
};

let w: World;

/**
 * Every management route that names an object, aimed at network `s`: which object each path
 * parameter takes, and a body that would be accepted from an admin of `s`.
 */
function targeted(s: Side): Record<string, { ids: Partial<Record<Kind, Kind>>; body?: unknown }> {
  const o = w.side[s];
  const device = { ids: { device: 'device' as const } };
  const group = { ids: { group: 'group' as const } };
  const userGroup = { ids: { userGroup: 'userGroup' as const } };
  const network = { ids: { network: 'network' as const } };
  return {
    rotateUdpDeviceKey: device,
    revokeUdpDeviceKey: device,
    updateDevice: { ...device, body: { name: 'Taken over' } },
    deleteDevice: device,
    setSimulatorConnectivity: { ...device, body: { online: false } },
    updateGroup: { ...group, body: { name: 'Taken over' } },
    deleteGroup: group,
    setGroupMembers: { ...group, body: { deviceIds: [] } },
    addGroupMembers: { ...group, body: { deviceIds: [o.devices.U] } },
    removeGroupMember: { ids: { group: 'group', device: 'device' } },
    updateUserGroup: { ...userGroup, body: { name: 'Taken over' } },
    deleteUserGroup: userGroup,
    setUserGroupMembers: { ...userGroup, body: { userIds: [] } },
    setUserGroupGrants: { ...userGroup, body: { deviceGroupIds: [] } },
    updateNetwork: { ...network, body: { name: 'Taken over' } },
    deleteNetwork: { ...network, body: { name: `Net ${s}` } },
    listNetworkMembers: network,
    getJoinCode: network,
    createJoinCode: { ...network, body: {} },
    revokeJoinCode: network,
    listBridges: network,
    createBridge: { ...network, body: { name: 'Taken over' } },
    revokeBridge: { ids: { network: 'network', bridge: 'bridge' } },
    updateNetworkMember: {
      ids: { network: 'network', user: 'user' },
      body: { role: 'member' },
    },
  };
}
/** Candidates are hub-wide: every network admin may act on them. */
const HUB_WIDE = ['approveCandidate', 'rejectCandidate'];
const NO_OBJECT = [
  'provisionUdpDevice',
  'createDevice',
  'createGroup',
  'createUserGroup',
  'scanDiscovery',
  'listCandidates',
  'listUserGroups',
];

const objectIds = (s: Side, device: '1' | '2' | 'U' = '1'): Record<Kind, string> => ({
  ...UNKNOWN,
  device: w.side[s].devices[device],
  command: w.side[s].commands[device],
  group: w.side[s].groups[device === '2' ? '2' : '1'],
  userGroup: w.side[s].userGroup,
  network: w.side[s].id,
  user: w.users[s === 'A' ? 'aMember' : 'bMember'],
});
const idsFor = (r: RouteDef, ids: Record<Kind, string>) => rel(r, ids);

beforeAll(async () => {
  w = await startWorld();
}, 60_000);
afterAll(async () => {
  await w.hub.close();
});

describe('two-network access matrix', () => {
  it('classifies every authenticated route', () => {
    const classified = [
      ...HUB.map((r) => r.operationId),
      ...MANAGE.map((r) => r.operationId),
      ...OWN_ACCOUNT,
      ...BY_DEVICE,
      ...BY_GROUP,
      ...LISTS,
      ...MEMBERSHIP,
      ...BY_CODE,
    ];
    expect(AUTHED.map((r) => r.operationId).sort()).toEqual(classified.sort());
    // Every management route is exercised one way or another.
    expect(MANAGE.map((r) => r.operationId).sort()).toEqual(
      [...Object.keys(targeted('A')), ...HUB_WIDE, ...NO_OBJECT].sort(),
    );
  });

  it('[NFR-SEC-01] account and hub routes are 403 for everyone but the hub owner', async () => {
    const before = await w.snapshot();
    for (const actor of ACTORS.filter((a) => a !== 'owner'))
      for (const r of HUB) {
        const res = await w.call(actor, r.method, rel(r, { network: w.side.A.id }), {
          name: 'x',
          userId: w.users[actor],
        });
        expect(res.status, `${actor} ${r.operationId}`).toBe(403);
      }
    // Without a hub code, creating a network is still the hub owner's alone.
    for (const actor of ACTORS.filter((a) => a !== 'owner'))
      expect((await w.call(actor, 'POST', '/networks', { name: 'x' })).status, actor).toBe(403);
    expect(await w.snapshot()).toBe(before);
  });

  it('[NFR-SEC-01] management is 403 for accounts that administer no network', async () => {
    const before = await w.snapshot();
    for (const actor of NON_ADMINS)
      for (const r of MANAGE)
        for (const s of ['A', 'B'] as const) {
          const body = targeted(s)[r.operationId]?.body;
          const res = await w.call(actor, r.method, idsFor(r, objectIds(s)), body);
          expect(res.status, `${actor} ${r.operationId} ${s}`).toBe(403);
        }
    expect(await w.snapshot()).toBe(before);
  });

  it('[NFR-SEC-01] another network’s objects answer 404 exactly like unknown ids', async () => {
    const before = await w.snapshot();
    const cases: [Actor, Side, '1' | '2'][] = [
      ['aAdmin', 'B', '1'],
      ['aAdmin', 'B', '2'],
      ['bAdmin', 'A', '1'],
      ['owner', 'A', '1'],
      ['owner', 'B', '1'],
    ];
    for (const [actor, s, k] of cases)
      for (const [op, t] of Object.entries(targeted(s))) {
        const r = def(op);
        const real = objectIds(s, k);
        const res = await w.call(actor, r.method, idsFor(r, real), t.body);
        const unknown = await w.call(actor, r.method, idsFor(r, UNKNOWN), t.body);
        const label = `${actor} ${op} of ${s}${k}`;
        expect(res.status, label).toBe(404);
        expect(unknown.status, `${label} unknown`).toBe(404);
        const param = (['network', 'group', 'userGroup', 'device'] as const).find((p) => t.ids[p])!;
        expect(errorShape(res.body, real[param]), label).toBe(
          errorShape(unknown.body, UNKNOWN[param]),
        );
      }
    expect(await w.snapshot()).toBe(before);
  });

  it('[ADR-0015] admin of A who is a member of B: seen means 403, unseen means 404', async () => {
    const before = await w.snapshot();
    const b = targeted('B');
    const seen = [
      'rotateUdpDeviceKey',
      'revokeUdpDeviceKey',
      'updateDevice',
      'deleteDevice',
      'setSimulatorConnectivity',
      'updateGroup',
      'deleteGroup',
      'setGroupMembers',
      'addGroupMembers',
      'removeGroupMember',
      'updateNetwork',
      'deleteNetwork',
      'listNetworkMembers',
      'updateNetworkMember',
      'getJoinCode',
      'createJoinCode',
      'revokeJoinCode',
      'listBridges',
      'createBridge',
      'revokeBridge',
    ];
    for (const op of seen) {
      const res = await w.call(
        'both',
        def(op).method,
        idsFor(def(op), objectIds('B')),
        b[op]!.body,
      );
      expect(res.status, op).toBe(403);
    }
    for (const op of [
      'updateUserGroup',
      'deleteUserGroup',
      'setUserGroupMembers',
      'setUserGroupGrants',
    ]) {
      const res = await w.call(
        'both',
        def(op).method,
        idsFor(def(op), objectIds('B')),
        b[op]!.body,
      );
      expect(res.status, op).toBe(404);
    }
    // Not granted to them in B: invisible.
    for (const op of ['updateDevice', 'updateGroup']) {
      const res = await w.call(
        'both',
        def(op).method,
        idsFor(def(op), objectIds('B', '2')),
        b[op]!.body,
      );
      expect(res.status, `${op} B2`).toBe(404);
    }
    expect(await w.snapshot()).toBe(before);
  });

  it('[NFR-SEC-01] devices: only what the account sees; hidden ones are like unknown', async () => {
    const before = await w.snapshot();
    for (const actor of ACTORS)
      for (const s of ['A', 'B'] as const)
        for (const k of ['1', '2', 'U'] as const) {
          const visible = SEES[actor].some(([n, keys]) => n === s && keys.includes(k));
          for (const op of BY_DEVICE) {
            // Commands are sent separately below, so reads stay reads.
            if (op === 'executeCommand' && visible) continue;
            const r = def(op);
            const body =
              op === 'executeCommand' ? { type: 'toggle', capability: 'power' } : undefined;
            const res = await w.call(actor, r.method, idsFor(r, objectIds(s, k)), body);
            const label = `${actor} ${op} ${s}${k}`;
            expect(res.status, label).toBe(visible ? 200 : 404);
            if (!visible) {
              const unknown = await w.call(actor, r.method, idsFor(r, UNKNOWN), body);
              const [real, not] =
                op === 'getCommand'
                  ? [w.side[s].commands[k], UNKNOWN.command]
                  : [w.side[s].devices[k], UNKNOWN.device];
              expect(errorShape(res.body, real), label).toBe(errorShape(unknown.body, not));
            }
          }
        }
    expect(await w.snapshot()).toBe(before);
    for (const actor of ACTORS)
      for (const [s, keys] of SEES[actor])
        for (const k of keys) {
          const res = await w.call(actor, 'POST', `/devices/${w.side[s].devices[k]}/commands`, {
            type: 'toggle',
            capability: 'power',
          });
          expect([200, 202], `${actor} command ${s}${k}`).toContain(res.status);
        }
  });

  it('[FR-DEV-07] group actions work only on visible groups', async () => {
    for (const actor of ACTORS)
      for (const s of ['A', 'B'] as const)
        for (const k of ['1', '2'] as const) {
          const res = await w.call(actor, 'POST', `/groups/${w.side[s].groups[k]}/commands`, {
            capability: 'power',
            value: true,
          });
          const visible = SEES[actor].some(([n, keys]) => n === s && keys.includes(k));
          expect(res.status, `${actor} group ${s}${k}`).toBe(visible ? 202 : 404);
        }
    await quiet(w.hub, w.tokens.aAdmin);
  });

  it('[ADR-0015] lists, events and /auth/me cover exactly the caller’s networks', async () => {
    for (const actor of ACTORS) {
      const visible = SEES[actor].flatMap(([s, keys]) => keys.map((k) => w.side[s].devices[k]));
      const groups = SEES[actor].flatMap(([s, keys]) =>
        keys.filter((k) => k !== 'U').map((k) => w.side[s].groups[k as '1']),
      );
      const get = async (url: string) => {
        const res = await w.call(actor, 'GET', url);
        expect(res.status, `${actor} ${url}`).toBe(200);
        return res.body;
      };
      const inAorB = (id: string) =>
        (['A', 'B'] as const).some((s) => Object.values(w.side[s].devices).includes(id));
      const list = DeviceListResponse.parse(await get('/devices?include=state')).items;
      expect(
        list
          .map((d) => d.id)
          .filter(inAorB)
          .sort(),
        actor,
      ).toEqual([...visible].sort());
      expect(list.length, `${actor} Home devices`).toBe(visible.length);
      const gl = GroupListResponse.parse(await get('/groups')).items.map((g) => g.id);
      expect(gl.sort(), actor).toEqual([...groups].sort());

      const me = MeResponse.parse(await get('/auth/me'));
      expect(me.access!.admin, actor).toBe(ADMINS[actor] !== undefined);
      expect([...me.access!.deviceGroupIds].sort(), actor).toEqual([...groups].sort());

      const events = EventPage.parse(await get('/events?limit=200')).items;
      for (const s of ['A', 'B'] as const) {
        const all = SEES[actor].some(([n, keys]) => n === s && keys.length === 3);
        const mine = events.filter((e) => Object.values(w.side[s].devices).includes(e.deviceId!));
        const seen = [...new Set(mine.map((e) => e.deviceId!))].sort();
        const expected = [
          ...visible.filter((d) => Object.values(w.side[s].devices).includes(d)),
          // A network's admins keep the history of its removed devices.
          ...(all ? [w.side[s].devices.G] : []),
        ].sort();
        expect(seen, `${actor} events of ${s}`).toEqual(expected);
        const filtered = EventPage.parse(
          await get(`/events?limit=200&networkId=${w.side[s].id}`),
        ).items;
        expect(filtered.length > 0, `${actor} networkId ${s}`).toBe(expected.length > 0);
        for (const k of ['1', '2', 'U'] as const) {
          const one = EventPage.parse(await get(`/events?deviceId=${w.side[s].devices[k]}`)).items;
          expect(one.length > 0, `${actor} events of ${s}${k}`).toBe(
            visible.includes(w.side[s].devices[k]),
          );
        }
      }
      // Events of no network are for the hub owner.
      const hubEvents = EventPage.parse(await get('/events?type=server.started')).items;
      expect(hubEvents.length > 0, `${actor} hub events`).toBe(actor === 'owner');
    }
  });

  it('[FR-CMD-05] the history of a removed device stays with its network', async () => {
    for (const actor of ACTORS)
      for (const s of ['A', 'B'] as const) {
        const allowed = SEES[actor].some(([n, keys]) => n === s && keys.length === 3);
        const list = await w.call(actor, 'GET', `/devices/${w.side[s].devices.G}/commands`);
        const one = await w.call(actor, 'GET', `/commands/${w.side[s].commands.G}`);
        expect([list.status, one.status], `${actor} ${s}`).toEqual(
          allowed ? [200, 200] : [404, 404],
        );
        if (allowed) expect(CommandPage.parse(list.body).items).toHaveLength(1);
      }
  });

  it('[FR-CMD-04] idempotency keys do not cross networks', async () => {
    const body = { type: 'toggle', capability: 'power', idempotencyKey: 'two-networks-1' };
    const post = (actor: Actor, device: string) =>
      w.call(actor, 'POST', `/devices/${device}/commands`, body);
    const a = CommandRecord.parse((await post('aAdmin', w.side.A.devices['1'])).body);
    await quiet(w.hub, w.tokens.aAdmin);
    const before = await w.snapshot();
    for (const actor of ['bAdmin', 'bMember', 'owner', 'pending', 'nobody'] as const)
      expect((await post(actor, w.side.A.devices['1'])).status, actor).toBe(404);
    expect(await w.snapshot()).toBe(before);
    const b = CommandRecord.parse((await post('bAdmin', w.side.B.devices['1'])).body);
    expect(b.id).not.toBe(a.id);
    expect(b.deviceId).toBe(w.side.B.devices['1']);
    await quiet(w.hub, w.tokens.bAdmin);
    expect(CommandRecord.parse((await post('aMember', w.side.A.devices['1'])).body).id).toBe(a.id);
  });

  it('[ADR-0015] user groups and networks are listed to the right accounts', async () => {
    for (const actor of ['aAdmin', 'both'] as const) {
      const ugs = UserGroupList.parse((await w.call(actor, 'GET', '/user-groups')).body).items;
      expect(ugs.map((u) => u.id)).toEqual([w.side.A.userGroup]);
    }
    const nets = async (actor: Actor) =>
      NetworkList.parse((await w.call(actor, 'GET', '/networks')).body).items.map(
        (n) => `${n.name}:${n.role}:${n.status}`,
      );
    expect(await nets('owner')).toEqual(['Home:admin:active']);
    expect(await nets('aAdmin')).toEqual(['Net A:admin:active']);
    expect(await nets('both')).toEqual(['Net A:admin:active', 'Net B:member:active']);
    expect(await nets('pending')).toEqual(['Net A:member:pending']);
    expect(await nets('nobody')).toEqual([]);
  });

  it('[ADR-0015] the hub owner lists every network by name and count, never its devices', async () => {
    const res = await w.call('owner', 'GET', '/hub/networks');
    const items = HubNetworkList.parse(res.body).items;
    const a = items.find((n) => n.id === w.side.A.id)!;
    expect(a).toMatchObject({ name: 'Net A', deviceCount: 3, memberCount: 3 });
    expect(a.admins.map((x) => x.username).sort()).toEqual(['aAdmin', 'both']);
    for (const d of Object.values(w.side.A.devices))
      expect(JSON.stringify(res.body)).not.toContain(d);
  });

  it('[NFR-SEC-01] N3: an id in a request body must belong to the target network', async () => {
    const A = w.side.A;
    const B = w.side.B;
    const scan = CandidateListResponse.parse(
      (await w.call('aAdmin', 'POST', '/discovery/scan', {})).body,
    );
    const candidate = scan.items.find((c) => c.status === 'pending')!.id;
    const before = await w.snapshot();
    type Case = [string, string, string, (x: string) => unknown, string, string];
    /** [label, method, url, body with the id, foreign id, unknown id] */
    const cases: Case[] = [
      [
        'createDevice.groupIds',
        'POST',
        '/devices',
        (x) => lamp('x', { groupIds: [x] }),
        B.groups['1'],
        UNKNOWN.group,
      ],
      [
        'updateDevice.groupIds',
        'PATCH',
        `/devices/${A.devices.U}`,
        (x) => ({ groupIds: [x] }),
        B.groups['1'],
        UNKNOWN.group,
      ],
      [
        'createGroup.deviceIds',
        'POST',
        '/groups',
        (x) => ({ name: 'x', deviceIds: [x] }),
        B.devices.U,
        UNKNOWN.device,
      ],
      [
        'setGroupMembers.deviceIds',
        'PUT',
        `/groups/${A.groups['1']}/members`,
        (x) => ({ deviceIds: [A.devices['1'], x] }),
        B.devices.U,
        UNKNOWN.device,
      ],
      [
        'addGroupMembers.deviceIds',
        'POST',
        `/groups/${A.groups['1']}/members`,
        (x) => ({ deviceIds: [x] }),
        B.devices['1'],
        UNKNOWN.device,
      ],
      [
        'createUserGroup.userIds',
        'POST',
        '/user-groups',
        (x) => ({ name: 'x', userIds: [x] }),
        w.users.bMember,
        UNKNOWN.user,
      ],
      [
        'createUserGroup.deviceGroupIds',
        'POST',
        '/user-groups',
        (x) => ({ name: 'x', deviceGroupIds: [x] }),
        B.groups['1'],
        UNKNOWN.group,
      ],
      [
        'setUserGroupMembers.userIds',
        'PUT',
        `/user-groups/${A.userGroup}/members`,
        (x) => ({ userIds: [x] }),
        w.users.bMember,
        UNKNOWN.user,
      ],
      [
        'setUserGroupGrants.deviceGroupIds',
        'PUT',
        `/user-groups/${A.userGroup}/grants`,
        (x) => ({ deviceGroupIds: [x] }),
        B.groups['1'],
        UNKNOWN.group,
      ],
      [
        'approveCandidate.groupIds',
        'POST',
        `/discovery/candidates/${candidate}/approve`,
        (x) => ({ groupIds: [x] }),
        B.groups['1'],
        UNKNOWN.group,
      ],
      ...(
        [
          ['createDevice', '/devices', (x: string) => lamp('x', { networkId: x })],
          [
            'provisionUdpDevice',
            '/devices/udp/provision',
            (x: string) => ({ name: 'x', type: 'light', via: 'direct', networkId: x }),
          ],
          ['createGroup', '/groups', (x: string) => ({ name: 'x', networkId: x })],
          ['createUserGroup', '/user-groups', (x: string) => ({ name: 'x', networkId: x })],
          [
            'approveCandidate',
            `/discovery/candidates/${candidate}/approve`,
            (x: string) => ({ networkId: x }),
          ],
        ] as const
      ).map(([op, url, body]): Case => [
        `${op}.networkId`,
        'POST',
        url,
        body,
        B.id,
        UNKNOWN.network,
      ]),
    ];
    for (const [label, method, url, body, foreign, unknown] of cases) {
      const a = await w.call('aAdmin', method, url, body(foreign));
      const b = await w.call('aAdmin', method, url, body(unknown));
      expect(a.status, label).toBe(400);
      expect(b.status, `${label} unknown`).toBe(400);
      expect(errorShape(a.body, foreign), label).toBe(errorShape(b.body, unknown));
    }
    // Path ids that are not in the target object's network.
    for (const [label, method, url, body, foreign, unknown] of [
      [
        'removeGroupMember.deviceId',
        'DELETE',
        (x: string) => `/groups/${A.groups['1']}/members/${x}`,
        undefined,
        B.devices['1'],
        UNKNOWN.device,
      ],
      [
        'updateNetworkMember.userId',
        'PATCH',
        (x: string) => `/networks/${A.id}/members/${x}`,
        { role: 'admin' },
        w.users.bMember,
        UNKNOWN.user,
      ],
      [
        'removeNetworkMember.userId',
        'DELETE',
        (x: string) => `/networks/${A.id}/members/${x}`,
        undefined,
        w.users.bMember,
        UNKNOWN.user,
      ],
    ] as const) {
      const a = await w.call('aAdmin', method, url(foreign), body);
      const b = await w.call('aAdmin', method, url(unknown), body);
      expect([a.status, b.status], label).toEqual([404, 404]);
      expect(errorShape(a.body, foreign), label).toBe(errorShape(b.body, unknown));
    }
    // The hub owner cannot put an account into a network they do not administer.
    const invite = (networkId: string) =>
      w.call('owner', 'POST', '/users', {
        username: 'intruder',
        password: 'long-enough-password-1',
        role: 'member',
        networkId,
      });
    const a = await invite(A.id);
    const b = await invite(UNKNOWN.network);
    expect([a.status, b.status]).toEqual([400, 400]);
    expect(errorShape(a.body, A.id)).toBe(errorShape(b.body, UNKNOWN.network));
    expect(await w.snapshot()).toBe(before);
    await w.send('aAdmin', 'POST', `/discovery/candidates/${candidate}/reject`, undefined, 204);
  });

  it('[ADR-0015] server info shows UDP details to network admins only', async () => {
    for (const actor of NON_ADMINS) {
      const res = await w.call(actor, 'GET', '/server/info');
      expect((res.body as { udp?: unknown }).udp, actor).toBeUndefined();
    }
  });

  it('[ADR-0015] a device made by a network admin is in their network only', async () => {
    const d = Device.parse(await w.send('aAdmin', 'POST', '/devices', lamp('Mine')));
    expect(d.networkId).toBe(w.side.A.id);
    expect((await w.call('bAdmin', 'GET', `/devices/${d.id}`)).status).toBe(404);
    expect((await w.call('owner', 'GET', `/devices/${d.id}`)).status).toBe(404);
    await w.send('aAdmin', 'DELETE', `/devices/${d.id}`);
  });
});
