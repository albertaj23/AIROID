# Nexus API Specification

> **Generated** by `contracts/scripts/generate.ts` from the zod schemas in `contracts/src`. Do not edit by hand.
> Contract version **2.4.0** · base path `/api/v1` · realtime protocol **1** at `/api/v1/ws`.

Authentication: web uses the HttpOnly `nexus_session` cookie; Android sends `Authorization: Bearer <token>` (ADR-0003). Errors are `{ "error": ErrorBody }` (see codes below).

## Changes in 2.2.0

Networks, all additive. Device groups, devices, user groups and history each belong to one network, and administration is per network.

- New routes: `/networks`, `/networks/:id`, `/networks/:id/members`, `/networks/:id/members/:userId`, `/hub/networks`, `/hub/networks/:id/admins`.
- `Device`, `Group` and `UserGroup` gain `networkId`; `GET /auth/me` `access` gains `networks`. `access.admin` now means “administers at least one network”; `user.role` means hub owner.
- Create requests for devices, device groups, user groups, discovery approval and UDP provisioning take an optional `networkId`. Left out, it is the only network the caller administers, or **400** when there are several.
- `POST /users` takes an optional `networkId`: the network the invited person joins. `GET /events` takes a `networkId` filter.
- The hub owner no longer sees devices in networks they do not belong to.

## Changes in 2.1.0

Linking a Google account needs the current password (threat model R-1, ADR-0014 addendum).

- `POST /auth/google/link` takes `currentPassword`. An account that has a password must send it: missing is **400** (`field: currentPassword`), wrong is **403**. On the web it is checked before the redirect starts. A Google-only account (no password) sends none.
- `GET /auth/me` `google` adds `email` (the linked Google address) and `hasPassword`.
- When an admin changes an account’s email, its Google link is removed (R-2): the old address can no longer sign in.

## Changes in 2.0.0

A major version (ADR-0014): the invite-code routes are gone.

- Removed: `POST /auth/register`, `GET /invites`, `POST /invites`, `DELETE /invites/:id` (`register`, `listInvites`, `createInvite`, `revokeInvite`), with their schemas and the `inv_` id prefix. They now answer 404.
- Accounts are made by an admin with `POST /users`: by email invitation (no `password`), or `active` at once with a `password`.
- The realtime protocol stays at 1 and every other route is unchanged.

## Access control (ADR-0015, networks in 2.2.0)

A network’s admins see and manage everything in it. A member sees and controls only the device groups granted to at least one of their user groups in that network, and the devices in them; ungrouped devices are for admins. A pending member, and an account in no network, see nothing.

- A network, device, device group or user group outside the caller’s access answers **404**, exactly like an unknown id. Ids in request bodies must belong to the target network; a foreign id is answered like an unknown one (**400**). Lists (`/devices`, `/groups`, `/events`) cover all of the caller’s networks and are filtered. Events that belong to no network are for the hub owner.
- Network management routes answer **403**, before the request is validated, to accounts that administer no network; an admin of one network gets **403** on an object they can see in another but do not administer. Account and hub routes answer **403** to everyone but the hub owner.
- In a network made from 2.2.0 on, the “Everyone” user group gives new members every device group until an admin narrows it. Other user groups are granted nothing automatically.
- `GET /auth/me` returns `access: { admin, deviceGroupIds, networks }`.
- Realtime connections only receive messages about what they may see. When that changes, `access.changed` (same `access` body) is sent: resnapshot, and drop what is no longer listed.

## Endpoints

