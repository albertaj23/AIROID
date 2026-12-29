/**
 * SQLite schema (SRS §7, ADR-0003/0004/0005). Coordinator-owned: changes go through a CCR and a
 * new numbered migration (`pnpm --filter @nexus/backend db:generate`). Never edit applied migrations.
 *
 * Conventions: ids are prefixed ULIDs (text); timestamps are ISO-8601 UTC text; JSON columns are
 * text with mode "json". Deltas from SRS §7 are marked "SRS delta".
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type {
  AdapterConfig,
  Capability,
  CommandRequest,
  ErrorBody,
  Metadata,
  StateMap,
} from '@nexus/contracts';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  /** SRS delta: admin or member (ADR-0008). Existing rows (CLI/bootstrap) are admins. */
  role: text('role', { enum: ['admin', 'member'] })
    .notNull()
    .default('admin'),
  /** ADR-0014. Existing rows are `active`. An `invited` account has an empty password hash. */
  status: text('status', { enum: ['invited', 'active', 'disabled'] })
    .notNull()
    .default('active'),
  /** ADR-0014: stored lower-case, unique when present (NULLs don't collide in SQLite). */
  email: text('email').unique(),
  createdAt: text('created_at').notNull(),
  /** 0008, used from BE-016: set at sign-up, cleared once the account is used. NULL: never cleaned up. */
  unusedExpiresAt: text('unused_expires_at'),
  /**
   * 0009 (ADR-0019): an address waiting for its verification link. Deliberately not unique: typing
   * someone else's address must not block them. Moves to `email` when the link is opened.
   */
  pendingEmail: text('pending_email'),
});

// ---------- networks (0008, ADR-0016) ----------
export const networks = sqliteTable('networks', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  approveJoins: integer('approve_joins', { mode: 'boolean' }).notNull().default(false),
  /** 0009 (ADR-0020): who may see activity. */
  activityAccess: text('activity_access', { enum: ['members', 'chosen', 'admins'] })
    .notNull()
    .default('members'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const networkMembers = sqliteTable(
  'network_members',
  {
    networkId: text('network_id')
      .notNull()
      .references(() => networks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['admin', 'member'] }).notNull(),
    status: text('status', { enum: ['active', 'pending'] }).notNull(),
    joinedAt: text('joined_at').notNull(),
    /** 0009 (ADR-0020): the "People I choose" switch. */
    canSeeActivity: integer('can_see_activity', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.networkId, t.userId] }),
    index('network_members_user_idx').on(t.userId),
  ],
);

/** Used from BE-016. Only the HMAC of a code is stored. */
export const accessCodes = sqliteTable(
  'access_codes',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['hub', 'join'] }).notNull(),
    networkId: text('network_id').references(() => networks.id, { onDelete: 'cascade' }),
    codeMac: text('code_mac').notNull().unique(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at'),
    maxUses: integer('max_uses'),
    uses: integer('uses').notNull().default(0),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    // A join code belongs to a network; a hub code to none.
    check('access_codes_network_check', sql`("kind" = 'join') = ("network_id" IS NOT NULL)`),
    index('access_codes_network_idx').on(t.networkId),
  ],
);

/**
 * The network a row belongs to. Nullable because SQLite cannot ADD a NOT NULL column with a
 * reference (and rebuilding a table would delete child rows); triggers refuse NULL instead.
 */
const ownedBy = () => text('network_id').references(() => networks.id);
/** History: it goes with its network when the network is deleted. */
const historyOf = () => text('network_id').references(() => networks.id, { onDelete: 'cascade' });

/** SRS delta: server-side sessions (ADR-0003). Only the sha256 of the token is stored. */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    clientType: text('client_type', { enum: ['web', 'android'] }).notNull(),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

/** ADR-0014: single-use join and reset links. Only the sha256 of the token is stored. */
export const accountTokens = sqliteTable(
  'account_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['invite', 'reset', 'verify'] }).notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    delivery: text('delivery', { enum: ['queued', 'sent', 'failed', 'manual'] }).notNull(),
    /** 0009: the address a `verify` link confirms. */
    email: text('email'),
  },
  (t) => [index('account_tokens_user_idx').on(t.userId, t.kind)],
);

/** ADR-0014: a Google identity (`sub`) linked to one account. */
export const googleIdentities = sqliteTable('google_identities', {
  sub: text('sub').primaryKey(),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  linkedAt: text('linked_at').notNull(),
});

/** ADR-0014: account changes, admin-only. No FKs: history outlives the account. */
export const accountEvents = sqliteTable(
  'account_events',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    userId: text('user_id').notNull(),
    username: text('username').notNull(),
    actorId: text('actor_id'),
    timestamp: text('timestamp').notNull(),
    networkId: text('network_id').references(() => networks.id, { onDelete: 'set null' }),
  },
  (t) => [index('account_events_ts_idx').on(t.timestamp)],
);

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  networkId: ownedBy(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  adapterType: text('adapter_type').notNull(),
  connectionStatus: text('connection_status', { enum: ['online', 'offline', 'unknown'] })
    .notNull()
    .default('unknown'),
  metadata: text('metadata', { mode: 'json' })
    .$type<Metadata>()
    .notNull()
    .default(sql`'{}'`),
  /** SRS delta: opaque adapter settings (e.g. simulator profile). */
  adapterConfig: text('adapter_config', { mode: 'json' })
    .$type<AdapterConfig>()
    .notNull()
    .default(sql`'{}'`),
  /** SRS delta: metadata revision, +1 per metadata change (ADR-0004). */
  rev: integer('rev').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const deviceCapabilities = sqliteTable(
  'device_capabilities',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    capabilityName: text('capability_name').notNull(),
    capabilityType: text('capability_type').notNull(),
    /** The full Capability object (bounds, unit, label, writable). */
    configuration: text('configuration', { mode: 'json' }).$type<Capability>().notNull(),
    /** SRS delta: keeps the registration order of capabilities. */
    position: integer('position').notNull(),
  },
  (t) => [uniqueIndex('device_capabilities_name_uq').on(t.deviceId, t.capabilityName)],
);

