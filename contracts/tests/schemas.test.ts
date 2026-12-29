import { describe, expect, it } from 'vitest';
import {
  Capability,
  CapabilityList,
  ClientMessage,
  CommandRequest,
  CreateDeviceRequest,
  Device,
  ERROR_HTTP_STATUS,
  ErrorCode,
  HealthResponse,
  LoginRequest,
  Metadata,
  ROUTES,
  errorStatusesFor,
  ServerMessage,
  UpdateDeviceRequest,
  idSchema,
  schemasById,
  Access,
} from '../src/index.js';

const DEV = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0T1A';
const TS = '2026-12-23T10:15:30.123Z';

describe('ids and primitives', () => {
  it('[FR-DEV-02] device ids are prefixed ULIDs', () => {
    expect(idSchema('device').safeParse(DEV).success).toBe(true);
    expect(idSchema('device').safeParse('device-001').success).toBe(false);
    expect(idSchema('device').safeParse('grp_01JF8Z3W5Q9V2K7M4N6P8R0T1A').success).toBe(false);
    // Crockford base32 excludes I, L, O, U
    expect(idSchema('device').safeParse('dev_01JF8Z3W5Q9V2K7M4N6P8R0TIL').success).toBe(false);
  });
  it('[NFR-SEC-03] metadata is bounded', () => {
    const big = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, i]));
    expect(Metadata.safeParse(big).success).toBe(false);
    expect(Metadata.safeParse({ room: 'bedroom', floor: 1, smart: true }).success).toBe(true);
  });
});

describe('capabilities (SRS §3.4)', () => {
  it('[FR-DEV-03] accepts the SRS example capabilities', () => {
    expect(
      CapabilityList.safeParse([
        { name: 'power', type: 'boolean', writable: true },
        { name: 'brightness', type: 'integer', min: 0, max: 100, writable: true },
      ]).success,
    ).toBe(true);
  });
  it('[NFR-SEC-03] rejects min > max, duplicate enum values, bad names, duplicate capability names', () => {
    expect(
      Capability.safeParse({ name: 'b', type: 'integer', min: 5, max: 1, writable: true }).success,
    ).toBe(false);
    expect(
      Capability.safeParse({ name: 'mode', type: 'enum', values: ['a', 'a'], writable: true })
        .success,
    ).toBe(false);
    expect(Capability.safeParse({ name: 'Power', type: 'boolean', writable: true }).success).toBe(
      false,
    );
    expect(
      CapabilityList.safeParse([
        { name: 'power', type: 'boolean', writable: true },
        { name: 'power', type: 'boolean', writable: false },
      ]).success,
    ).toBe(false);
  });
  it('[NFR-SEC-03] integer capabilities require integer bounds', () => {
    expect(
      Capability.safeParse({ name: 'x', type: 'integer', min: 0.5, max: 1, writable: true })
        .success,
    ).toBe(false);
  });
});

describe('device requests', () => {
  const create = {
    name: 'Bedroom Light',
    type: 'light',
    connection: 'simulator',
    capabilities: [{ name: 'power', type: 'boolean', writable: true }],
  };
  it('[FR-DEV-01] accepts a minimal registration', () => {
    expect(CreateDeviceRequest.safeParse(create).success).toBe(true);
  });
  it('[NFR-SEC-03] request bodies reject unknown keys', () => {
    expect(CreateDeviceRequest.safeParse({ ...create, admin: true }).success).toBe(false);
  });
  it('[FR-DEV-04] update needs at least one field and cannot change capabilities', () => {
    expect(UpdateDeviceRequest.safeParse({}).success).toBe(false);
    expect(UpdateDeviceRequest.safeParse({ name: 'Lamp' }).success).toBe(true);
    expect(UpdateDeviceRequest.safeParse({ capabilities: [] }).success).toBe(false);
  });
  it('response objects tolerate fields added by newer servers', () => {
    const d = {
      id: DEV,
      name: 'L',
      type: 'light',
      status: 'online',
      connection: 'simulator',
      capabilities: create.capabilities,
      metadata: {},
      adapterConfig: {},
      groupIds: [],
      rev: 1,
      createdAt: TS,
      updatedAt: TS,
      futureField: 1,
    };
    expect(Device.safeParse(d).success).toBe(true);
  });
});

