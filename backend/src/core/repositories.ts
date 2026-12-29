/**
 * Persistence ports (A-004). Synchronous by design: SQLite via better-sqlite3 is synchronous, and
 * a sync API lets one `transaction()` cover several repositories, so a state change and its version
 * bump can never be split (ADR-0004). Implementations: in-memory (core/memory, tests) and SQLite
 * (BE-001). Both must pass the shared contract suite in tests/contract/repositories.contract.ts.
 *
 * Rules every implementation follows:
 *  - Lists are newest-first unless stated otherwise; cursors are the id of the last item returned,
 *    and `before` returns items with a smaller id (ids are time-ordered ULIDs).
 *  - Unknown foreign ids (groups, devices) throw NexusError('NOT_FOUND') and write nothing.
 *  - Unique-name violations throw NexusError('CONFLICT') and write nothing. Group and user-group
 *    names are unique within their network.
 *  - A network id that names nothing is NOT_FOUND. Nothing crosses networks: a device and its group,
 *    or a user group and a granted device group, belong to the same one; to a write, an id from
 *    another network is NOT_FOUND like an unknown id. A row's network never changes.
 *  - Returned objects are copies: mutating them never changes stored data.
 *  - Device.groupIds and Group.deviceIds are sorted ascending by id. Device capabilities keep
 *    registration order.
 */
import type {
  ActivityAccess,
  AdapterConfig,
  AdapterType,
  Capability,
  ClientType,
  CommandRecord,
  CommandStatus,
  Role,
  AccountEvent,
  MailDelivery,
  UserStatus,
  ConnectionStatus,
  Device,
  DeviceState,
  DeviceType,
  ErrorBody,
  EventRecord,
  EventType,
  Group,
  Metadata,
  Network,
  NetworkMemberStatus,
  NetworkRole,
  StateMap,
  User,
  UserGroup,
} from '@nexus/contracts';

export interface Page<T> {
  items: T[];
  nextCursor?: string;
}
export interface PageRequest {
  limit: number;
  before?: string;
}

// ---------- networks ----------
/** The network the upgrade puts everything in; also the default for rows created without one. */
export const HOME_NETWORK_ID = 'net_00000000000000000000000001';
export const HOME_NETWORK_NAME = 'Home';

export interface NetworkMemberRecord {
  networkId: string;
  userId: string;
  role: NetworkRole;
  status: NetworkMemberStatus;
  joinedAt: string;
  /** The "People I choose" switch (ADR-0020). */
  canSeeActivity: boolean;
}
export interface NetworkRepository {
  /** CONFLICT if the id exists. Network names need not be unique. */
  create(input: { id: string; name: string; approveJoins?: boolean; at: string }): Network;
  get(id: string): Network | undefined;
  /** Ordered by name, then id. */
  list(): Network[];
  update(
    id: string,
    patch: { name?: string; approveJoins?: boolean; activityAccess?: ActivityAccess },
    at: string,
  ): Network | undefined;
  /**
   * CONFLICT while it has devices. Removes its device groups, user groups, memberships and history.
   * False if unknown.
   */
  delete(id: string): boolean;
  member(networkId: string, userId: string): NetworkMemberRecord | undefined;
  /** Ordered by joinedAt, then user id. */
  members(networkId: string): NetworkMemberRecord[];
  /** Every membership of one account, ordered by network id. */
  membershipsOf(userId: string): NetworkMemberRecord[];
  /**
   * Adds a member, or changes their role and status (joinedAt is kept). Becoming `active` adds them
   * to the network's user groups that take new members. NOT_FOUND for an unknown network or user.
   */
  putMember(input: {
    networkId: string;
    userId: string;
    role: NetworkRole;
    status: NetworkMemberStatus;
    at: string;
    /** Left out: unchanged, false for a new member. */
    canSeeActivity?: boolean;
  }): NetworkMemberRecord;
  /** Also takes them out of that network's user groups. False if they were not a member. */
  removeMember(networkId: string, userId: string): boolean;
}

