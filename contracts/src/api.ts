import type { z } from 'zod';
import {
  CreateUserGroupRequest,
  SetUserGroupGrantsRequest,
  SetUserGroupMembersRequest,
  UpdateUserGroupRequest,
  UserGroup,
  UserGroupIdParams,
  UserGroupList,
} from './access.js';
import {
  AccountEventPage,
  AccountEventsQuery,
  AccountLink,
  AccountTokenInfo,
  AccountTokenRequest,
  CompleteJoinRequest,
  CompletePasswordResetRequest,
  GoogleCallbackQuery,
  GoogleStartQuery,
  GoogleTokenRequest,
  LinkGoogleRequest,
  LinkGoogleResponse,
  ChangePasswordRequest,
  CreateUserRequest,
  LoginRequest,
  LoginResponse,
  MeResponse,
  ResetPasswordRequest,
  RevokeOthersResponse,
  SessionIdParams,
  SessionList,
  SetupRequest,
  SetupStatus,
  SignupRequest,
  UpdateUserRequest,
  User,
  UserIdParams,
  UserList,
} from './auth.js';
import {
  CommandHistoryQuery,
  CommandIdParams,
  CommandPage,
  CommandRecord,
  CommandRequest,
} from './command.js';
import {
  CreateDeviceRequest,
  Device,
  DeviceIdParams,
  DeviceListQuery,
  DeviceListResponse,
  UpdateDeviceRequest,
} from './device.js';
import {
  ApproveCandidateRequest,
  CandidateIdParams,
  CandidateListResponse,
  ScanRequest,
} from './discovery.js';
import { EventPage, EventsQuery } from './event.js';
import {
  AddGroupMembersRequest,
  CreateGroupRequest,
  Group,
  GroupCommandRequest,
  GroupCommandResponse,
  GroupIdParams,
  GroupListResponse,
  GroupMemberParams,
  GroupMembershipChange,
  SetGroupMembersRequest,
  UpdateGroupRequest,
} from './group.js';
import {
  AddNetworkAdminRequest,
  CreateNetworkRequest,
  CreateNetworkResponse,
  DeleteNetworkRequest,
  HubNetwork,
  HubNetworkList,
  Network,
  NetworkIdParams,
  NetworkList,
  NetworkMember,
  NetworkMemberList,
  NetworkMemberParams,
  NetworkMembership,
  UpdateNetworkMemberRequest,
  UpdateNetworkRequest,
} from './network.js';
import {
  HubCodeIdParams,
  HubCodeList,
  IssuedHubCode,
  IssuedJoinCode,
  JoinCodeRequest,
  JoinCodeStatus,
  JoinPreview,
  MakeJoinCodeRequest,
} from './codes.js';
import { HealthResponse, ServerInfo } from './server.js';
import { SimConnectivityRequest, SimulatorProfileList } from './simulator.js';
import { DeviceState } from './state.js';
import { ProvisionUdpDeviceRequest, UdpDeviceCredentials } from './udp.js';

export const API_PREFIX = '/api/v1';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** One REST endpoint. Paths are relative to API_PREFIX and use :param syntax. */
export interface RouteDef {
  operationId: string;
  method: HttpMethod;
  path: string;
  summary: string;
  tag:
    | 'auth'
    | 'users'
    | 'networks'
    | 'devices'
    | 'commands'
    | 'groups'
    | 'discovery'
    | 'events'
    | 'server'
    | 'simulator';
  /** false only for health, sign-in, setup, sign-up, join, reset and the Google flow (NFR-SEC-01). */
  auth: boolean;
  /** Answers with a browser redirect (302), not JSON: clients navigate to it. */
  redirect?: boolean;
  /** Hub owner only (ADR-0008): anyone else gets 403 FORBIDDEN, before validation. */
  admin?: boolean;
  /**
   * Network administration: an account that administers no network gets 403 before validation. The
   * handler then checks the object: 404 when the caller cannot see it, 403 when they can but do not
   * administer its network.
   */
  manage?: 'network';
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** status -> body schema; null = no body. */
  responses: Record<number, z.ZodType | null>;
  /** Requirement ids this endpoint serves (traceability). */
  requirements: string[];
}

