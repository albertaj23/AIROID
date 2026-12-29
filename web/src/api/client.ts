import {
  API_PREFIX,
  ROUTES,
  type AccountEventPage,
  type AcceptedResponse,
  type BridgeList,
  type CreateBridgeRequest,
  type DeleteAccountRequest,
  type ForgotPasswordRequest,
  type GoogleNonce,
  type GoogleSignInResponse,
  type GoogleSignupInfoRequest,
  type GoogleSignupOffer,
  type GoogleSignupRequest,
  type IssuedBridge,
  type SetEmailRequest,
  type AccountLink,
  type AccountTokenInfo,
  type AccountTokenRequest,
  type ApproveCandidateRequest,
  type CompleteJoinRequest,
  type CompletePasswordResetRequest,
  type GoogleTokenRequest,
  type LinkGoogleRequest,
  type LinkGoogleResponse,
  type ProvisionUdpDeviceRequest,
  type UdpDeviceCredentials,
  type CommandPage,
  type CommandRecord,
  type CommandRequest,
  type CreateDeviceRequest,
  type CreateGroupRequest,
  type DeviceState,
  type DeviceType,
  type EventPage,
  type EventType,
  type Group,
  type GroupListResponse,
  type HealthResponse,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type ChangePasswordRequest,
  type CreateUserRequest,
  type ResetPasswordRequest,
  type RevokeOthersResponse,
  type SessionList,
  type SetupRequest,
  type SetupStatus,
  type SignupRequest,
  type JoinCodeRequest,
  type JoinPreview,
  type NetworkMembership,
  type JoinCodeStatus,
  type IssuedJoinCode,
  type MakeJoinCodeRequest,
  type HubCodeList,
  type IssuedHubCode,
  type UpdateUserRequest,
  type User,
  type UserList,
  type RouteDef,
  type UserGroup,
  type UserGroupList,
  type NetworkList,
  type CreateNetworkRequest,
  type CreateNetworkResponse,
  type Network,
  type UpdateNetworkRequest,
  type DeleteNetworkRequest,
  type NetworkMemberList,
  type NetworkMember,
  type UpdateNetworkMemberRequest,
  type HubNetworkList,
  type HubNetwork,
  type AddNetworkAdminRequest,
  type CreateUserGroupRequest,
  type UpdateUserGroupRequest,
  type SetUserGroupMembersRequest,
  type SetUserGroupGrantsRequest,
  type ScanRequest,
  type ServerInfo,
  type SetGroupMembersRequest,
  type AddGroupMembersRequest,
  type GroupMembershipChange,
  type GroupCommandRequest,
  type GroupCommandResponse,
  type SimConnectivityRequest,
  type UpdateDeviceRequest,
  type UpdateGroupRequest,
} from '@nexus/contracts';
import { ApiError, toApiError } from './errors';
import { tolerantParse, type UiCandidate, type UiDevice, type UiProfile } from './tolerant';

/** Output type of a contract schema (zod is not a direct web dependency). */
type Out<S extends { parse: (v: unknown) => unknown }> = ReturnType<S['parse']>;

export type DeviceListQuery = { include?: 'state'; type?: DeviceType; groupId?: string };
export type PageQuery = { limit?: number; before?: string };
export type EventsQuery = PageQuery & {
  deviceId?: string;
  groupId?: string;
  type?: EventType;
  networkId?: string | undefined;
};

export interface CallOptions {
  params?: Record<string, string>;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  /** Give up after this long with ApiError TIMEOUT (the request is aborted). */
  timeoutMs?: number;
}

export interface ApiClientOptions {
  /** Defaults to the global fetch. Injected in tests. */
  fetch?: typeof fetch;
  /** Origin to prefix; empty means same origin (the default in the browser). */
  baseUrl?: string;
  /** Called when an authenticated route answers 401 (session expired or revoked). */
  onUnauthorized?: () => void;
  /** Timeout for POST /devices/:id/commands. Default 15 s: above the hub's 8 s wait limit. */
  commandTimeoutMs?: number;
}