// ---------- access codes (2.3.0) ----------
export type AccessCodeKind = 'hub' | 'join';
export interface AccessCodeRecord {
  id: string;
  kind: AccessCodeKind;
  /** Join codes only. */
  networkId?: string;
  /** HMAC of the code; the code itself is never stored. */
  codeMac: string;
  createdBy?: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number;
  uses: number;
  revokedAt?: string;
}
/** Usable: not revoked, not expired (`expiresAt` after `now`) and with a use left. */
export interface AccessCodeRepository {
  /** NOT_FOUND for an unknown network. */
  create(record: AccessCodeRecord): void;
  get(id: string): AccessCodeRecord | undefined;
  findByMac(codeMac: string): AccessCodeRecord | undefined;
  /** Usable codes of one kind (and network), newest first (by id). */
  listUsable(kind: AccessCodeKind, now: string, networkId?: string): AccessCodeRecord[];
  /** Counts one use, atomically. False, and nothing written, unless the code is usable. */
  use(id: string, now: string): boolean;
  /** False if unknown or already revoked. */
  revoke(id: string, at: string): boolean;
  /** Revokes every join code of a network. Returns how many. */
  revokeForNetwork(networkId: string, at: string): number;
  /** Removes codes that can never be used again. Returns how many. */
  purge(now: string): number;
}

// ---------- devices ----------
export interface NewDevice {
  id: string;
  name: string;
  type: DeviceType;
  connection: AdapterType;
  capabilities: Capability[];
  metadata: Metadata;
  adapterConfig: AdapterConfig;
  groupIds: string[];
  status: ConnectionStatus;
  /** Initial reported state. The state row starts at version 0 with empty desired. */
  initialState: StateMap;
  stateId: string;
  at: string;
  /** Default: Home. */
  networkId?: string;
}
export interface DevicePatch {
  name?: string;
  type?: DeviceType;
  metadata?: Metadata;
  /** Replaces the device's group memberships. */
  groupIds?: string[];
}
export interface DeviceFilter {
  type?: DeviceType;
  groupId?: string;
  withState?: boolean;
}
export interface DeviceRepository {
  /** Inserts device + capabilities + state row + memberships atomically. */
  create(input: NewDevice): Device;
  get(id: string, opts?: { withState?: boolean }): Device | undefined;
  /** The device's group, without loading the device (realtime visibility, ADR-0015). */
  groupIdOf(id: string): string | undefined;
  /** The device's network, without loading the device. */
  networkIdOf(id: string): string | undefined;
  /** Oldest-first (registration order), so dashboards are stable. */
  list(filter?: DeviceFilter): Device[];
  /** rev + 1 and updatedAt = at, even when values are equal. Undefined if the device is unknown. */
  update(id: string, patch: DevicePatch, at: string): Device | undefined;
  /** Replaces the capability list; rev + 1. Undefined if the device is unknown. */
  setCapabilities(id: string, capabilities: Capability[], at: string): Device | undefined;
  /** Cascades to capabilities, state, memberships and UDP key; keeps commands and events. */
  delete(id: string): boolean;
}

// ---------- state ----------
export interface StateChange {
  /** Merged into reported. */
  reported?: StateMap;
  /** Merged into desired. */
  desired?: StateMap;
  /** Capability names removed from desired, or 'all'. Applied after `desired`. */
  clearDesired?: string[] | 'all';
  status?: ConnectionStatus;
}
export interface StateChangeResult {
  state: DeviceState;
  status: ConnectionStatus;
  /** Capability names whose reported value changed. */
  changed: string[];
  statusChanged: boolean;
  /** True when nothing differed: version and updatedAt were left alone. */
  noop: boolean;
}
export interface StateRepository {
  get(deviceId: string): DeviceState | undefined;
  /**
   * Applies a change atomically. If reported, desired or status actually differ, version += 1 and
   * updatedAt = at (ADR-0004: every change to the state row bumps the version); otherwise noop.
   * Undefined if the device is unknown.
   */
  apply(deviceId: string, change: StateChange, at: string): StateChangeResult | undefined;
}