| Method | Path | Auth | Request | Responses | Summary | Requirements |
|---|---|---|---|---|---|---|
| GET | `/health` | no | — | 200 HealthResponse | Server health | WBS-2.1.5 |
| GET | `/server/info` | yes | — | 200 ServerInfo | Server identity, boot id and reachable URLs | FR-UI-07, SRS-8.1 |
| POST | `/auth/login` | no | body: LoginRequest | 200 LoginResponse | Authenticate and start a session | FR-AUTH-01 |
| POST | `/auth/logout` | yes | — | 204 (empty) | Terminate the current session | FR-AUTH-04 |
| GET | `/auth/me` | yes | — | 200 MeResponse | Current user and session | FR-AUTH-02 |
| POST | `/auth/signup` | no | body: SignupRequest | 200 LoginResponse | Create an account in no network and sign in (when sign-up is on) | FR-AUTH-01, NFR-SEC-01 |
| GET | `/auth/setup` | no | — | 200 SetupStatus | Whether the hub still needs its first account, and whether a setup code is needed | FR-AUTH-01 |
| POST | `/auth/setup` | no | body: SetupRequest | 200 LoginResponse | Create the first admin account and sign in (only while no account exists) | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/password` | yes | body: ChangePasswordRequest | 204 (empty) | Change your own password; signs out your other sessions | FR-AUTH-01, NFR-SEC-02 |
| GET | `/auth/sessions` | yes | — | 200 SessionList | Your signed-in browsers and phones | FR-AUTH-04 |
| DELETE | `/auth/sessions/:id` | yes | params: id | 204 (empty) | Sign out one of your sessions | FR-AUTH-04 |
| POST | `/auth/sessions/revoke-others` | yes | — | 200 RevokeOthersResponse | Sign out every session but this one | FR-AUTH-04 |
| GET | `/users` | yes | — | 200 UserList | List accounts | FR-AUTH-01 |
| POST | `/users` | yes | body: CreateUserRequest | 201 User | Create an account | FR-AUTH-01 |
| PATCH | `/users/:id` | yes | params: id<br>body: UpdateUserRequest | 200 User | Change an account's role (the last admin can't be demoted) | FR-AUTH-01 |
| DELETE | `/users/:id` | yes | params: id | 204 (empty) | Remove an account and its sessions (not yourself, not the last admin) | FR-AUTH-01, FR-AUTH-04 |
| POST | `/users/:id/password` | yes | params: id<br>body: ResetPasswordRequest | 204 (empty) | Set a user's password; signs out all of their sessions | FR-AUTH-01, NFR-SEC-02 |
| POST | `/users/:id/invitation` | yes | params: id | 200 User | Send a new join link (the old one stops working) | FR-AUTH-01 |
| DELETE | `/users/:id/invitation` | yes | params: id | 204 (empty) | Revoke an invitation and remove the account that never joined | FR-AUTH-01 |
| POST | `/users/:id/disable` | yes | params: id | 200 User | Disable an account and end all its sessions | FR-AUTH-01, FR-AUTH-04 |
| POST | `/users/:id/enable` | yes | params: id | 200 User | Enable a disabled account | FR-AUTH-01 |
| POST | `/users/:id/password-reset` | yes | params: id | 200 AccountLink | Email a single-use password reset link | FR-AUTH-01, NFR-SEC-02 |
| GET | `/account-events` | yes | query: limit, before | 200 AccountEventPage | Account changes (admin only, cursor paged) | FR-LOG-04 |
| POST | `/auth/join/info` | no | body: AccountTokenRequest | 200 AccountTokenInfo | Who a join link is for (410 once used or expired) | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/join` | no | body: CompleteJoinRequest | 200 LoginResponse | Join with the link: set a password or use Google, and sign in | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/reset/info` | no | body: AccountTokenRequest | 200 AccountTokenInfo | Who a reset link is for (410 once used or expired) | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/reset` | no | body: CompletePasswordResetRequest | 204 (empty) | Set a new password with a reset link; signs out all sessions | FR-AUTH-01, NFR-SEC-02 |
| GET | `/auth/google/start` | no | query: join | 302 (empty) | Redirect to Google (web sign-in and join, http://localhost only) | FR-AUTH-01 |
| GET | `/auth/google/callback` | no | query: code, state, error | 302 (empty) | Where Google sends the browser back; redirects into the web app | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/google/token` | no | body: GoogleTokenRequest | 200 GoogleSignInResponse | Sign in with a Google ID token (linked accounts; may offer sign-up) | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/google/link` | yes | body: LinkGoogleRequest | 200 LinkGoogleResponse | Link a Google account to yourself | FR-AUTH-01 |
| DELETE | `/auth/google/link` | yes | — | 204 (empty) | Unlink your Google account | FR-AUTH-01 |
| POST | `/auth/forgot` | no | body: ForgotPasswordRequest | 202 AcceptedResponse | Ask for a password reset link (same answer for any input) | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/email` | yes | body: SetEmailRequest | 202 AcceptedResponse | Set or change your own email; counts once verified | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/email/resend` | yes | — | 202 AcceptedResponse | Send the verification link again | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/email/verify` | no | body: AccountTokenRequest | 204 (empty) | Confirm an email address with the link | FR-AUTH-01, NFR-SEC-01 |
| DELETE | `/auth/me` | yes | body: DeleteAccountRequest | 204 (empty) | Delete your own account | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/google/nonce` | no | — | 200 GoogleNonce | A nonce for the next Google ID token | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/google/signup/info` | no | body: GoogleSignupInfoRequest | 200 GoogleSignupOffer | Read the sign-up ticket | FR-AUTH-01, NFR-SEC-01 |
| POST | `/auth/google/signup` | no | body: GoogleSignupRequest | 200 LoginResponse | Create the account with a username and sign in | FR-AUTH-01, NFR-SEC-01 |
| GET | `/user-groups` | yes | — | 200 UserGroupList | List user groups with their members and grants | FR-AUTH-01, NFR-SEC-01 |
| POST | `/user-groups` | yes | body: CreateUserGroupRequest | 201 UserGroup | Create a user group | FR-AUTH-01, NFR-SEC-01 |
| PATCH | `/user-groups/:id` | yes | params: id<br>body: UpdateUserGroupRequest | 200 UserGroup | Rename or describe a user group | FR-AUTH-01, NFR-SEC-01 |
| DELETE | `/user-groups/:id` | yes | params: id | 204 (empty) | Delete a user group (accounts and device groups are kept) | FR-AUTH-01, NFR-SEC-01 |
| PUT | `/user-groups/:id/members` | yes | params: id<br>body: SetUserGroupMembersRequest | 200 UserGroup | Replace the members of a user group | FR-AUTH-01, NFR-SEC-01 |
| PUT | `/user-groups/:id/grants` | yes | params: id<br>body: SetUserGroupGrantsRequest | 200 UserGroup | Replace the device groups a user group may use (new device groups are never granted automatically) | FR-AUTH-01, NFR-SEC-01 |
| GET | `/networks` | yes | — | 200 NetworkList | Your networks, with your role in each | NFR-SEC-01 |
| POST | `/networks` | yes | body: CreateNetworkRequest | 201 CreateNetworkResponse | Create a network and become its admin (hub owner, or with a hub code) | NFR-SEC-01 |
| PATCH | `/networks/:id` | yes | params: id<br>body: UpdateNetworkRequest | 200 Network | Rename a network or require approval of new members | NFR-SEC-01 |
| DELETE | `/networks/:id` | yes | params: id<br>body: DeleteNetworkRequest | 204 (empty) | Delete a network that has no devices (name repeated) | NFR-SEC-01 |
| GET | `/networks/:id/members` | yes | params: id | 200 NetworkMemberList | Members of a network | NFR-SEC-01 |
| PATCH | `/networks/:id/members/:userId` | yes | params: id, userId<br>body: UpdateNetworkMemberRequest | 200 NetworkMember | Change a member's role, or approve them | NFR-SEC-01 |
| DELETE | `/networks/:id/members/:userId` | yes | params: id, userId | 204 (empty) | Remove a member; anyone may remove themselves | NFR-SEC-01 |
| GET | `/hub/networks` | yes | — | 200 HubNetworkList | Every network, with admins and counts (hub owner) | NFR-SEC-01 |
| POST | `/hub/networks/:id/admins` | yes | params: id<br>body: AddNetworkAdminRequest | 200 HubNetwork | Name an admin for a network left without an active one (hub owner) | NFR-SEC-01 |
| POST | `/networks/join/preview` | yes | body: JoinCodeRequest | 200 JoinPreview | Which network a join code is for | NFR-SEC-01 |
| POST | `/networks/join` | yes | body: JoinCodeRequest | 200 NetworkMembership | Join a network with its code (may wait for approval) | NFR-SEC-01 |
| GET | `/networks/:id/join-code` | yes | params: id | 200 JoinCodeStatus | Expiry and uses left of the join code | NFR-SEC-01 |
| POST | `/networks/:id/join-code` | yes | params: id<br>body: MakeJoinCodeRequest | 201 IssuedJoinCode | Make a new join code (shown once); the old one stops working | NFR-SEC-01, NFR-SEC-02 |
| DELETE | `/networks/:id/join-code` | yes | params: id | 204 (empty) | Revoke the join code | NFR-SEC-01 |
| GET | `/hub/codes` | yes | — | 200 HubCodeList | Unused hub codes (hub owner) | NFR-SEC-01 |
| POST | `/hub/codes` | yes | — | 201 IssuedHubCode | Make a hub code: one use, 24 hours (hub owner) | NFR-SEC-01, NFR-SEC-02 |
| DELETE | `/hub/codes/:id` | yes | params: id | 204 (empty) | Revoke a hub code (hub owner) | NFR-SEC-01 |
| GET | `/networks/:id/bridges` | yes | params: id | 200 BridgeList | Home bridges of a network | NFR-SEC-01 |
| POST | `/networks/:id/bridges` | yes | params: id<br>body: CreateBridgeRequest | 201 IssuedBridge | Add a home bridge; its token is shown once | NFR-SEC-01, NFR-SEC-02 |
| DELETE | `/networks/:id/bridges/:bridgeId` | yes | params: id, bridgeId | 204 (empty) | Remove a home bridge; its token stops working | NFR-SEC-01 |
| GET | `/devices` | yes | query: include, type, groupId | 200 DeviceListResponse | List devices (optionally with state) | FR-UI-03, FR-RT-04 |
| POST | `/devices` | yes | body: CreateDeviceRequest | 201 Device | Register a device | FR-DEV-01, FR-DEV-02, FR-DEV-03 |
| GET | `/devices/:id` | yes | params: id | 200 Device | Get a device with its state | FR-UI-04 |
| PATCH | `/devices/:id` | yes | params: id<br>body: UpdateDeviceRequest | 200 Device | Update device metadata | FR-DEV-04 |
| DELETE | `/devices/:id` | yes | params: id | 204 (empty) | Remove a device | FR-DEV-05 |
| GET | `/devices/:id/state` | yes | params: id | 200 DeviceState | Get device state | FR-UI-04, NFR-REL-04 |
| POST | `/devices/udp/provision` | yes | body: ProvisionUdpDeviceRequest | 201 UdpDeviceCredentials | Register a UDP device and issue its key (shown once) | FR-DEV-01, NFR-SEC-02 |
| POST | `/devices/:id/udp/rotate-key` | yes | params: id | 200 UdpDeviceCredentials | Replace a UDP device key (shown once); the old key and session stop working | FR-DEV-04, NFR-SEC-02 |
| DELETE | `/devices/:id/udp/key` | yes | params: id | 204 (empty) | Revoke a UDP device key; the device can no longer connect | FR-DEV-05, NFR-SEC-02 |
| POST | `/devices/:id/commands` | yes | params: id<br>body: CommandRequest | 200 CommandRecord<br>202 CommandRecord | Execute a command on a device | FR-CMD-01, FR-CMD-02, FR-CMD-03, FR-CMD-04, FR-CMD-07, NFR-SEC-04 |
| GET | `/devices/:id/commands` | yes | params: id<br>query: limit, before | 200 CommandPage | Command history of a device | FR-CMD-05, WBS-2.8.2 |
| GET | `/commands/:id` | yes | params: id | 200 CommandRecord | Get one command | FR-CMD-05 |
| GET | `/groups` | yes | — | 200 GroupListResponse | List groups | FR-DEV-07 |
| POST | `/groups` | yes | body: CreateGroupRequest | 201 Group | Create a group | FR-DEV-07 |
| PATCH | `/groups/:id` | yes | params: id<br>body: UpdateGroupRequest | 200 Group | Rename or describe a group | FR-DEV-07 |
| DELETE | `/groups/:id` | yes | params: id | 204 (empty) | Delete a group (devices are kept) | FR-DEV-07 |
| PUT | `/groups/:id/members` | yes | params: id<br>body: SetGroupMembersRequest | 200 Group | Replace group membership | FR-DEV-07 |
| POST | `/groups/:id/members` | yes | params: id<br>body: AddGroupMembersRequest | 200 GroupMembershipChange | Add devices to a group (moves them out of their old group) | FR-DEV-07 |
| DELETE | `/groups/:id/members/:deviceId` | yes | params: id, deviceId | 200 GroupMembershipChange | Take a device out of a group (it becomes ungrouped) | FR-DEV-07 |
| POST | `/groups/:id/commands` | yes | params: id<br>body: GroupCommandRequest | 202 GroupCommandResponse | Set one capability on every member of a group (each member gets its own command) | FR-DEV-07, FR-CMD-01, FR-CMD-04 |
| POST | `/discovery/scan` | yes | body: ScanRequest | 200 CandidateListResponse | Run discovery and return candidates | FR-DISC-01, FR-DISC-02 |
| GET | `/discovery/candidates` | yes | — | 200 CandidateListResponse | List discovered candidates | FR-DISC-01 |
| POST | `/discovery/candidates/:id/approve` | yes | params: id<br>body: ApproveCandidateRequest | 201 Device | Approve a candidate and register it as a device | FR-DISC-05 |
| POST | `/discovery/candidates/:id/reject` | yes | params: id | 204 (empty) | Reject a candidate | FR-DISC-05 |
| GET | `/events` | yes | query: limit, before, deviceId, groupId, type, networkId | 200 EventPage | Recent events (cursor paged) | FR-LOG-04 |
| GET | `/simulator/profiles` | yes | — | 200 SimulatorProfileList | Built-in simulated device profiles | FR-SIM-01, FR-SIM-02 |
| POST | `/simulator/devices/:id/connectivity` | yes | params: id<br>body: SimConnectivityRequest | 200 Device | Take a simulated device online or offline | FR-SIM-05 |

## Error codes

| Code | HTTP |
|---|---|
| `VALIDATION_FAILED` | 400 |
| `UNAUTHENTICATED` | 401 |
| `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` | 409 |
| `GONE` | 410 |
| `CAPABILITY_UNSUPPORTED` | 422 |
| `CAPABILITY_READ_ONLY` | 422 |
| `VALUE_OUT_OF_RANGE` | 422 |
| `DEVICE_OFFLINE` | 409 |
| `ADAPTER_UNAVAILABLE` | 422 |
| `ADAPTER_TIMEOUT` | 504 |
| `ADAPTER_ERROR` | 502 |
| `RATE_LIMITED` | 429 |
| `INTERNAL` | 500 |

## Realtime messages

Envelope: `{ type, id, ts, seq, bootId, data }` (server → client). Client messages: `{ type, id?, data }`.

| Schema | Type |
|---|---|
| ServerHello | `server:hello` |
| ServerStatusMessage | `server:status` |
| DeviceUpdatedMessage | `device:updated` |
| DeviceStatusMessage | `device:status` |
| DeviceCreatedMessage | `device:created` |
| DeviceChangedMessage | `device:changed` |
| DeviceDeletedMessage | `device:deleted` |
| GroupChangedMessage | `group:changed` |
| CommandResultMessage | `command:result` |
| AccessChangedMessage | `access.changed` |
| PongMessage | `pong` |
| ClientSubscribe | `client:subscribe` |
| ClientPing | `client:ping` |

## Schemas

Full definitions: `contracts/generated/openapi.json` (components) and `contracts/generated/json-schema/`.

`AcceptedResponse` · `Access` · `AccessChangedMessage` · `AccessCode` · `AccessCodeId` · `AccountEvent` · `AccountEventPage` · `AccountEventType` · `AccountLink` · `AccountToken` · `AccountTokenInfo` · `AccountTokenRequest` · `ActivityAccess` · `Actor` · `AdapterConfig` · `AdapterType` · `AddGroupMembersRequest` · `AddNetworkAdminRequest` · `ApproveCandidateRequest` · `BooleanCapability` · `BootId` · `Bridge` · `BridgeId` · `BridgeList` · `CandidateId` · `CandidateListResponse` · `Capability` · `CapabilityName` · `ChangePasswordRequest` · `ClientMessage` · `ClientPing` · `ClientSubscribe` · `ClientType` · `CommandId` · `CommandPage` · `CommandRecord` · `CommandRequest` · `CommandResultMessage` · `CommandStatus` · `CompleteJoinRequest` · `CompletePasswordResetRequest` · `ConnectionStatus` · `CreateBridgeRequest` · `CreateDeviceRequest` · `CreateGroupRequest` · `CreateNetworkRequest` · `CreateNetworkResponse` · `CreateUserGroupRequest` · `CreateUserRequest` · `DeleteAccountRequest` · `DeleteNetworkRequest` · `Device` · `DeviceChangedMessage` · `DeviceCreatedMessage` · `DeviceDeletedMessage` · `DeviceId` · `DeviceListResponse` · `DeviceState` · `DeviceStatusMessage` · `DeviceType` · `DeviceUpdatedMessage` · `DiscoveryCandidate` · `DiscoverySource` · `Email` · `EnumCapability` · `ErrorBody` · `ErrorCode` · `ErrorResponse` · `EventId` · `EventPage` · `EventRecord` · `EventType` · `ForgotPasswordRequest` · `GoogleAccountStatus` · `GoogleConfig` · `GoogleNonce` · `GoogleSignInResponse` · `GoogleSignupInfoRequest` · `GoogleSignupOffer` · `GoogleSignupRequest` · `GoogleSignupRequired` · `GoogleTokenRequest` · `Group` · `GroupChangedMessage` · `GroupCommandItem` · `GroupCommandRequest` · `GroupCommandResponse` · `GroupId` · `GroupListResponse` · `GroupMembershipChange` · `HealthResponse` · `HubCode` · `HubCodeList` · `HubNetwork` · `HubNetworkList` · `IdToken` · `IdempotencyKey` · `IntegerCapability` · `IssuedBridge` · `IssuedHubCode` · `IssuedJoinCode` · `JoinCode` · `JoinCodeRequest` · `JoinCodeStatus` · `JoinPreview` · `LinkGoogleRequest` · `LinkGoogleResponse` · `LoginRequest` · `LoginResponse` · `MailDelivery` · `MailStatus` · `MailTransport` · `MakeJoinCodeRequest` · `MeResponse` · `Metadata` · `MovedDevice` · `MyNetwork` · `Network` · `NetworkId` · `NetworkList` · `NetworkMember` · `NetworkMemberList` · `NetworkMemberStatus` · `NetworkMembership` · `NetworkRole` · `NewPassword` · `NumberCapability` · `OneTimeCode` · `PongMessage` · `ProvisionUdpDeviceRequest` · `ResetPasswordRequest` · `RevokeOthersResponse` · `Role` · `ScalarValue` · `ScanRequest` · `ServerHello` · `ServerInfo` · `ServerMessage` · `ServerStatusMessage` · `ServerUdpInfo` · `SessionId` · `SessionInfo` · `SessionList` · `SessionSummary` · `SetCommand` · `SetEmailRequest` · `SetGroupMembersRequest` · `SetUserGroupGrantsRequest` · `SetUserGroupMembersRequest` · `SetupRequest` · `SetupStatus` · `SignupRequest` · `SimConnectivityRequest` · `SimulatorProfile` · `SimulatorProfileList` · `StateMap` · `StringCapability` · `Timestamp` · `ToggleCommand` · `UdpConnect` · `UdpDeviceCredentials` · `UdpEndpoint` · `UdpRelayEndpoint` · `UdpVia` · `UpdateDeviceRequest` · `UpdateGroupRequest` · `UpdateNetworkMemberRequest` · `UpdateNetworkRequest` · `UpdateUserGroupRequest` · `UpdateUserRequest` · `User` · `UserGroup` · `UserGroupId` · `UserGroupList` · `UserId` · `UserList` · `UserStatus` · `Username`
