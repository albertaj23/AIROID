import { ROUTES } from '@nexus/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../../src/api/client';
import { ApiError, errorMessage, toApiError } from '../../src/api/errors';
import { fixture, invalidFixture } from '../mocks/fixtures';
import { api as path, errorFrom, http, HttpResponse, requests } from '../mocks/handlers';
import { server, testFetch, installMockApi } from '../mocks/server';

installMockApi();

const DEV = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001';
const GRP = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001';
const CAND = 'cand_01JF8Z3W5Q9V2K7M4N6P8R0001';
const CMD = 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0001';
const USR = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002';
const SES = 'ses_01JF8Z3W5Q9V2K7M4N6P8R0002';
const UG = 'ugr_01JF8Z3W5Q9V2K7M4N6P8R0001';
const NET = 'net_00000000000000000000000001';

function client(onUnauthorized = vi.fn()) {
  return { api: createApiClient({ fetch: testFetch, onUnauthorized }), onUnauthorized };
}

/** One call per contract operation, with the fixture it must return. */
const calls: Record<string, [(a: ApiClient) => Promise<unknown>, string | null]> = {
  getHealth: [(a) => a.getHealth(), 'HealthResponse.ok'],
  getServerInfo: [(a) => a.getServerInfo(), 'ServerInfo.lan'],
  login: [
    (a) => a.login({ username: 'admin', password: 'pw', clientType: 'web' }),
    'LoginResponse.web',
  ],
  logout: [(a) => a.logout(), null],
  getMe: [(a) => a.getMe(), 'MeResponse.basic'],
  getSetupStatus: [(a) => a.getSetupStatus(), 'SetupStatus.done'],
  completeSetup: [(a) => a.completeSetup(fixture('SetupRequest.with_code')), 'LoginResponse.web'],
  changePassword: [(a) => a.changePassword(fixture('ChangePasswordRequest.basic')), null],
  listSessions: [(a) => a.listSessions(), 'SessionList.two'],
  revokeSession: [(a) => a.revokeSession(SES), null],
  revokeOtherSessions: [(a) => a.revokeOtherSessions(), 'RevokeOthersResponse.one'],
  listUsers: [(a) => a.listUsers(), 'UserList.two'],
  createUser: [(a) => a.createUser(fixture('CreateUserRequest.member')), 'User.member'],
  updateUser: [(a) => a.updateUser(USR, { role: 'admin' }), 'User.member'],
  deleteUser: [(a) => a.deleteUser(USR), null],
  resetUserPassword: [(a) => a.resetUserPassword(USR, fixture('ResetPasswordRequest.basic')), null],
  resendInvitation: [(a) => a.resendInvitation(USR), 'User.invited'],
  revokeInvitation: [(a) => a.revokeInvitation(USR), null],
  disableUser: [(a) => a.disableUser(USR), 'User.member'],
  enableUser: [(a) => a.enableUser(USR), 'User.member'],
  sendPasswordReset: [(a) => a.sendPasswordReset(USR), 'AccountLink.queued'],
  listAccountEvents: [(a) => a.listAccountEvents({ limit: 10 }), 'AccountEventPage.basic'],
  getJoinInfo: [
    (a) => a.getJoinInfo(fixture('AccountTokenRequest.basic')),
    'AccountTokenInfo.basic',
  ],
  completeJoin: [
    (a) => a.completeJoin(fixture('CompleteJoinRequest.password')),
    'LoginResponse.web',
  ],
  getPasswordReset: [
    (a) => a.getPasswordReset(fixture('AccountTokenRequest.basic')),
    'AccountTokenInfo.basic',
  ],
  completePasswordReset: [
    (a) => a.completePasswordReset(fixture('CompletePasswordResetRequest.basic')),
    null,
  ],
  googleSignIn: [(a) => a.googleSignIn(fixture('GoogleTokenRequest.android')), 'LoginResponse.web'],
  linkGoogle: [(a) => a.linkGoogle(), 'LinkGoogleResponse.linked'],
  unlinkGoogle: [(a) => a.unlinkGoogle(), null],
  createGoogleNonce: [(a) => a.createGoogleNonce(), 'GoogleNonce.basic'],
  getGoogleSignup: [(a) => a.getGoogleSignup(), 'GoogleSignupOffer.web'],
  completeGoogleSignup: [
    (a) => a.completeGoogleSignup(fixture('GoogleSignupRequest.web')),
    'LoginResponse.web',
  ],
  forgotPassword: [
    (a) => a.forgotPassword(fixture('ForgotPasswordRequest.basic')),
    'AcceptedResponse.basic',
  ],
  setEmail: [(a) => a.setEmail(fixture('SetEmailRequest.basic')), 'AcceptedResponse.basic'],
  resendEmailVerification: [(a) => a.resendEmailVerification(), 'AcceptedResponse.basic'],
  verifyEmail: [(a) => a.verifyEmail(fixture('AccountTokenRequest.basic')), null],
  deleteAccount: [(a) => a.deleteAccount(fixture('DeleteAccountRequest.password')), null],
  listBridges: [(a) => a.listBridges(NET), 'BridgeList.basic'],
  createBridge: [
    (a) => a.createBridge(NET, fixture('CreateBridgeRequest.basic')),
    'IssuedBridge.basic',
  ],
  revokeBridge: [(a) => a.revokeBridge(NET, 'brg_01JF8Z3W5Q9V2K7M4N6P8R0001'), null],
  listUserGroups: [(a) => a.listUserGroups(), 'UserGroupList.basic'],
  createUserGroup: [(a) => a.createUserGroup({ name: 'Family' }), 'UserGroup.basic'],
  updateUserGroup: [(a) => a.updateUserGroup(UG, { name: 'Family' }), 'UserGroup.basic'],
  deleteUserGroup: [(a) => a.deleteUserGroup(UG), null],
  setUserGroupMembers: [(a) => a.setUserGroupMembers(UG, { userIds: [USR] }), 'UserGroup.basic'],
  setUserGroupGrants: [
    (a) => a.setUserGroupGrants(UG, { deviceGroupIds: [GRP] }),
    'UserGroup.basic',
  ],
  listDevices: [(a) => a.listDevices({ include: 'state' }), 'DeviceListResponse.with_state'],
  createDevice: [(a) => a.createDevice(fixture('CreateDeviceRequest.full')), 'Device.with_state'],
  getDevice: [(a) => a.getDevice(DEV), 'Device.with_state'],
  updateDevice: [(a) => a.updateDevice(DEV, { name: 'Lamp' }), 'Device.with_state'],
  deleteDevice: [(a) => a.deleteDevice(DEV), null],
  getDeviceState: [(a) => a.getDeviceState(DEV), 'DeviceState.confirmed'],
  provisionUdpDevice: [
    (a) => a.provisionUdpDevice(fixture('ProvisionUdpDeviceRequest.relay')),
    'UdpDeviceCredentials.direct',
  ],
  rotateUdpDeviceKey: [(a) => a.rotateUdpDeviceKey(DEV), 'UdpDeviceCredentials.direct'],
  revokeUdpDeviceKey: [(a) => a.revokeUdpDeviceKey(DEV), null],
  executeCommand: [
    (a) => a.executeCommand(DEV, { type: 'set', capability: 'brightness', value: 80 }),
    'CommandRecord.succeeded',
  ],
  listDeviceCommands: [(a) => a.listDeviceCommands(DEV, { limit: 20 }), 'CommandPage.basic'],
  getCommand: [(a) => a.getCommand(CMD), 'CommandRecord.succeeded'],
  listGroups: [(a) => a.listGroups(), 'GroupListResponse.basic'],
  createGroup: [(a) => a.createGroup({ name: 'Bedroom' }), 'Group.bedroom'],
  updateGroup: [(a) => a.updateGroup(GRP, { name: 'Bedroom' }), 'Group.bedroom'],
  deleteGroup: [(a) => a.deleteGroup(GRP), null],
  setGroupMembers: [(a) => a.setGroupMembers(GRP, { deviceIds: [DEV] }), 'Group.bedroom'],
  addGroupMembers: [
    (a) => a.addGroupMembers(GRP, { deviceIds: [DEV] }),
    'GroupMembershipChange.added',
  ],
  removeGroupMember: [(a) => a.removeGroupMember(GRP, DEV), 'GroupMembershipChange.removed'],
  executeGroupCommand: [
    (a) => a.executeGroupCommand(GRP, { capability: 'power', value: false }),
    'GroupCommandResponse.mixed',
  ],
  scanDiscovery: [(a) => a.scanDiscovery(), 'CandidateListResponse.basic'],
  listCandidates: [(a) => a.listCandidates(), 'CandidateListResponse.basic'],
  approveCandidate: [(a) => a.approveCandidate(CAND, { name: 'Plug' }), 'Device.light'],
  rejectCandidate: [(a) => a.rejectCandidate(CAND), null],
  listEvents: [(a) => a.listEvents({ limit: 10 }), 'EventPage.basic'],
  listSimulatorProfiles: [(a) => a.listSimulatorProfiles(), 'SimulatorProfileList.basic'],
  setSimulatorConnectivity: [
    (a) => a.setSimulatorConnectivity(DEV, { online: false }),
    'Device.light',
  ],
  listNetworks: [(a) => a.listNetworks(), 'NetworkList.basic'],
  createNetwork: [
    (a) => a.createNetwork(fixture('CreateNetworkRequest.basic')),
    'CreateNetworkResponse.basic',
  ],
  updateNetwork: [(a) => a.updateNetwork(NET, { name: 'Studio' }), 'Network.home'],
  deleteNetwork: [(a) => a.deleteNetwork(NET, fixture('DeleteNetworkRequest.basic')), null],
  listNetworkMembers: [(a) => a.listNetworkMembers(NET), 'NetworkMemberList.basic'],
  updateNetworkMember: [
    (a) => a.updateNetworkMember(NET, USR, { status: 'active' }),
    'NetworkMember.pending',
  ],
  removeNetworkMember: [(a) => a.removeNetworkMember(NET, USR), null],
  signup: [(a) => a.signup(fixture('SignupRequest.basic')), 'LoginResponse.web'],
  previewJoinCode: [
    (a) => a.previewJoinCode(fixture('JoinCodeRequest.basic')),
    'JoinPreview.basic',
  ],
  joinNetwork: [(a) => a.joinNetwork(fixture('JoinCodeRequest.basic')), 'NetworkMembership.member'],
  getJoinCode: [(a) => a.getJoinCode(NET), 'JoinCodeStatus.active'],
  createJoinCode: [(a) => a.createJoinCode(NET), 'IssuedJoinCode.basic'],
  revokeJoinCode: [(a) => a.revokeJoinCode(NET), null],
  listHubCodes: [(a) => a.listHubCodes(), 'HubCodeList.basic'],
  createHubCode: [(a) => a.createHubCode(), 'IssuedHubCode.basic'],
  revokeHubCode: [(a) => a.revokeHubCode('acc_01JF8Z3W5Q9V2K7M4N6P8R0001'), null],
  listHubNetworks: [(a) => a.listHubNetworks(), 'HubNetworkList.basic'],
  addHubNetworkAdmin: [(a) => a.addHubNetworkAdmin(NET, { userId: USR }), 'HubNetwork.basic'],
};