// ---------- commands ----------
export interface CommandCompletion {
  status: Exclude<CommandStatus, 'pending'>;
  error?: ErrorBody;
  resultVersion?: number;
  completedAt: string;
}
/**
 * A command's or event's `actor` is stored as the account id alone. It is returned with the
 * account's current username, and left out once the account is gone (the id is kept).
 */
export interface CommandRepository {
  create(record: CommandRecord): void;
  /** Undefined if unknown. Completing an already-completed command overwrites nothing and returns it unchanged. */
  complete(id: string, completion: CommandCompletion): CommandRecord | undefined;
  get(id: string): CommandRecord | undefined;
  /** The command a device received with this idempotency key, if any (CCR-REV-001). */
  findByIdempotencyKey(deviceId: string, key: string): CommandRecord | undefined;
  listByDevice(deviceId: string, page: PageRequest): Page<CommandRecord>;
  /** A command's network: its device's when it was created, kept after the device is removed. */
  networkOf(commandId: string): string | undefined;
  /** The network of the device's newest command that has one. */
  networkOfDevice(deviceId: string): string | undefined;
  /**
   * Marks every pending command failed (server restart recovery, ADR-0005). Returns the commands it
   * failed, as stored afterwards, so the caller can clear their desired values and log them.
   */
  failPending(error: ErrorBody, at: string): CommandRecord[];
  /**
   * Retention (BE-009): deletes at most `limit` finished commands (never `pending`) whose
   * completedAt (createdAt if absent) is before `before`, oldest first. Returns the count; call
   * again while it equals `limit`.
   */
  pruneFinished(before: string, limit: number): number;
}

// ---------- events ----------
export interface EventQuery extends PageRequest {
  deviceId?: string;
  /** Any of these devices (used for the group filter, ADR-0011). An empty list matches nothing. */
  deviceIds?: string[];
  type?: EventType;
  networkId?: string;
  /**
   * What the caller may see; an event matching any part is included. `networkIds`: everything in
   * those networks; `deviceIds`: events of those devices; `hub`: events of no network.
   */
  visible?: { networkIds: string[]; deviceIds: string[]; hub: boolean };
}
export interface EventPrune {
  /** Events with a timestamp before this are deleted. */
  before: string;
  /** Only the newest this-many events are kept (by id, i.e. insertion order). */
  keepNewest: number;
  /** At most this many rows per call (bounded batches keep the event loop free). */
  limit: number;
}
export interface EventRepository {
  /**
   * The event's network is `networkId`, else its device's (also after removal, from the device's
   * history); else none (a hub event).
   */
  append(event: EventRecord, networkId?: string): void;
  list(query: EventQuery): Page<EventRecord>;
  /** Retention (BE-009): deletes up to `limit` events, oldest first. Returns the count. */
  prune(opts: EventPrune): number;
  count(): number;
}

// ---------- groups ----------
export interface NewGroup {
  id: string;
  name: string;
  description?: string;
  deviceIds: string[];
  at: string;
  /** Default: Home. */
  networkId?: string;
}
export interface GroupRepository {
  /** Also grants it to the network's user groups that take new device groups. */
  create(input: NewGroup): Group;
  get(id: string): Group | undefined;
  /** Ordered by name. */
  list(): Group[];
  update(id: string, patch: { name?: string; description?: string }, at: string): Group | undefined;
  setMembers(id: string, deviceIds: string[], at: string): Group | undefined;
  /**
   * Adds devices without touching the other members; a device in another group is moved here
   * (ADR-0012). Devices already in the group are a no-op. Undefined if the group is unknown;
   * NOT_FOUND (nothing written) if a device is.
   */
  addMembers(id: string, deviceIds: string[], at: string): Group | undefined;
  /** Ungroups one device. Undefined if the group is unknown or the device is not a member. */
  removeMember(id: string, deviceId: string, at: string): Group | undefined;
  /** Devices are kept. */
  delete(id: string): boolean;
}