describe('commands and auth', () => {
  it('[FR-CMD-01] set and toggle commands', () => {
    expect(
      CommandRequest.safeParse({ type: 'set', capability: 'brightness', value: 40 }).success,
    ).toBe(true);
    expect(CommandRequest.safeParse({ type: 'toggle', capability: 'power' }).success).toBe(true);
    expect(CommandRequest.safeParse({ type: 'blink', capability: 'power' }).success).toBe(false);
    expect(
      CommandRequest.safeParse({ type: 'toggle', capability: 'power', value: 1 }).success,
    ).toBe(false);
  });
  it('[FR-AUTH-01] login requires a client type', () => {
    expect(LoginRequest.safeParse({ username: 'admin', password: 'x' }).success).toBe(false);
    expect(
      LoginRequest.safeParse({ username: 'admin', password: 'x', clientType: 'android' }).success,
    ).toBe(true);
  });
  it('[FR-CMD-07] every error code has an HTTP status', () => {
    for (const code of ErrorCode.options)
      expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
  });
});

describe('realtime messages (ADR-0004)', () => {
  it('[FR-RT-02] server messages carry id, timestamp, seq and bootId', () => {
    const msg = {
      type: 'device:status',
      id: 'msg_1',
      ts: TS,
      seq: 3,
      bootId: 'boot_01JF8Z3W5Q9V2K7M4N6P8R0T1A',
      data: { deviceId: DEV, status: 'offline', version: 7 },
    };
    expect(ServerMessage.safeParse(msg).success).toBe(true);
    expect(ServerMessage.safeParse({ ...msg, seq: 0 }).success).toBe(false);
    const { bootId: _omit, ...noBoot } = msg;
    expect(ServerMessage.safeParse(noBoot).success).toBe(false);
  });
  it('[FR-RT-01] clients subscribe to all devices or a list', () => {
    expect(
      ClientMessage.safeParse({ type: 'client:subscribe', data: { scope: 'all' } }).success,
    ).toBe(true);
    expect(
      ClientMessage.safeParse({ type: 'client:subscribe', data: { scope: { deviceIds: [DEV] } } })
        .success,
    ).toBe(true);
    expect(
      ClientMessage.safeParse({ type: 'client:subscribe', data: { scope: { deviceIds: [] } } })
        .success,
    ).toBe(false);
  });
});