/**
 * The REST surface (SRS §6.2 + EXECUTION_PLAN §4.6). The backend must implement exactly these
 * routes (a conformance test compares registered routes with this table).
 */
export const ROUTES: RouteDef[] = [
  // ---- server ----
  {
    operationId: 'getHealth',
    method: 'GET',
    path: '/health',
    summary: 'Server health',
    tag: 'server',
    auth: false,
    responses: { 200: HealthResponse },
    requirements: ['WBS-2.1.5'],
  },
  {
    operationId: 'getServerInfo',
    method: 'GET',
    path: '/server/info',
    summary: 'Server identity, boot id and reachable URLs',
    tag: 'server',
    auth: true,
    responses: { 200: ServerInfo },
    requirements: ['FR-UI-07', 'SRS-8.1'],
  },
  // ---- auth ----
  {
    operationId: 'login',
    method: 'POST',
    path: '/auth/login',
    summary: 'Authenticate and start a session',
    tag: 'auth',
    auth: false,
    body: LoginRequest,
    responses: { 200: LoginResponse },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'logout',
    method: 'POST',
    path: '/auth/logout',
    summary: 'Terminate the current session',
    tag: 'auth',
    auth: true,
    responses: { 204: null },
    requirements: ['FR-AUTH-04'],
  },
  {
    operationId: 'getMe',
    method: 'GET',
    path: '/auth/me',
    summary: 'Current user and session',
    tag: 'auth',
    auth: true,
    responses: { 200: MeResponse },
    requirements: ['FR-AUTH-02'],
  },
  // ---- open sign-up (2.3.0, ADR-0016) ----
  {
    operationId: 'signup',
    method: 'POST',
    path: '/auth/signup',
    summary: 'Create an account in no network and sign in (when sign-up is on)',
    tag: 'auth',
    auth: false,
    body: SignupRequest,
    responses: { 200: LoginResponse },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  // ---- accounts: first-run setup, own sessions (ADR-0008) ----
  {
    operationId: 'getSetupStatus',
    method: 'GET',
    path: '/auth/setup',
    summary: 'Whether the hub still needs its first account, and whether a setup code is needed',
    tag: 'auth',
    auth: false,
    responses: { 200: SetupStatus },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'completeSetup',
    method: 'POST',
    path: '/auth/setup',
    summary: 'Create the first admin account and sign in (only while no account exists)',
    tag: 'auth',
    auth: false,
    body: SetupRequest,
    responses: { 200: LoginResponse },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'changePassword',
    method: 'POST',
    path: '/auth/password',
    summary: 'Change your own password; signs out your other sessions',
    tag: 'auth',
    auth: true,
    body: ChangePasswordRequest,
    responses: { 204: null },
    requirements: ['FR-AUTH-01', 'NFR-SEC-02'],
  },
  {
    operationId: 'listSessions',
    method: 'GET',
    path: '/auth/sessions',
    summary: 'Your signed-in browsers and phones',
    tag: 'auth',
    auth: true,
    responses: { 200: SessionList },
    requirements: ['FR-AUTH-04'],
  },
  {
    operationId: 'revokeSession',
    method: 'DELETE',
    path: '/auth/sessions/:id',
    summary: 'Sign out one of your sessions',
    tag: 'auth',
    auth: true,
    params: SessionIdParams,
    responses: { 204: null },
    requirements: ['FR-AUTH-04'],
  },
  {
    operationId: 'revokeOtherSessions',
    method: 'POST',
    path: '/auth/sessions/revoke-others',
    summary: 'Sign out every session but this one',
    tag: 'auth',
    auth: true,
    responses: { 200: RevokeOthersResponse },
    requirements: ['FR-AUTH-04'],
  },
  // ---- user management (admin, ADR-0008) ----
  {
    operationId: 'listUsers',
    method: 'GET',
    path: '/users',
    summary: 'List accounts',
    tag: 'users',
    auth: true,
    admin: true,
    responses: { 200: UserList },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'createUser',
    method: 'POST',
    path: '/users',
    summary: 'Create an account',
    tag: 'users',
    auth: true,
    admin: true,
    body: CreateUserRequest,
    responses: { 201: User },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'updateUser',
    method: 'PATCH',
    path: '/users/:id',
    summary: "Change an account's role (the last admin can't be demoted)",
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    body: UpdateUserRequest,
    responses: { 200: User },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'deleteUser',
    method: 'DELETE',
    path: '/users/:id',
    summary: 'Remove an account and its sessions (not yourself, not the last admin)',
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    responses: { 204: null },
    requirements: ['FR-AUTH-01', 'FR-AUTH-04'],
  },
  {
    operationId: 'resetUserPassword',
    method: 'POST',
    path: '/users/:id/password',
    summary: "Set a user's password; signs out all of their sessions",
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    body: ResetPasswordRequest,
    responses: { 204: null },
    requirements: ['FR-AUTH-01', 'NFR-SEC-02'],
  },
  // ---- invitations, account states, password reset, Google sign-in (ADR-0014) ----
  {
    operationId: 'resendInvitation',
    method: 'POST',
    path: '/users/:id/invitation',
    summary: 'Send a new join link (the old one stops working)',
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    responses: { 200: User },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'revokeInvitation',
    method: 'DELETE',
    path: '/users/:id/invitation',
    summary: 'Revoke an invitation and remove the account that never joined',
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    responses: { 204: null },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'disableUser',
    method: 'POST',
    path: '/users/:id/disable',
    summary: 'Disable an account and end all its sessions',
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    responses: { 200: User },
    requirements: ['FR-AUTH-01', 'FR-AUTH-04'],
  },
  {
    operationId: 'enableUser',
    method: 'POST',
    path: '/users/:id/enable',
    summary: 'Enable a disabled account',
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    responses: { 200: User },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'sendPasswordReset',
    method: 'POST',
    path: '/users/:id/password-reset',
    summary: 'Email a single-use password reset link',
    tag: 'users',
    auth: true,
    admin: true,
    params: UserIdParams,
    responses: { 200: AccountLink },
    requirements: ['FR-AUTH-01', 'NFR-SEC-02'],
  },
  {
    operationId: 'listAccountEvents',
    method: 'GET',
    path: '/account-events',
    summary: 'Account changes (admin only, cursor paged)',
    tag: 'users',
    auth: true,
    admin: true,
    query: AccountEventsQuery,
    responses: { 200: AccountEventPage },
    requirements: ['FR-LOG-04'],
  },
  {
    operationId: 'getJoinInfo',
    method: 'POST',
    path: '/auth/join/info',
    summary: 'Who a join link is for (410 once used or expired)',
    tag: 'auth',
    auth: false,
    body: AccountTokenRequest,
    responses: { 200: AccountTokenInfo },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'completeJoin',
    method: 'POST',
    path: '/auth/join',
    summary: 'Join with the link: set a password or use Google, and sign in',
    tag: 'auth',
    auth: false,
    body: CompleteJoinRequest,
    responses: { 200: LoginResponse },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'getPasswordReset',
    method: 'POST',
    path: '/auth/reset/info',
    summary: 'Who a reset link is for (410 once used or expired)',
    tag: 'auth',
    auth: false,
    body: AccountTokenRequest,
    responses: { 200: AccountTokenInfo },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'completePasswordReset',
    method: 'POST',
    path: '/auth/reset',
    summary: 'Set a new password with a reset link; signs out all sessions',
    tag: 'auth',
    auth: false,
    body: CompletePasswordResetRequest,
    responses: { 204: null },
    requirements: ['FR-AUTH-01', 'NFR-SEC-02'],
  },
  {
    operationId: 'startGoogleSignIn',
    method: 'GET',
    path: '/auth/google/start',
    summary: 'Redirect to Google (web sign-in and join, http://localhost only)',
    tag: 'auth',
    auth: false,
    redirect: true,
    query: GoogleStartQuery,
    responses: { 302: null },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'completeGoogleSignIn',
    method: 'GET',
    path: '/auth/google/callback',
    summary: 'Where Google sends the browser back; redirects into the web app',
    tag: 'auth',
    auth: false,
    redirect: true,
    query: GoogleCallbackQuery,
    responses: { 302: null },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'googleSignIn',
    method: 'POST',
    path: '/auth/google/token',
    summary: 'Sign in with a Google ID token (linked accounts only)',
    tag: 'auth',
    auth: false,
    body: GoogleTokenRequest,
    responses: { 200: LoginResponse },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'linkGoogle',
    method: 'POST',
    path: '/auth/google/link',
    summary: 'Link a Google account to yourself',
    tag: 'auth',
    auth: true,
    body: LinkGoogleRequest,
    responses: { 200: LinkGoogleResponse },
    requirements: ['FR-AUTH-01'],
  },
  {
    operationId: 'unlinkGoogle',
    method: 'DELETE',
    path: '/auth/google/link',
    summary: 'Unlink your Google account',
    tag: 'auth',
    auth: true,
    responses: { 204: null },
    requirements: ['FR-AUTH-01'],
  },
  // ---- user groups and device-group access (admin, ADR-0015) ----
  {
    operationId: 'listUserGroups',
    method: 'GET',
    path: '/user-groups',
    summary: 'List user groups with their members and grants',
    tag: 'users',
    auth: true,
    manage: 'network',
    responses: { 200: UserGroupList },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'createUserGroup',
    method: 'POST',
    path: '/user-groups',
    summary: 'Create a user group',
    tag: 'users',
    auth: true,
    manage: 'network',
    body: CreateUserGroupRequest,
    responses: { 201: UserGroup },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'updateUserGroup',
    method: 'PATCH',
    path: '/user-groups/:id',
    summary: 'Rename or describe a user group',
    tag: 'users',
    auth: true,
    manage: 'network',
    params: UserGroupIdParams,
    body: UpdateUserGroupRequest,
    responses: { 200: UserGroup },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'deleteUserGroup',
    method: 'DELETE',
    path: '/user-groups/:id',
    summary: 'Delete a user group (accounts and device groups are kept)',
    tag: 'users',
    auth: true,
    manage: 'network',
    params: UserGroupIdParams,
    responses: { 204: null },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'setUserGroupMembers',
    method: 'PUT',
    path: '/user-groups/:id/members',
    summary: 'Replace the members of a user group',
    tag: 'users',
    auth: true,
    manage: 'network',
    params: UserGroupIdParams,
    body: SetUserGroupMembersRequest,
    responses: { 200: UserGroup },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  {
    operationId: 'setUserGroupGrants',
    method: 'PUT',
    path: '/user-groups/:id/grants',
    summary:
      'Replace the device groups a user group may use (new device groups are never granted automatically)',
    tag: 'users',
    auth: true,
    manage: 'network',
    params: UserGroupIdParams,
    body: SetUserGroupGrantsRequest,
    responses: { 200: UserGroup },
    requirements: ['FR-AUTH-01', 'NFR-SEC-01'],
  },
  // ---- networks ----
  {
    operationId: 'listNetworks',
    method: 'GET',
    path: '/networks',
    summary: 'Your networks, with your role in each',
    tag: 'networks',
    auth: true,
    responses: { 200: NetworkList },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'createNetwork',
    method: 'POST',
    path: '/networks',
    summary: 'Create a network and become its admin (hub owner, or with a hub code)',
    tag: 'networks',
    auth: true,
    body: CreateNetworkRequest,
    responses: { 201: CreateNetworkResponse },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'updateNetwork',
    method: 'PATCH',
    path: '/networks/:id',
    summary: 'Rename a network or require approval of new members',
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkIdParams,
    body: UpdateNetworkRequest,
    responses: { 200: Network },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'deleteNetwork',
    method: 'DELETE',
    path: '/networks/:id',
    summary: 'Delete a network that has no devices (name repeated)',
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkIdParams,
    body: DeleteNetworkRequest,
    responses: { 204: null },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'listNetworkMembers',
    method: 'GET',
    path: '/networks/:id/members',
    summary: 'Members of a network',
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkIdParams,
    responses: { 200: NetworkMemberList },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'updateNetworkMember',
    method: 'PATCH',
    path: '/networks/:id/members/:userId',
    summary: "Change a member's role, or approve them",
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkMemberParams,
    body: UpdateNetworkMemberRequest,
    responses: { 200: NetworkMember },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'removeNetworkMember',
    method: 'DELETE',
    path: '/networks/:id/members/:userId',
    summary: 'Remove a member; anyone may remove themselves',
    tag: 'networks',
    auth: true,
    params: NetworkMemberParams,
    responses: { 204: null },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'listHubNetworks',
    method: 'GET',
    path: '/hub/networks',
    summary: 'Every network, with admins and counts (hub owner)',
    tag: 'networks',
    auth: true,
    admin: true,
    responses: { 200: HubNetworkList },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'addHubNetworkAdmin',
    method: 'POST',
    path: '/hub/networks/:id/admins',
    summary: 'Name an admin for a network left without an active one (hub owner)',
    tag: 'networks',
    auth: true,
    admin: true,
    params: NetworkIdParams,
    body: AddNetworkAdminRequest,
    responses: { 200: HubNetwork },
    requirements: ['NFR-SEC-01'],
  },
  // ---- access codes (2.3.0, ADR-0016) ----
  {
    operationId: 'previewJoinCode',
    method: 'POST',
    path: '/networks/join/preview',
    summary: 'Which network a join code is for',
    tag: 'networks',
    auth: true,
    body: JoinCodeRequest,
    responses: { 200: JoinPreview },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'joinNetwork',
    method: 'POST',
    path: '/networks/join',
    summary: 'Join a network with its code (may wait for approval)',
    tag: 'networks',
    auth: true,
    body: JoinCodeRequest,
    responses: { 200: NetworkMembership },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'getJoinCode',
    method: 'GET',
    path: '/networks/:id/join-code',
    summary: 'Expiry and uses left of the join code',
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkIdParams,
    responses: { 200: JoinCodeStatus },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'createJoinCode',
    method: 'POST',
    path: '/networks/:id/join-code',
    summary: 'Make a new join code (shown once); the old one stops working',
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkIdParams,
    body: MakeJoinCodeRequest,
    responses: { 201: IssuedJoinCode },
    requirements: ['NFR-SEC-01', 'NFR-SEC-02'],
  },
  {
    operationId: 'revokeJoinCode',
    method: 'DELETE',
    path: '/networks/:id/join-code',
    summary: 'Revoke the join code',
    tag: 'networks',
    auth: true,
    manage: 'network',
    params: NetworkIdParams,
    responses: { 204: null },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'listHubCodes',
    method: 'GET',
    path: '/hub/codes',
    summary: 'Unused hub codes (hub owner)',
    tag: 'networks',
    auth: true,
    admin: true,
    responses: { 200: HubCodeList },
    requirements: ['NFR-SEC-01'],
  },
  {
    operationId: 'createHubCode',
    method: 'POST',
    path: '/hub/codes',
    summary: 'Make a hub code: one use, 24 hours (hub owner)',
    tag: 'networks',
    auth: true,
    admin: true,
    responses: { 201: IssuedHubCode },
    requirements: ['NFR-SEC-01', 'NFR-SEC-02'],
  },
  {
    operationId: 'revokeHubCode',
    method: 'DELETE',
    path: '/hub/codes/:id',
    summary: 'Revoke a hub code (hub owner)',
    tag: 'networks',
    auth: true,
    admin: true,
    params: HubCodeIdParams,
    responses: { 204: null },
    requirements: ['NFR-SEC-01'],
  },
  // ---- devices ----
  {
    operationId: 'listDevices',
    method: 'GET',
    path: '/devices',
    summary: 'List devices (optionally with state)',
    tag: 'devices',
    auth: true,
    query: DeviceListQuery,
    responses: { 200: DeviceListResponse },
    requirements: ['FR-UI-03', 'FR-RT-04'],
  },
  {
    operationId: 'createDevice',
    method: 'POST',
    path: '/devices',
    summary: 'Register a device',
    tag: 'devices',
    auth: true,
    manage: 'network',
    body: CreateDeviceRequest,
    responses: { 201: Device },
    requirements: ['FR-DEV-01', 'FR-DEV-02', 'FR-DEV-03'],
  },
  {
    operationId: 'getDevice',
    method: 'GET',
    path: '/devices/:id',
    summary: 'Get a device with its state',
    tag: 'devices',
    auth: true,
    params: DeviceIdParams,
    responses: { 200: Device },
    requirements: ['FR-UI-04'],
  },
  {
    operationId: 'updateDevice',
    method: 'PATCH',
    path: '/devices/:id',
    summary: 'Update device metadata',
    tag: 'devices',
    auth: true,
    manage: 'network',
    params: DeviceIdParams,
    body: UpdateDeviceRequest,
    responses: { 200: Device },
    requirements: ['FR-DEV-04'],
  },
  {
    operationId: 'deleteDevice',
    method: 'DELETE',
    path: '/devices/:id',
    summary: 'Remove a device',
    tag: 'devices',
    auth: true,
    manage: 'network',
    params: DeviceIdParams,
    responses: { 204: null },
    requirements: ['FR-DEV-05'],
  },
  {
    operationId: 'getDeviceState',
    method: 'GET',
    path: '/devices/:id/state',
    summary: 'Get device state',
    tag: 'devices',
    auth: true,
    params: DeviceIdParams,
    responses: { 200: DeviceState },
    requirements: ['FR-UI-04', 'NFR-REL-04'],
  },
  // ---- real devices over UDP (ADR-0013) ----
  {
    operationId: 'provisionUdpDevice',
    method: 'POST',
    path: '/devices/udp/provision',
    summary: 'Register a UDP device and issue its key (shown once)',
    tag: 'devices',
    auth: true,
    manage: 'network',
    body: ProvisionUdpDeviceRequest,
    responses: { 201: UdpDeviceCredentials },
    requirements: ['FR-DEV-01', 'NFR-SEC-02'],
  },
  {
    operationId: 'rotateUdpDeviceKey',
    method: 'POST',
    path: '/devices/:id/udp/rotate-key',
    summary: 'Replace a UDP device key (shown once); the old key and session stop working',
    tag: 'devices',
    auth: true,
    manage: 'network',
    params: DeviceIdParams,
    responses: { 200: UdpDeviceCredentials },
    requirements: ['FR-DEV-04', 'NFR-SEC-02'],
  },
  {
    operationId: 'revokeUdpDeviceKey',
    method: 'DELETE',
    path: '/devices/:id/udp/key',
    summary: 'Revoke a UDP device key; the device can no longer connect',
    tag: 'devices',
    auth: true,
    manage: 'network',
    params: DeviceIdParams,
    responses: { 204: null },
    requirements: ['FR-DEV-05', 'NFR-SEC-02'],
  },
  // ---- commands ----
  {
    operationId: 'executeCommand',
    method: 'POST',
    path: '/devices/:id/commands',
    summary: 'Execute a command on a device',
    tag: 'commands',
    auth: true,
    params: DeviceIdParams,
    body: CommandRequest,
    responses: { 200: CommandRecord, 202: CommandRecord },
    requirements: ['FR-CMD-01', 'FR-CMD-02', 'FR-CMD-03', 'FR-CMD-04', 'FR-CMD-07', 'NFR-SEC-04'],
  },
  {
    operationId: 'listDeviceCommands',
    method: 'GET',
    path: '/devices/:id/commands',
    summary: 'Command history of a device',
    tag: 'commands',
    auth: true,
    params: DeviceIdParams,
    query: CommandHistoryQuery,
    responses: { 200: CommandPage },
    requirements: ['FR-CMD-05', 'WBS-2.8.2'],
  },
  {
    operationId: 'getCommand',
    method: 'GET',
    path: '/commands/:id',
    summary: 'Get one command',
    tag: 'commands',
    auth: true,
    params: CommandIdParams,
    responses: { 200: CommandRecord },
    requirements: ['FR-CMD-05'],
  },
  // ---- groups ----
  {
    operationId: 'listGroups',
    method: 'GET',
    path: '/groups',
    summary: 'List groups',
    tag: 'groups',
    auth: true,
    responses: { 200: GroupListResponse },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'createGroup',
    method: 'POST',
    path: '/groups',
    summary: 'Create a group',
    tag: 'groups',
    auth: true,
    manage: 'network',
    body: CreateGroupRequest,
    responses: { 201: Group },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'updateGroup',
    method: 'PATCH',
    path: '/groups/:id',
    summary: 'Rename or describe a group',
    tag: 'groups',
    auth: true,
    manage: 'network',
    params: GroupIdParams,
    body: UpdateGroupRequest,
    responses: { 200: Group },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'deleteGroup',
    method: 'DELETE',
    path: '/groups/:id',
    summary: 'Delete a group (devices are kept)',
    tag: 'groups',
    auth: true,
    manage: 'network',
    params: GroupIdParams,
    responses: { 204: null },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'setGroupMembers',
    method: 'PUT',
    path: '/groups/:id/members',
    summary: 'Replace group membership',
    tag: 'groups',
    auth: true,
    manage: 'network',
    params: GroupIdParams,
    body: SetGroupMembersRequest,
    responses: { 200: Group },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'addGroupMembers',
    method: 'POST',
    path: '/groups/:id/members',
    summary: 'Add devices to a group (moves them out of their old group)',
    tag: 'groups',
    auth: true,
    manage: 'network',
    params: GroupIdParams,
    body: AddGroupMembersRequest,
    responses: { 200: GroupMembershipChange },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'removeGroupMember',
    method: 'DELETE',
    path: '/groups/:id/members/:deviceId',
    summary: 'Take a device out of a group (it becomes ungrouped)',
    tag: 'groups',
    auth: true,
    manage: 'network',
    params: GroupMemberParams,
    responses: { 200: GroupMembershipChange },
    requirements: ['FR-DEV-07'],
  },
  {
    operationId: 'executeGroupCommand',
    method: 'POST',
    path: '/groups/:id/commands',
    summary: 'Set one capability on every member of a group (each member gets its own command)',
    tag: 'groups',
    auth: true,
    params: GroupIdParams,
    body: GroupCommandRequest,
    responses: { 202: GroupCommandResponse },
    requirements: ['FR-DEV-07', 'FR-CMD-01', 'FR-CMD-04'],
  },
  // ---- discovery ----
  {
    operationId: 'scanDiscovery',
    method: 'POST',
    path: '/discovery/scan',
    summary: 'Run discovery and return candidates',
    tag: 'discovery',
    auth: true,
    manage: 'network',
    body: ScanRequest,
    responses: { 200: CandidateListResponse },
    requirements: ['FR-DISC-01', 'FR-DISC-02'],
  },
  {
    operationId: 'listCandidates',
    method: 'GET',
    path: '/discovery/candidates',
    summary: 'List discovered candidates',
    tag: 'discovery',
    auth: true,
    manage: 'network',
    responses: { 200: CandidateListResponse },
    requirements: ['FR-DISC-01'],
  },
  {
    operationId: 'approveCandidate',
    method: 'POST',
    path: '/discovery/candidates/:id/approve',
    summary: 'Approve a candidate and register it as a device',
    tag: 'discovery',
    auth: true,
    manage: 'network',
    params: CandidateIdParams,
    body: ApproveCandidateRequest,
    responses: { 201: Device },
    requirements: ['FR-DISC-05'],
  },
  {
    operationId: 'rejectCandidate',
    method: 'POST',
    path: '/discovery/candidates/:id/reject',
    summary: 'Reject a candidate',
    tag: 'discovery',
    auth: true,
    manage: 'network',
    params: CandidateIdParams,
    responses: { 204: null },
    requirements: ['FR-DISC-05'],
  },
  // ---- events ----
  {
    operationId: 'listEvents',
    method: 'GET',
    path: '/events',
    summary: 'Recent events (cursor paged)',
    tag: 'events',
    auth: true,
    query: EventsQuery,
    responses: { 200: EventPage },
    requirements: ['FR-LOG-04'],
  },
  // ---- simulator ----
  {
    operationId: 'listSimulatorProfiles',
    method: 'GET',
    path: '/simulator/profiles',
    summary: 'Built-in simulated device profiles',
    tag: 'simulator',
    auth: true,
    responses: { 200: SimulatorProfileList },
    requirements: ['FR-SIM-01', 'FR-SIM-02'],
  },
  {
    operationId: 'setSimulatorConnectivity',
    method: 'POST',
    path: '/simulator/devices/:id/connectivity',
    summary: 'Take a simulated device online or offline',
    tag: 'simulator',
    auth: true,
    manage: 'network',
    params: DeviceIdParams,
    body: SimConnectivityRequest,
    responses: { 200: Device },
    requirements: ['FR-SIM-05'],
  },
];

/** Public or sensitive routes the hub limits per IP (ADR-0006, ADR-0014). */
export const RATE_LIMITED_OPERATIONS: readonly string[] = [
  'login',
  'completeSetup',
  'register',
  'getJoinInfo',
  'completeJoin',
  'getPasswordReset',
  'completePasswordReset',
  'startGoogleSignIn',
  'completeGoogleSignIn',
  'googleSignIn',
  'linkGoogle',
];

/** Error responses every route may return (added to OpenAPI automatically). */
export function errorStatusesFor(route: RouteDef): number[] {
  const s = new Set<number>([500]);
  if (route.auth) s.add(401);
  if (route.body || route.query || route.params) s.add(400);
  if (route.params) s.add(404);
  if (route.operationId === 'login') {
    s.add(401); // wrong username or password (TST-003-F6)
    s.add(429);
  }
  if (route.admin || route.manage) s.add(403);
  // Someone else's membership needs network administration.
  if (route.operationId === 'removeNetworkMember') s.add(403);
  if (
    ['deleteNetwork', 'updateNetworkMember', 'removeNetworkMember', 'addHubNetworkAdmin'].includes(
      route.operationId,
    )
  )
    s.add(409); // devices left, the last admin, or the network still has an active admin
  if (route.operationId === 'completeSetup') {
    s.add(403); // wrong setup code
    s.add(409); // already set up
    s.add(429);
  }
  if (route.operationId === 'changePassword') {
    s.add(403); // wrong current password
    s.add(429);
  }
  if (route.operationId === 'signup') {
    s.add(403); // sign-up is off
    s.add(409); // no first account yet, the username is taken, or the hub is full
    s.add(429);
  }
  if (['createNetwork', 'previewJoinCode', 'joinNetwork'].includes(route.operationId)) {
    s.add(403); // the code is not valid
    s.add(429);
  }
  // Too many networks for the account, or too many devices for the network.
  if (
    ['createNetwork', 'createDevice', 'provisionUdpDevice', 'approveCandidate'].includes(
      route.operationId,
    )
  )
    s.add(409);
  const op = route.operationId;
  if (
    [
      'createUser',
      'updateUser',
      'deleteUser',
      'resetUserPassword',
      'resendInvitation',
      'revokeInvitation',
      'disableUser',
      'enableUser',
      'sendPasswordReset',
      'completeJoin',
      'googleSignIn',
      'linkGoogle',
      'unlinkGoogle',
    ].includes(op)
  )
    s.add(409);
  if (['getJoinInfo', 'completeJoin', 'getPasswordReset', 'completePasswordReset'].includes(op))
    s.add(410); // used, replaced or expired link
  if (['completeJoin', 'googleSignIn', 'linkGoogle'].includes(op)) {
    s.add(403); // Google account not invited / not linked / another email
    s.add(502); // Google's signing keys could not be fetched
  }
  if (op === 'googleSignIn') s.add(401); // the ID token does not verify
  if (RATE_LIMITED_OPERATIONS.includes(op)) s.add(429);
  // UDP (or the relay) not configured, or not a UDP device.
  if (['provisionUdpDevice', 'rotateUdpDeviceKey', 'revokeUdpDeviceKey'].includes(op)) s.add(422);
  if (['createUserGroup', 'updateUserGroup'].includes(op)) s.add(409); // name taken
  if (route.operationId === 'executeCommand') {
    s.add(409);
    s.add(422);
  }
  if (route.operationId === 'executeGroupCommand') {
    s.add(409); // the idempotency key was used for a different command on a member
    s.add(422); // no member can write the capability
  }
  if (
    [
      'createDevice',
      'updateDevice',
      'createGroup',
      'updateGroup',
      'setGroupMembers',
      'approveCandidate',
    ].includes(route.operationId)
  ) {
    s.add(409);
    s.add(422);
  }
  return [...s].sort();
}