// ---------- users & sessions ----------
export interface UserRecord extends Omit<User, 'invitation'> {
  /** Empty for an account with no password (invited, or joined with Google). */
  passwordHash: string;
}
export interface UserRepository {
  /**
   * Accounts that signed themselves up and were never used, whose time is up: `unusedExpiresAt`
   * before `now`, an active member, in no network and with no Google identity. Oldest first.
   */
  listUnused(now: string): UserRecord[];
  /** Deletes the account only if `listUnused(now)` would still list it. */
  deleteUnused(id: string, now: string): boolean;
  /** Role defaults to admin (CLI and bootstrap users, ADR-0008). Throws CONFLICT if the name is taken. */
  create(input: {
    id: string;
    username: string;
    passwordHash: string;
    at: string;
    role?: Role;
    /** Default active. */
    status?: UserStatus;
    /** Lower-cased by the caller. Throws CONFLICT if another account has it. */
    email?: string;
    /**
     * Set only by sign-up. Cleared for good by the first membership or join request
     * (`networks.putMember`), a Google link, or becoming the hub admin.
     */
    unusedExpiresAt?: string;
  }): UserRecord;
  findByEmail(email: string): UserRecord | undefined;
  setStatus(id: string, status: UserStatus): UserRecord | undefined;
  /** Not unique: another account may hold or wait for the same address. Undefined clears it. */
  setPendingEmail(id: string, email: string | undefined): UserRecord | undefined;
  /** Throws CONFLICT if another account has it. */
  setEmail(id: string, email: string): UserRecord | undefined;
  get(id: string): UserRecord | undefined;
  findByUsername(username: string): UserRecord | undefined;
  /** Oldest first. */
  list(): UserRecord[];
  setPasswordHash(id: string, passwordHash: string): boolean;
  /** Moves `unusedExpiresAt`; does nothing for an account that has none. */
  extendUnused(id: string, expiresAt: string): void;
  setRole(id: string, role: Role): UserRecord | undefined;
  /** Also removes the user's sessions, links, tokens and Google identity. False if unknown. */
  delete(id: string): boolean;
  count(): number;
  /** Admins who can sign in (status active). */
  countAdmins(): number;
}
export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  clientType: ClientType;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
}
export interface SessionRepository {
  create(session: SessionRecord): void;
  findByTokenHash(tokenHash: string): SessionRecord | undefined;
  touch(id: string, lastSeenAt: string, expiresAt: string): void;
  revoke(id: string, at: string): boolean;
  /** Revokes every active session of a user (password reset, CCR-BE-002-1). Returns the count. */
  revokeAllForUser(userId: string, at: string): number;
  /** Removes sessions expired before `now` or revoked. Returns the count. */
  deleteExpired(now: string): number;
  get(id: string): SessionRecord | undefined;
  /** Every session of a user, revoked and expired ones included; oldest first. */
  listForUser(userId: string): SessionRecord[];
}

