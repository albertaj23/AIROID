import { http, HttpResponse, type HttpHandler } from 'msw/http';
import { fixture } from './fixtures';

/** Matches the API on any origin (jsdom serves the app from http://localhost). */
export const api = (path: string) => `*/api/v1${path}`;

export interface RecordedRequest {
  method: string;
  path: string;
  search: string;
  body: unknown;
}

/** Every request the default handlers saw, in order (reset per test via `requests.length = 0`). */
export const requests: RecordedRequest[] = [];

/** Records a request (wired to the MSW `request:start` event, so overrides are recorded too). */
export async function record(request: Request): Promise<void> {
  const url = new URL(request.url);
  let body: unknown;
  const text = await request.clone().text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  requests.push({ method: request.method, path: url.pathname, search: url.search, body });
}

const json = (name: string, status = 200) => HttpResponse.json(fixture(name) as object, { status });
const empty = () => new HttpResponse(null, { status: 204 });

/** One handler per contract route (the browser redirects aside), each answering with a golden fixture. */
export function defaultHandlers(): HttpHandler[] {
  const h = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    respond: () => Response,
  ) => http[method](api(path), () => respond());
  return [
    h('get', '/health', () => json('HealthResponse.ok')),
    h('get', '/server/info', () => json('ServerInfo.lan')),
    h('post', '/auth/login', () => json('LoginResponse.web')),
    h('post', '/auth/logout', empty),
    h('get', '/auth/me', () => json('MeResponse.basic')),
    h('get', '/auth/setup', () => json('SetupStatus.done')),
    h('post', '/auth/setup', () => json('LoginResponse.web')),
    h('post', '/auth/password', empty),
    h('get', '/auth/sessions', () => json('SessionList.two')),
    h('post', '/auth/sessions/revoke-others', () => json('RevokeOthersResponse.one')),
    h('delete', '/auth/sessions/:id', empty),
    h('get', '/users', () => json('UserList.two')),
    h('post', '/users', () => json('User.member', 201)),
    h('patch', '/users/:id', () => json('User.member')),
    h('delete', '/users/:id', empty),
    h('post', '/users/:id/password', empty),
    h('post', '/users/:id/invitation', () => json('User.invited')),
    h('delete', '/users/:id/invitation', empty),
    h('post', '/users/:id/disable', () => json('User.member')),
    h('post', '/users/:id/enable', () => json('User.member')),
    h('post', '/users/:id/password-reset', () => json('AccountLink.queued')),
    h('get', '/account-events', () => json('AccountEventPage.basic')),
    h('post', '/auth/join/info', () => json('AccountTokenInfo.basic')),
    h('post', '/auth/join', () => json('LoginResponse.web')),
    h('post', '/auth/reset/info', () => json('AccountTokenInfo.basic')),
    h('post', '/auth/reset', empty),
    h('post', '/auth/google/token', () => json('LoginResponse.web')),
    h('post', '/auth/google/link', () => json('LinkGoogleResponse.linked')),
    h('delete', '/auth/google/link', empty),
    h('get', '/networks', () => json('NetworkList.basic')),
    h('post', '/networks', () => json('CreateNetworkResponse.basic', 201)),
    h('patch', '/networks/:id', () => json('Network.home')),
    h('delete', '/networks/:id', empty),
    h('get', '/networks/:id/members', () => json('NetworkMemberList.basic')),
    h('patch', '/networks/:id/members/:userId', () => json('NetworkMember.pending')),
    h('delete', '/networks/:id/members/:userId', empty),
    h('post', '/auth/signup', () => json('LoginResponse.web')),
    h('post', '/auth/forgot', () => json('AcceptedResponse.basic', 202)),
    h('post', '/auth/email', () => json('AcceptedResponse.basic', 202)),
    h('post', '/auth/email/resend', () => json('AcceptedResponse.basic', 202)),
    h('post', '/auth/email/verify', empty),
    h('delete', '/auth/me', empty),
    h('post', '/auth/google/nonce', () => json('GoogleNonce.basic')),
    h('post', '/auth/google/signup/info', () => json('GoogleSignupOffer.web')),
    h('post', '/auth/google/signup', () => json('LoginResponse.web')),
    h('get', '/networks/:id/bridges', () => json('BridgeList.basic')),
    h('post', '/networks/:id/bridges', () => json('IssuedBridge.basic', 201)),
    h('delete', '/networks/:id/bridges/:bridgeId', empty),
    h('post', '/networks/join/preview', () => json('JoinPreview.basic')),
    h('post', '/networks/join', () => json('NetworkMembership.member')),
    h('get', '/networks/:id/join-code', () => json('JoinCodeStatus.active')),
    h('post', '/networks/:id/join-code', () => json('IssuedJoinCode.basic', 201)),
    h('delete', '/networks/:id/join-code', empty),
    h('get', '/hub/codes', () => json('HubCodeList.basic')),
    h('post', '/hub/codes', () => json('IssuedHubCode.basic', 201)),
    h('delete', '/hub/codes/:id', empty),
    h('get', '/hub/networks', () => json('HubNetworkList.basic')),
    h('post', '/hub/networks/:id/admins', () => json('HubNetwork.basic')),
    h('get', '/user-groups', () => json('UserGroupList.basic')),
    h('post', '/user-groups', () => json('UserGroup.basic', 201)),
    h('patch', '/user-groups/:id', () => json('UserGroup.basic')),
    h('delete', '/user-groups/:id', empty),
    h('put', '/user-groups/:id/members', () => json('UserGroup.basic')),
    h('put', '/user-groups/:id/grants', () => json('UserGroup.basic')),
    h('get', '/devices', () => json('DeviceListResponse.with_state')),
    h('post', '/devices', () => json('Device.with_state', 201)),
    h('get', '/devices/:id', () => json('Device.with_state')),
    h('patch', '/devices/:id', () => json('Device.with_state')),
    h('delete', '/devices/:id', empty),
    h('post', '/devices/udp/provision', () => json('UdpDeviceCredentials.direct', 201)),
    h('post', '/devices/:id/udp/rotate-key', () => json('UdpDeviceCredentials.direct')),
    h('delete', '/devices/:id/udp/key', empty),
    h('get', '/devices/:id/state', () => json('DeviceState.confirmed')),
    h('post', '/devices/:id/commands', () => json('CommandRecord.succeeded')),
    h('get', '/devices/:id/commands', () => json('CommandPage.basic')),
    h('get', '/commands/:id', () => json('CommandRecord.succeeded')),
    h('get', '/groups', () => json('GroupListResponse.basic')),
    h('post', '/groups', () => json('Group.bedroom', 201)),
    h('patch', '/groups/:id', () => json('Group.bedroom')),
    h('delete', '/groups/:id', empty),
    h('put', '/groups/:id/members', () => json('Group.bedroom')),
    h('post', '/groups/:id/members', () => json('GroupMembershipChange.added')),
    h('delete', '/groups/:id/members/:deviceId', () => json('GroupMembershipChange.removed')),
    h('post', '/groups/:id/commands', () => json('GroupCommandResponse.mixed', 202)),
    h('post', '/discovery/scan', () => json('CandidateListResponse.basic')),
    h('get', '/discovery/candidates', () => json('CandidateListResponse.basic')),
    h('post', '/discovery/candidates/:id/approve', () => json('Device.light', 201)),
    h('post', '/discovery/candidates/:id/reject', empty),
    h('get', '/events', () => json('EventPage.basic')),
    h('get', '/simulator/profiles', () => json('SimulatorProfileList.basic')),
    h('post', '/simulator/devices/:id/connectivity', () => json('Device.light')),
  ];
}

/** An error response built from a contract fixture. */
export function errorFrom(name: string, status: number) {
  return HttpResponse.json(fixture(name) as object, { status });
}

export { http, HttpResponse };