export type UiDeviceList = { items: UiDevice[] };
export type UiCandidateList = { items: UiCandidate[] };
export type UiProfileList = { items: UiProfile[] };

const routeById = new Map<string, RouteDef>(ROUTES.map((r) => [r.operationId, r]));

function buildPath(route: RouteDef, params: Record<string, string> = {}): string {
  return route.path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`missing path param ${name} for ${route.operationId}`);
    return encodeURIComponent(v);
  });
}

function buildQuery(query: CallOptions['query']): string {
  if (!query) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') qs.set(k, String(v));
  const s = qs.toString();
  return s ? `?${s}` : '';
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Typed client for every operation in the contract's ROUTES table.
 * Every response body is parsed with its contract schema; failures become `ApiError`.
 */
export function createApiClient(opts: ApiClientOptions = {}) {
  const doFetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const base = opts.baseUrl ?? '';

  async function call<T>(operationId: string, o: CallOptions = {}): Promise<T> {
    const route = routeById.get(operationId);
    if (!route) throw new Error(`unknown operation ${operationId}`);
    const url = `${base}${API_PREFIX}${buildPath(route, o.params)}${buildQuery(o.query)}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    const init: RequestInit = { method: route.method, credentials: 'same-origin', headers };
    if (route.body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(o.body ?? {});
    }
    // A timeout aborts through its own controller, so a caller's abort stays an AbortError.
    // The request also races the timer, so a fetch that ignores the signal cannot hang us.
    const timeout = o.timeoutMs !== undefined ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = timeout
      ? new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timeout.abort();
            reject(
              new ApiError(0, 'TIMEOUT', 'The hub did not answer in time. Check the connection.'),
            );
          }, o.timeoutMs);
        })
      : undefined;
    const signals = [o.signal, timeout?.signal].filter((x): x is AbortSignal => !!x);
    if (signals.length === 1) init.signal = signals[0];
    else if (signals.length > 1) init.signal = AbortSignal.any(signals);

    const send = async () => {
      const r = await doFetch(url, init);
      return { r, b: await readJson(r) };
    };
    let res: Response;
    let body: unknown;
    try {
      ({ r: res, b: body } = await (timedOut ? Promise.race([send(), timedOut]) : send()));
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (timeout?.signal.aborted) {
        throw new ApiError(0, 'TIMEOUT', 'The hub did not answer in time. Check the connection.');
      }
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the AIROID hub. Check the connection.');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    if (!res.ok) {
      const err = toApiError(res.status, body, res.headers.get('retry-after'));
      if (res.status === 401 && route.auth) opts.onUnauthorized?.();
      throw err;
    }
    const schema = route.responses[res.status];
    if (schema === undefined) {
      throw new ApiError(
        res.status,
        'INVALID_RESPONSE',
        `Unexpected response (HTTP ${res.status})`,
      );
    }
    if (schema === null) return undefined as T;
    // Tolerant: a capability type this client does not know becomes "unsupported" (ADR-0007).
    const parsed = tolerantParse(schema, body);
    if (!parsed.success) {
      throw new ApiError(
        res.status,
        'INVALID_RESPONSE',
        `The hub sent a response this app does not understand (${operationId})`,
        {
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      );
    }
    return parsed.data as T;
  }

  type Sig = { signal?: AbortSignal };

  /**
   * Where to navigate the browser for Google sign-in (it is a redirect, not a fetch). Only works
   * on http://localhost; `join` finishes that invitation with the Google account.
   */
  const googleStartUrl = (join?: string): string => {
    const route = routeById.get('startGoogleSignIn')!;
    return `${base}${API_PREFIX}${route.path}${buildQuery({ join })}`;
  };

  return {
    call,
    // ---- server ----
    getHealth: (s?: Sig) => call<HealthResponse>('getHealth', { ...s }),
    getServerInfo: (s?: Sig) => call<ServerInfo>('getServerInfo', { ...s }),
    // ---- auth ----
    login: (body: LoginRequest) => call<LoginResponse>('login', { body }),
    logout: () => call<void>('logout'),
    getMe: (s?: Sig) => call<MeResponse>('getMe', { ...s }),
    // ---- accounts (ADR-0008) ----
    getSetupStatus: (s?: Sig) => call<SetupStatus>('getSetupStatus', { ...s }),
    signup: (body: SignupRequest) => call<LoginResponse>('signup', { body }),
    completeSetup: (body: SetupRequest) => call<LoginResponse>('completeSetup', { body }),
    changePassword: (body: ChangePasswordRequest) => call<void>('changePassword', { body }),
    listSessions: (s?: Sig) => call<SessionList>('listSessions', { ...s }),
    revokeSession: (id: string) => call<void>('revokeSession', { params: { id } }),
    revokeOtherSessions: () => call<RevokeOthersResponse>('revokeOtherSessions'),
    listUsers: (s?: Sig) => call<UserList>('listUsers', { ...s }),
    createUser: (body: CreateUserRequest) => call<User>('createUser', { body }),
    updateUser: (id: string, body: UpdateUserRequest) =>
      call<User>('updateUser', { params: { id }, body }),
    deleteUser: (id: string) => call<void>('deleteUser', { params: { id } }),
    resetUserPassword: (id: string, body: ResetPasswordRequest) =>
      call<void>('resetUserPassword', { params: { id }, body }),
    // ---- invitations, account states, Google sign-in (ADR-0014) ----
    resendInvitation: (id: string) => call<User>('resendInvitation', { params: { id } }),
    revokeInvitation: (id: string) => call<void>('revokeInvitation', { params: { id } }),
    disableUser: (id: string) => call<User>('disableUser', { params: { id } }),
    enableUser: (id: string) => call<User>('enableUser', { params: { id } }),
    sendPasswordReset: (id: string) => call<AccountLink>('sendPasswordReset', { params: { id } }),
    listAccountEvents: (query: PageQuery = {}, s?: Sig) =>
      call<AccountEventPage>('listAccountEvents', { query, ...s }),
    getJoinInfo: (body: AccountTokenRequest) => call<AccountTokenInfo>('getJoinInfo', { body }),
    completeJoin: (body: CompleteJoinRequest) => call<LoginResponse>('completeJoin', { body }),
    getPasswordReset: (body: AccountTokenRequest) =>
      call<AccountTokenInfo>('getPasswordReset', { body }),
    completePasswordReset: (body: CompletePasswordResetRequest) =>
      call<void>('completePasswordReset', { body }),
    googleStartUrl,
    /** A `signup` answer only comes when the request sends `offerSignup`. */
    googleSignIn: (body: GoogleTokenRequest) =>
      call<GoogleSignInResponse>('googleSignIn', { body }),
    createGoogleNonce: () => call<GoogleNonce>('createGoogleNonce'),
    getGoogleSignup: (body: GoogleSignupInfoRequest = {}) =>
      call<GoogleSignupOffer>('getGoogleSignup', { body }),
    completeGoogleSignup: (body: GoogleSignupRequest) =>
      call<LoginResponse>('completeGoogleSignup', { body }),
    // ---- recovery, own email, deleting the account (2.4.0) ----
    forgotPassword: (body: ForgotPasswordRequest) =>
      call<AcceptedResponse>('forgotPassword', { body }),
    setEmail: (body: SetEmailRequest) => call<AcceptedResponse>('setEmail', { body }),
    resendEmailVerification: () => call<AcceptedResponse>('resendEmailVerification'),
    verifyEmail: (body: AccountTokenRequest) => call<void>('verifyEmail', { body }),
    deleteAccount: (body: DeleteAccountRequest = {}) => call<void>('deleteAccount', { body }),
    linkGoogle: (body: LinkGoogleRequest = {}) => call<LinkGoogleResponse>('linkGoogle', { body }),
    unlinkGoogle: () => call<void>('unlinkGoogle'),
    // ---- networks (contract 2.2.0) ----
    listNetworks: (s?: Sig) => call<NetworkList>('listNetworks', { ...s }),
    createNetwork: (body: CreateNetworkRequest) =>
      call<CreateNetworkResponse>('createNetwork', { body }),
    updateNetwork: (id: string, body: UpdateNetworkRequest) =>
      call<Network>('updateNetwork', { params: { id }, body }),
    deleteNetwork: (id: string, body: DeleteNetworkRequest) =>
      call<void>('deleteNetwork', { params: { id }, body }),
    listNetworkMembers: (id: string, s?: Sig) =>
      call<NetworkMemberList>('listNetworkMembers', { params: { id }, ...s }),
    updateNetworkMember: (id: string, userId: string, body: UpdateNetworkMemberRequest) =>
      call<NetworkMember>('updateNetworkMember', { params: { id, userId }, body }),
    removeNetworkMember: (id: string, userId: string) =>
      call<void>('removeNetworkMember', { params: { id, userId } }),
    // Codes (2.3.0): always in the body, never in a URL or a query cache key.
    previewJoinCode: (body: JoinCodeRequest) => call<JoinPreview>('previewJoinCode', { body }),
    joinNetwork: (body: JoinCodeRequest) => call<NetworkMembership>('joinNetwork', { body }),
    getJoinCode: (id: string, s?: Sig) =>
      call<JoinCodeStatus>('getJoinCode', { params: { id }, ...s }),
    createJoinCode: (id: string, body: MakeJoinCodeRequest = {}) =>
      call<IssuedJoinCode>('createJoinCode', { params: { id }, body }),
    revokeJoinCode: (id: string) => call<void>('revokeJoinCode', { params: { id } }),
    listHubCodes: (s?: Sig) => call<HubCodeList>('listHubCodes', { ...s }),
    createHubCode: () => call<IssuedHubCode>('createHubCode', {}),
    revokeHubCode: (id: string) => call<void>('revokeHubCode', { params: { id } }),
    listHubNetworks: (s?: Sig) => call<HubNetworkList>('listHubNetworks', { ...s }),
    addHubNetworkAdmin: (id: string, body: AddNetworkAdminRequest) =>
      call<HubNetwork>('addHubNetworkAdmin', { params: { id }, body }),
    // ---- home bridges (2.4.0). `token` is shown once: never store it. ----
    listBridges: (id: string, s?: Sig) => call<BridgeList>('listBridges', { params: { id }, ...s }),
    createBridge: (id: string, body: CreateBridgeRequest) =>
      call<IssuedBridge>('createBridge', { params: { id }, body }),
    revokeBridge: (id: string, bridgeId: string) =>
      call<void>('revokeBridge', { params: { id, bridgeId } }),
    // ---- devices ----
    listUserGroups: (s?: Sig) => call<UserGroupList>('listUserGroups', { ...s }),
    createUserGroup: (body: CreateUserGroupRequest) => call<UserGroup>('createUserGroup', { body }),
    updateUserGroup: (id: string, body: UpdateUserGroupRequest) =>
      call<UserGroup>('updateUserGroup', { params: { id }, body }),
    deleteUserGroup: (id: string) => call<void>('deleteUserGroup', { params: { id } }),
    setUserGroupMembers: (id: string, body: SetUserGroupMembersRequest) =>
      call<UserGroup>('setUserGroupMembers', { params: { id }, body }),
    setUserGroupGrants: (id: string, body: SetUserGroupGrantsRequest) =>
      call<UserGroup>('setUserGroupGrants', { params: { id }, body }),

    listDevices: (query: DeviceListQuery = {}, s?: Sig) =>
      call<UiDeviceList>('listDevices', { query, ...s }),
    createDevice: (body: CreateDeviceRequest) => call<UiDevice>('createDevice', { body }),
    getDevice: (id: string, s?: Sig) => call<UiDevice>('getDevice', { params: { id }, ...s }),
    updateDevice: (id: string, body: UpdateDeviceRequest) =>
      call<UiDevice>('updateDevice', { params: { id }, body }),
    deleteDevice: (id: string) => call<void>('deleteDevice', { params: { id } }),
    getDeviceState: (id: string, s?: Sig) =>
      call<DeviceState>('getDeviceState', { params: { id }, ...s }),
    // ---- real devices over UDP (ADR-0013, admin). `key` is shown once: never store it. ----
    provisionUdpDevice: (body: ProvisionUdpDeviceRequest) =>
      call<UdpDeviceCredentials>('provisionUdpDevice', { body }),
    rotateUdpDeviceKey: (id: string) =>
      call<UdpDeviceCredentials>('rotateUdpDeviceKey', { params: { id } }),
    revokeUdpDeviceKey: (id: string) => call<void>('revokeUdpDeviceKey', { params: { id } }),
    // ---- commands ----
    executeCommand: (id: string, body: CommandRequest) =>
      call<CommandRecord>('executeCommand', {
        params: { id },
        body,
        timeoutMs: opts.commandTimeoutMs ?? 15_000,
      }),
    listDeviceCommands: (id: string, query: PageQuery = {}, s?: Sig) =>
      call<CommandPage>('listDeviceCommands', { params: { id }, query, ...s }),
    getCommand: (id: string, s?: Sig) =>
      call<CommandRecord>('getCommand', { params: { id }, ...s }),
    // ---- groups ----
    listGroups: (s?: Sig) => call<Out<typeof GroupListResponse>>('listGroups', { ...s }),
    createGroup: (body: Out<typeof CreateGroupRequest>) => call<Group>('createGroup', { body }),
    updateGroup: (id: string, body: Out<typeof UpdateGroupRequest>) =>
      call<Group>('updateGroup', { params: { id }, body }),
    deleteGroup: (id: string) => call<void>('deleteGroup', { params: { id } }),
    setGroupMembers: (id: string, body: Out<typeof SetGroupMembersRequest>) =>
      call<Group>('setGroupMembers', { params: { id }, body }),
    /** ADR-0012: adds these devices (moving them); the group's other members are untouched. */
    addGroupMembers: (id: string, body: Out<typeof AddGroupMembersRequest>) =>
      call<GroupMembershipChange>('addGroupMembers', { params: { id }, body }),
    removeGroupMember: (id: string, deviceId: string) =>
      call<GroupMembershipChange>('removeGroupMember', { params: { id, deviceId } }),
    /** ADR-0011: one set for every member; each member gets its own command. */
    executeGroupCommand: (id: string, body: Out<typeof GroupCommandRequest>) =>
      call<GroupCommandResponse>('executeGroupCommand', { params: { id }, body }),
    // ---- discovery ----
    scanDiscovery: (body: Out<typeof ScanRequest> = {}) =>
      call<UiCandidateList>('scanDiscovery', { body }),
    listCandidates: (s?: Sig) => call<UiCandidateList>('listCandidates', { ...s }),
    approveCandidate: (id: string, body: Out<typeof ApproveCandidateRequest> = {}) =>
      call<UiDevice>('approveCandidate', { params: { id }, body }),
    rejectCandidate: (id: string) => call<void>('rejectCandidate', { params: { id } }),
    // ---- events ----
    listEvents: (query: EventsQuery = {}, s?: Sig) =>
      call<EventPage>('listEvents', { query, ...s }),
    // ---- simulator ----
    listSimulatorProfiles: (s?: Sig) => call<UiProfileList>('listSimulatorProfiles', { ...s }),
    setSimulatorConnectivity: (id: string, body: Out<typeof SimConnectivityRequest>) =>
      call<UiDevice>('setSimulatorConnectivity', { params: { id }, body }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