// ---------- account links, Google identities, account events (ADR-0014) ----------
export type AccountTokenKind = 'invite' | 'reset' | 'verify';
export interface AccountTokenRecord {
  tokenHash: string;
  userId: string;
  kind: AccountTokenKind;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
  delivery: MailDelivery;
  /** The address a `verify` link confirms. */
  email?: string;
}
export interface AccountTokenRepository {
  /** Removes the user's earlier tokens of the same kind, so only the newest link works. */
  replace(token: AccountTokenRecord): void;
  find(tokenHash: string): AccountTokenRecord | undefined;
  /** The user's token of this kind, if any. */
  findForUser(userId: string, kind: AccountTokenKind): AccountTokenRecord | undefined;
  /** False if unknown or already used. */
  markUsed(tokenHash: string, at: string): boolean;
  setDelivery(tokenHash: string, delivery: MailDelivery): void;
  /** Every kind unless one is given. */
  deleteForUser(userId: string, kind?: AccountTokenKind): void;
}
export interface GoogleIdentityRecord {
  sub: string;
  userId: string;
  email: string;
  linkedAt: string;
}
export interface GoogleIdentityRepository {
  findBySub(sub: string): GoogleIdentityRecord | undefined;
  findByUser(userId: string): GoogleIdentityRecord | undefined;
  /**
   * Throws CONFLICT if the sub or the account is already linked. Ends `unusedExpiresAt`, except
   * for the account that sign-up with Google just made (`keepUnused`).
   */
  link(identity: GoogleIdentityRecord, opts?: { keepUnused?: boolean }): void;
  unlink(userId: string): boolean;
}
export interface AccountEventRepository {
  append(event: AccountEvent): void;
  list(page: PageRequest): Page<AccountEvent>;
  /** Deletes events older than `before` and all but the newest `keepNewest`. */
  prune(before: string, keepNewest: number): number;
}

// ---------- UDP device keys (ADR-0013) ----------
export interface UdpKeyRecord {
  deviceId: string;
  /** AES-256-GCM ciphertext and tag, base64; empty once revoked. */
  ciphertext: string;
  nonce: string;
  createdAt: string;
  rotatedAt?: string;
  revokedAt?: string;
}
export interface UdpKeyRepository {
  get(deviceId: string): UdpKeyRecord | undefined;
  /** Inserts or replaces the device's one key. NOT_FOUND if the device is unknown. */
  put(record: UdpKeyRecord): void;
  /** Erases the ciphertext. False if there is no key or it is already revoked. */
  revoke(deviceId: string, at: string): boolean;
}

// ---------- user groups (ADR-0015) ----------
export interface NewUserGroup {
  id: string;
  name: string;
  description?: string;
  userIds: string[];
  deviceGroupIds: string[];
  at: string;
  /** Default: Home. */
  networkId?: string;
  /** New active members of the network join it. Cleared when setMembers takes someone out. */
  autoAddMembers?: boolean;
  /** New device groups are granted to it. Cleared when setGrants takes a group away. */
  autoGrantGroups?: boolean;
}
export interface UserGroupRepository {
  /** CONFLICT if the name is taken; NOT_FOUND (nothing written) for an unknown user or group. */
  create(input: NewUserGroup): UserGroup;
  get(id: string): UserGroup | undefined;
  /** Ordered by name. userIds and deviceGroupIds are sorted ascending. */
  list(): UserGroup[];
  update(
    id: string,
    patch: { name?: string; description?: string },
    at: string,
  ): UserGroup | undefined;
  setMembers(id: string, userIds: string[], at: string): UserGroup | undefined;
  setGrants(id: string, deviceGroupIds: string[], at: string): UserGroup | undefined;
  delete(id: string): boolean;
  /** Device groups granted to any user group the user is in; sorted, no duplicates. */
  grantedGroupIds(userId: string): string[];
}

// ---------- bundle ----------
export interface Repositories {
  accessCodes: AccessCodeRepository;
  networks: NetworkRepository;
  devices: DeviceRepository;
  states: StateRepository;
  commands: CommandRepository;
  events: EventRepository;
  groups: GroupRepository;
  users: UserRepository;
  sessions: SessionRepository;
  accountTokens: AccountTokenRepository;
  googleIdentities: GoogleIdentityRepository;
  accountEvents: AccountEventRepository;
  udpKeys: UdpKeyRepository;
  userGroups: UserGroupRepository;
  /** Runs fn atomically: if it throws, every write inside it is rolled back. Nestable. */
  transaction<T>(fn: () => T): T;
}