/** Redirect routes are navigated to, not fetched. */
const FETCHED = ROUTES.filter((r) => !r.redirect);

describe('API client', () => {
  it('[FR-AUTH-01] builds the Google sign-in navigation URL', () => {
    const { api } = client();
    expect(api.googleStartUrl()).toBe('/api/v1/auth/google/start');
    expect(api.googleStartUrl('a-b_c')).toBe('/api/v1/auth/google/start?join=a-b_c');
  });

  it('[FR-UI-03] covers every operation in the contract ROUTES table', () => {
    expect(Object.keys(calls).sort()).toEqual(FETCHED.map((r) => r.operationId).sort());
  });

  for (const route of FETCHED) {
    it(`[FR-UI-03] ${route.operationId}: ${route.method} ${route.path} parses its fixture`, async () => {
      const entry = calls[route.operationId];
      expect(entry).toBeDefined();
      const [call, fx] = entry!;
      const { api } = client();
      const result = await call(api);
      if (fx === null) expect(result).toBeUndefined();
      else expect(result).toEqual(fixture(fx));
      // Recording reads the request body asynchronously; a 204 to a request with a body can
      // resolve first (changePassword, resetUserPassword).
      await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));
      const req = requests.at(-1)!;
      expect(req.method).toBe(route.method);
      expect(req.path.startsWith('/api/v1/')).toBe(true);
    });
  }

  it('[FR-UI-03] sends JSON bodies and query strings, with same-origin credentials', async () => {
    const seen: RequestInit[] = [];
    const api = createApiClient({
      fetch: (input, init) => {
        seen.push(init ?? {});
        return testFetch(input, init);
      },
    });
    await api.listEvents({ limit: 10, deviceId: DEV, before: undefined });
    await api.executeCommand(DEV, { type: 'toggle', capability: 'power' });
    expect(requests[0]!.search).toBe(`?limit=10&deviceId=${DEV}`);
    expect(requests[1]!.body).toEqual({ type: 'toggle', capability: 'power' });
    expect(seen.every((i) => i.credentials === 'same-origin')).toBe(true);
    expect((seen[1]!.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('[FR-UI-03] sends an empty object when an optional body is omitted', async () => {
    const { api } = client();
    await api.approveCandidate(CAND);
    expect(requests.at(-1)!.body).toEqual({});
  });

  it('[FR-CMD-03] maps an ErrorResponse body to ApiError { status, code, message, details }', async () => {
    server.use(
      http.post(path('/devices/:id/commands'), () => errorFrom('ErrorResponse.read_only', 422)),
    );
    const { api, onUnauthorized } = client();
    const err = await api
      .executeCommand(DEV, { type: 'set', capability: 'temperature_c', value: 1 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(422);
    expect(e.code).toBe('CAPABILITY_READ_ONLY');
    expect(e.message).toBe('Capability temperature_c is read-only');
    expect(e.details).toEqual({ commandId: CMD });
    expect(e.requestId).toBe('req-42');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('[FR-DEV-01] keeps validation details from a 400', async () => {
    server.use(http.post(path('/devices'), () => errorFrom('ErrorResponse.validation', 400)));
    const { api } = client();
    const e = (await api
      .createDevice(fixture('CreateDeviceRequest.minimal'))
      .catch((x) => x)) as ApiError;
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.details).toEqual({ issues: [{ path: 'name', message: 'Required' }] });
  });

  it('[FR-AUTH-03] notifies the auth layer on a 401 from an authenticated route', async () => {
    server.use(
      http.get(path('/devices'), () =>
        HttpResponse.json(
          { error: { code: 'UNAUTHENTICATED', message: 'Session expired' } },
          { status: 401 },
        ),
      ),
    );
    const { api, onUnauthorized } = client();
    const e = (await api.listDevices().catch((x) => x)) as ApiError;
    expect(e.code).toBe('UNAUTHENTICATED');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('[FR-AUTH-01] does not treat a 401 from login (bad credentials) as an expired session', async () => {
    server.use(
      http.post(path('/auth/login'), () =>
        HttpResponse.json(
          { error: { code: 'UNAUTHENTICATED', message: 'Invalid username or password' } },
          { status: 401 },
        ),
      ),
    );
    const { api, onUnauthorized } = client();
    const e = (await api
      .login({ username: 'a', password: 'b', clientType: 'web' })
      .catch((x) => x)) as ApiError;
    expect(e.message).toBe('Invalid username or password');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('[NFR-SEC-01] falls back to a status-derived code when the error body is not JSON', async () => {
    server.use(
      http.post(path('/auth/login'), () => new HttpResponse('slow down', { status: 429 })),
    );
    const { api } = client();
    const e = (await api
      .login({ username: 'a', password: 'b', clientType: 'web' })
      .catch((x) => x)) as ApiError;
    expect(e.status).toBe(429);
    expect(e.code).toBe('RATE_LIMITED');
  });

  it('[FR-UI-03] rejects a response that does not match the contract schema', async () => {
    server.use(
      http.get(path('/devices/:id'), () =>
        HttpResponse.json(invalidFixture('Device.bad_status') as object),
      ),
    );
    const { api } = client();
    const e = (await api.getDevice(DEV).catch((x) => x)) as ApiError;
    expect(e.code).toBe('INVALID_RESPONSE');
    expect(e.details?.issues).toBeDefined();
  });

  it('[FR-UI-03] rejects an undocumented success status', async () => {
    server.use(http.get(path('/groups'), () => HttpResponse.json({ items: [] }, { status: 203 })));
    const { api } = client();
    const e = (await api.listGroups().catch((x) => x)) as ApiError;
    expect(e.code).toBe('INVALID_RESPONSE');
  });

  it('[FR-UI-07] maps a network failure to NETWORK_ERROR', async () => {
    const api = createApiClient({ fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
    const e = (await api.getHealth().catch((x) => x)) as ApiError;
    expect(e.status).toBe(0);
    expect(e.code).toBe('NETWORK_ERROR');
  });

  it('[FR-UI-03] encodes path parameters', async () => {
    const urls: string[] = [];
    const api = createApiClient({
      fetch: (input) => {
        urls.push(String(input));
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    await api.deleteGroup('grp/../x');
    expect(urls[0]).toBe('/api/v1/groups/grp%2F..%2Fx');
  });

  it('toApiError and errorMessage handle odd inputs', () => {
    expect(toApiError(404, null).code).toBe('NOT_FOUND');
    expect(toApiError(409, 'x').code).toBe('CONFLICT');
    expect(toApiError(403, {}).code).toBe('FORBIDDEN');
    expect(toApiError(400, {}).code).toBe('VALIDATION_FAILED');
    expect(toApiError(502, {}).code).toBe('INTERNAL');
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('nope')).toBe('Something went wrong');
  });
});