describe('route table', () => {
  it('[NFR-SEC-01] only health, sign-in, setup, sign-up, join, reset and the Google flow are public', () => {
    expect(
      ROUTES.filter((r) => !r.auth)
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
  });
  it('[ADR-0008][ADR-0015] account and hub management is for the hub owner and documents 403', () => {
    const admin = ROUTES.filter((r) => r.admin).map((r) => r.operationId);
    expect(admin.sort()).toEqual(
      [
        'createUser',
        'deleteUser',
        'listUsers',
        'resetUserPassword',
        'resendInvitation',
        'revokeInvitation',
        'disableUser',
        'enableUser',
        'sendPasswordReset',
        'listAccountEvents',
        'updateUser',
        // hub-owner network routes (2.2.0)
        'listHubNetworks',
        'addHubNetworkAdmin',
        // hub codes (2.3.0)
        'listHubCodes',
        'createHubCode',
        'revokeHubCode',
      ].sort(),
    );
    for (const r of ROUTES.filter((x) => x.admin)) expect(errorStatusesFor(r)).toContain(403);
  });
  it('[ADR-0015] management is for network administrators and documents 403', () => {
    const managed = ROUTES.filter((r) => r.manage === 'network').map((r) => r.operationId);
    expect(managed.sort()).toEqual(
      [
        // UDP device provisioning and keys (ADR-0013)
        'provisionUdpDevice',
        'revokeUdpDeviceKey',
        'rotateUdpDeviceKey',
        // Management (ADR-0015)
        'createDevice',
        'updateDevice',
        'deleteDevice',
        'createGroup',
        'updateGroup',
        'deleteGroup',
        'setGroupMembers',
        'addGroupMembers',
        'removeGroupMember',
        'scanDiscovery',
        'listCandidates',
        'approveCandidate',
        'rejectCandidate',
        'setSimulatorConnectivity',
        'listUserGroups',
        'createUserGroup',
        'updateUserGroup',
        'deleteUserGroup',
        'setUserGroupMembers',
        'setUserGroupGrants',
        // networks (2.2.0)
        'updateNetwork',
        'deleteNetwork',
        'listNetworkMembers',
        'updateNetworkMember',
        // join codes (2.3.0)
        'getJoinCode',
        'createJoinCode',
        'revokeJoinCode',
        // home bridges (2.4.0)
        'listBridges',
        'createBridge',
        'revokeBridge',
      ].sort(),
    );
    for (const r of ROUTES.filter((x) => x.manage)) {
      expect(errorStatusesFor(r)).toContain(403);
      expect(r.admin, r.operationId).toBeUndefined();
      expect(r.auth, r.operationId).toBe(true);
    }
  });
  it('[NFR-SEC-01] creating a network is open to any account, which needs a hub code (2.3.0)', () => {
    const route = ROUTES.find((r) => r.operationId === 'createNetwork')!;
    expect(route.auth).toBe(true);
    expect(route.admin).toBeUndefined();
    expect(errorStatusesFor(route)).toEqual(expect.arrayContaining([401, 403, 409, 429]));
  });
  it('[ADR-0015] 2.2.0 additions are optional, so older clients keep working', () => {
    const net = 'net_01JF8Z3W5Q9V2K7M4N6P8R0001';
    const body = {
      name: 'L',
      type: 'light',
      connection: 'simulator',
      capabilities: [{ name: 'power', label: 'Power', type: 'boolean', writable: true }],
    };
    expect(CreateDeviceRequest.safeParse(body).success).toBe(true);
    expect(CreateDeviceRequest.safeParse({ ...body, networkId: net }).success).toBe(true);
    expect(CreateDeviceRequest.safeParse({ ...body, networkId: 'net_x' }).success).toBe(false);
    expect(Access.parse({ admin: false, deviceGroupIds: [] }).networks).toBeUndefined();
    expect(Access.safeParse({ admin: false, deviceGroupIds: [], networks: [{}] }).success).toBe(
      false,
    );
  });
  it('[NFR-MAINT-03] covers every SRS §6.2 endpoint', () => {
    const have = new Set(ROUTES.map((r) => `${r.method} ${r.path}`));
    for (const e of [
      'POST /auth/login',
      'POST /auth/logout',
      'GET /devices',
      'POST /devices',
      'GET /devices/:id',
      'PATCH /devices/:id',
      'DELETE /devices/:id',
      'GET /devices/:id/state',
      'POST /devices/:id/commands',
      'GET /events',
      'GET /health',
    ])
      expect(have.has(e), e).toBe(true);
  });
  it('has unique operation ids and method+path pairs', () => {
    expect(new Set(ROUTES.map((r) => r.operationId)).size).toBe(ROUTES.length);
    expect(new Set(ROUTES.map((r) => `${r.method} ${r.path}`)).size).toBe(ROUTES.length);
  });
  it('every response schema is a registered, named schema', () => {
    const named = new Set(schemasById().values());
    for (const r of ROUTES)
      for (const s of Object.values(r.responses))
        if (s) expect(named.has(s), r.operationId).toBe(true);
  });
  it('health schema is stable', () => {
    expect(HealthResponse.safeParse({ status: 'ok', version: '1', uptimeSeconds: 0 }).success).toBe(
      true,
    );
  });
});

describe('error statuses per route', () => {
  it('[FR-CMD-07] commands can fail with 409/422, everything can fail with 500', async () => {
    const { errorStatusesFor } = await import('../src/index.js');
    const byOp = Object.fromEntries(ROUTES.map((r) => [r.operationId, errorStatusesFor(r)]));
    expect(byOp.executeCommand).toEqual(expect.arrayContaining([400, 401, 404, 409, 422, 500]));
    expect(byOp.getHealth).toEqual([500]);
    expect(byOp.login).toEqual(expect.arrayContaining([400, 429, 500]));
    expect(byOp.login).toContain(401); // a wrong username or password answers 401 (TST-003-F6)
    expect(byOp.createDevice).toEqual(expect.arrayContaining([409, 422]));
  });
});