/** ADR-0013: a UDP device's pre-shared key, encrypted with the hub master key. */
export const udpDeviceKeys = sqliteTable('udp_device_keys', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  ciphertext: text('ciphertext').notNull(),
  nonce: text('nonce').notNull(),
  createdAt: text('created_at').notNull(),
  rotatedAt: text('rotated_at'),
  revokedAt: text('revoked_at'),
});

/** One row per device. `state` = reported (SRS name); `desired` = SRS delta (NFR-REL-04). */
export const deviceStates = sqliteTable('device_states', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .unique()
    .references(() => devices.id, { onDelete: 'cascade' }),
  state: text('state', { mode: 'json' })
    .$type<StateMap>()
    .notNull()
    .default(sql`'{}'`),
  desired: text('desired', { mode: 'json' })
    .$type<StateMap>()
    .notNull()
    .default(sql`'{}'`),
  version: integer('version').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});

/** Event log. No FK on device_id: history survives device removal (FR-LOG). */
export const deviceEvents = sqliteTable(
  'device_events',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id'),
    eventType: text('event_type').notNull(),
    payload: text('payload', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    timestamp: text('timestamp').notNull(),
    /** NULL: a hub event, for the hub owner. */
    networkId: historyOf(),
    /** 0009: who did it. No FK: history outlives accounts. */
    actorId: text('actor_id'),
  },
  (t) => [
    index('device_events_network_idx').on(t.networkId, t.id),
    index('device_events_device_ts_idx').on(t.deviceId, t.timestamp),
    index('device_events_ts_idx').on(t.timestamp),
  ],
);

/** Command history. No FK on device_id: history survives device removal. */
export const commands = sqliteTable(
  'commands',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id').notNull(),
    commandType: text('command_type').notNull(),
    payload: text('payload', { mode: 'json' }).$type<CommandRequest>().notNull(),
    executionStatus: text('execution_status', {
      enum: ['pending', 'succeeded', 'failed', 'timed_out', 'rejected'],
    }).notNull(),
    /** SRS delta: error body for failed / timed_out / rejected commands. */
    error: text('error', { mode: 'json' }).$type<ErrorBody>(),
    /** SRS delta: device state version after success. */
    resultVersion: integer('result_version'),
    createdAt: text('created_at').notNull(),
    completedAt: text('completed_at'),
    /** CCR-REV-001: client retry key; unique per device when present. */
    idempotencyKey: text('idempotency_key'),
    /** So the history of a removed device still belongs to its network. */
    networkId: historyOf(),
    /** 0009: who sent it. No FK: history outlives accounts. */
    actorId: text('actor_id'),
  },
  (t) => [
    index('commands_device_created_idx').on(t.deviceId, t.createdAt),
    index('commands_status_idx').on(t.executionStatus),
    uniqueIndex('commands_device_idem_uq')
      .on(t.deviceId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
  ],
);

export const deviceGroups = sqliteTable(
  'device_groups',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    /** SRS delta: timestamps. */
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    networkId: ownedBy(),
  },
  (t) => [uniqueIndex('device_groups_network_name_uq').on(t.networkId, t.name)],
);

export const deviceGroupMembers = sqliteTable(
  'device_group_members',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => deviceGroups.id, { onDelete: 'cascade' }),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.deviceId] }),
    // Groups are exclusive (ADR-0011): a device is a member of at most one group.
    uniqueIndex('device_group_members_device_uq').on(t.deviceId),
  ],
);

/** ADR-0015: who may use which device groups. */
export const userGroups = sqliteTable(
  'user_groups',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    networkId: ownedBy(),
    /** New active members of the network join this user group. */
    autoAddMembers: integer('auto_add_members', { mode: 'boolean' }).notNull().default(false),
    /** New device groups of the network are granted to this user group. */
    autoGrantGroups: integer('auto_grant_groups', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('user_groups_network_name_uq').on(t.networkId, t.name)],
);

export const userGroupMembers = sqliteTable(
  'user_group_members',
  {
    userGroupId: text('user_group_id')
      .notNull()
      .references(() => userGroups.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.userGroupId, t.userId] }),
    index('user_group_members_user_idx').on(t.userId),
  ],
);

export const userGroupGrants = sqliteTable(
  'user_group_grants',
  {
    userGroupId: text('user_group_id')
      .notNull()
      .references(() => userGroups.id, { onDelete: 'cascade' }),
    groupId: text('group_id')
      .notNull()
      .references(() => deviceGroups.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userGroupId, t.groupId] })],
);

/** 0009: home bridges (plan Wave 8 §7). Only the hash of a bridge's token is stored. */
export const bridges = sqliteTable(
  'bridges',
  {
    id: text('id').primaryKey(),
    networkId: text('network_id')
      .notNull()
      .references(() => networks.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at'),
    revokedAt: text('revoked_at'),
  },
  (t) => [index('bridges_network_idx').on(t.networkId)],
);
