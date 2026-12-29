# Nexus — Database Schema

SQLite in WAL mode with `foreign_keys=ON`, opened and migrated by `backend/src/database/connection.ts`. Source of truth: `backend/src/database/schema.ts` (Drizzle). Migrations: `backend/migrations/` (numbered, never edited once committed). Gate G5 fails if the schema changes without a migration.

Conventions: ids are prefixed ULIDs (text); timestamps are ISO-8601 UTC text; JSON columns are text. Deltas from SRS §7 are marked in `schema.ts`.

## Location and connection settings

- File: `<NEXUS_DATA_DIR>/nexus.db` (default `./data/nexus.db`, relative to the current directory), plus the WAL files `nexus.db-wal` and `nexus.db-shm`. Backups: [SETUP_MAC.md](SETUP_MAC.md#backups).
- `openDatabase()` creates the directory if needed and sets these pragmas on every connection: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`.
- One hub process per database file. The CLI (`pnpm nexus …`) may open the same file while the hub runs; WAL lets readers and one writer work side by side.

## Migrations

| # | File | Change |
|---|---|---|
| 0000 | `0000_initial.sql` | Every table and index below, except the two items of 0001 |
| 0001 | `0001_command_idempotency.sql` | `commands.idempotency_key` (nullable text) and the partial unique index `commands_device_idem_uq` on (`device_id`, `idempotency_key`) `WHERE idempotency_key IS NOT NULL` (CCR-REV-001, contract 1.1.0) |
| 0002 | `0002_invites.sql` | the `invites` table (dropped again by 0007) |
| 0003 | `0003_exclusive_groups.sql` | a device is in at most one group (ADR-0011): extra memberships are removed, unique index `device_group_members_device_uq` |
| 0004 | `0004_accounts.sql` | `users.status`, `users.email`; `account_tokens`, `google_identities`, `account_events` (ADR-0014) |
| 0005 | `0005_udp_keys.sql` | `udp_device_keys` (ADR-0013) |
| 0006 | `0006_user_groups.sql` | `user_groups`, `user_group_members`, `user_group_grants`; an "Everyone" group holding the existing members and device groups (ADR-0015) |
| 0007 | `0007_drop_invite_codes.sql` | drops `invites` |
| 0008 | `0008_networks.sql` | Networks (contract 2.2.0): see [Networks](#networks-migration-0008) |
| 0009 | `0009_online.sql` | The online hub (contract 2.4.0): see [Online hub](#online-hub-migration-0009) |

- Pending migrations run automatically every time the database is opened: at hub start and in every `pnpm nexus` command. `pnpm nexus db:migrate` applies them without starting the hub.
- Applied migrations are recorded in drizzle's `__drizzle_migrations` table (hash and timestamp per migration).
- New migrations come from `schema.ts` with `pnpm --filter @nexus/backend db:generate` (coordinator, through a CCR). Applied migrations are never edited. There are no down-migrations: restore a backup to go back.

## Networks (migration 0008)

Before 0008 is applied to an existing database, `openDatabase()` copies it to `nexus.db.before-0008` (mode 0600, never overwritten: a second copy gets `.1`, and so on). The hub logs the path and the CLI prints it. To go back, stop the hub, restore that file as `nexus.db` (remove `nexus.db-wal` and `nexus.db-shm`) and run the older version. Delete the copy once you no longer need it: it holds everything the database held.

The migration only adds columns, creates tables, indexes and triggers, and fills the new columns. No table is rebuilt (a rebuild inside the migration transaction would delete child rows).

| New table | Columns | Notes |
|---|---|---|
| `networks` | `id`, `name`, `approve_joins`, `created_at`, `updated_at` | `net_00000000000000000000000001` is "Home" |
| `network_members` | `network_id`, `user_id`, `role` (`admin`, `member`), `status` (`active`, `pending`), `joined_at` | PK (`network_id`, `user_id`); cascades from both sides |
| `access_codes` | `id`, `kind`, `network_id`, `code_mac`, `created_by`, `created_at`, `expires_at`, `max_uses`, `uses`, `revoked_at` | join and hub codes (ADR-0016). `network_id` is set exactly for `kind = 'join'`; `code_mac` (HMAC-SHA256, hex) is unique; the code is not stored. Dead codes are deleted |

| Column added | Notes |
|---|---|
| `network_id` on `devices`, `device_groups`, `user_groups` | required and fixed, enforced by triggers |
| `network_id` on `commands`, `device_events` | history of a network; deleted with it. NULL on `device_events` means a hub event |
| `network_id` on `account_events` | set to NULL if the network is deleted |
| `user_groups.auto_add_members`, `auto_grant_groups` | the "Everyone" group of a new network takes new members and new device groups |
| `users.unused_expires_at` | set by sign-up (now + 7 days); cleared by the first membership or join request, a Google link or becoming the admin. Past it, the account is removed |

`commands.network_id` (CCR-BE-015-1) keeps the history of a removed device with its network, so only that network's admins can read it.

Group and user-group names are unique per network. Triggers also refuse a group member or a grant that crosses networks.

On upgrade everything moves into Home. Active and invited hub admins become its admins and every other account a member, so each account sees what it saw before. A new database gets an empty Home. Its "Everyone" user group (made by 0006) has both `auto_` flags off until the first account is made, which turns them on (plan decision D4). On a hub that already had accounts they stay off.

## Online hub (migration 0009)

An existing database is copied first: to `nexus.db.before-0009` from 0008, or to `nexus.db.before-0008` from anything older (one copy, from before both). Restoring works as for 0008. The migration only adds columns and one table; existing rows get the defaults.

| Column added | Notes |
|---|---|
| `users.pending_email` | an address waiting for its verification link; deliberately not unique (ADR-0019) |
| `account_tokens.email` | the address a `verify` link confirms; `kind` may now be `verify` |
| `networks.activity_access` | NOT NULL, default `members` (`members`, `chosen`, `admins`; ADR-0020) |
| `network_members.can_see_activity` | NOT NULL, default 0: the "People I choose" switch |
| `commands.actor_id`, `device_events.actor_id` | who did it; no foreign key, so history outlives accounts. NULL for older rows |

| New table | Columns | Notes |
|---|---|---|
| `bridges` | `id`, `network_id`, `name`, `token_hash`, `created_by`, `created_at`, `last_seen_at`, `revoked_at` | home bridges. PK `id`; `token_hash` unique (only the hash of a token is stored); cascades from `networks`; `created_by` is set to NULL if the account is deleted; `bridges_network_idx` (`network_id`) |

## Retention

The events module (BE-009) prunes the database once at startup and then every `NEXUS_RETENTION_INTERVAL_MS` (default 1 h). It never prunes on a write path.

| Table | Rows deleted | Config (default) |
|---|---|---|
| `device_events` | `timestamp` older than the age limit, and all but the newest N rows | `NEXUS_EVENT_RETENTION_DAYS` (30), `NEXUS_EVENT_RETENTION_MAX_ROWS` (10 000) |
| `commands` | finished (`execution_status` other than `pending`) whose `completed_at` (or `created_at` if unset) is older than the age limit. Deleting a row frees its idempotency key | `NEXUS_EVENT_RETENTION_DAYS` (30) |
| `sessions` | expired or revoked | — |

Events and commands are deleted in batches of 500 with a yield to the event loop between batches, and only one pass runs at a time. The auth module also deletes expired sessions every hour. `pending` commands are never pruned; on startup any left `pending` are marked `failed`.

What goes into `device_events`: one row per loggable domain event. Read-only telemetry and desired-only changes are not logged (`backend/src/modules/events/README.md`).

```mermaid
erDiagram
  users ||--o{ sessions : has
  devices ||--|{ device_capabilities : has
  devices ||--|| device_states : has
  devices ||--o{ device_group_members : in
  device_groups ||--o{ device_group_members : contains
  devices ||..o{ device_events : "logged (no FK)"
  devices ||..o{ commands : "history (no FK)"
  devices ||--o| udp_device_keys : has
  networks ||--o{ network_members : has
  users ||--o{ network_members : in
  networks ||--o{ devices : owns
  networks ||--o{ device_groups : owns
  networks ||--o{ user_groups : owns
  networks ||--o{ access_codes : "join codes"
  user_groups ||--o{ user_group_members : has
  user_groups ||--o{ user_group_grants : has
  device_groups ||--o{ user_group_grants : "granted by"
  users ||--o{ account_tokens : has
  users ||--o| google_identities : links
```

## `commands`

Command history (FR-CMD-05). No FK to devices so history survives removal.

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `device_id` | text | NOT NULL |
| `command_type` | text | NOT NULL |
| `payload` | text | NOT NULL |
| `execution_status` | text | NOT NULL |
| `error` | text | — |
| `result_version` | integer | — |
| `created_at` | text | NOT NULL |
| `completed_at` | text | — |
| `idempotency_key` | text | — (CCR-REV-001, migration 0001) |
| `network_id` | text | → `networks.id`, on delete cascade (0008) |
| `actor_id` | text | who sent it; no foreign key (0009) |

Indexes: `commands_device_created_idx` (`device_id`,`created_at`), `commands_status_idx` (`execution_status`), partial unique `commands_device_idem_uq` (`device_id`,`idempotency_key`) `WHERE idempotency_key IS NOT NULL`

## `device_capabilities`

One row per capability; `configuration` holds the full contract Capability object; `position` keeps order.

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `device_id` | text | NOT NULL |
| `capability_name` | text | NOT NULL |
| `capability_type` | text | NOT NULL |
| `configuration` | text | NOT NULL |
| `position` | integer | NOT NULL |
| FK `device_id` | → `devices.id` | on delete cascade |

Indexes: `device_capabilities_name_uq` (unique `device_id`,`capability_name`)

## `device_events`

Event log (FR-LOG). No FK to devices so history survives removal.

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `device_id` | text | — |
| `event_type` | text | NOT NULL |
| `payload` | text | DEFAULT '{}' NOT NULL |
| `timestamp` | text | NOT NULL |
| `network_id` | text | → `networks.id`, on delete cascade; NULL is a hub event (0008) |
| `actor_id` | text | who did it; no foreign key (0009) |

Indexes: `device_events_device_ts_idx` (`device_id`,`timestamp`), `device_events_ts_idx` (`timestamp`), `device_events_network_idx` (`network_id`,`id`)

## `device_group_members`

Group membership; cascades from both sides.

| Column | Type | Constraints |
|---|---|---|
| `group_id` | text | NOT NULL |
| `device_id` | text | NOT NULL |
| PK | (`group_id`, `device_id`) | composite |
| FK `group_id` | → `device_groups.id` | on delete cascade |
| FK `device_id` | → `devices.id` | on delete cascade |

Indexes: `device_group_members_device_uq` (unique `device_id`: one group per device, 0003)

## `device_groups`

Groups (FR-DEV-07).

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `name` | text | NOT NULL |
| `description` | text | — |
| `created_at` | text | NOT NULL |
| `updated_at` | text | NOT NULL |
| `network_id` | text | → `networks.id`; required by trigger, cannot change (0008) |

Indexes: `device_groups_network_name_uq` (unique `network_id`,`name`)

## `device_states`

Exactly one row per device. `state` = reported (SRS name), `desired` = pending command values, `version` per ADR-0004.

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `device_id` | text | NOT NULL |
| `state` | text | DEFAULT '{}' NOT NULL |
| `desired` | text | DEFAULT '{}' NOT NULL |
| `version` | integer | DEFAULT 0 NOT NULL |
| `updated_at` | text | NOT NULL |
| FK `device_id` | → `devices.id` | on delete cascade |

Indexes: `device_states_device_id_unique` (unique `device_id`)

## `devices`

Device registry (SRS §7). `connection_status` is the Device.status shown to clients; `rev` +1 per metadata change.

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `name` | text | NOT NULL |
| `type` | text | NOT NULL |
| `adapter_type` | text | NOT NULL |
| `connection_status` | text | DEFAULT 'unknown' NOT NULL |
| `metadata` | text | DEFAULT '{}' NOT NULL |
| `adapter_config` | text | DEFAULT '{}' NOT NULL |
| `rev` | integer | DEFAULT 1 NOT NULL |
| `created_at` | text | NOT NULL |
| `updated_at` | text | NOT NULL |
| `network_id` | text | → `networks.id`; required by trigger, cannot change (0008) |

## `sessions`

SRS delta. Server-side sessions; only sha256(token) stored; sliding expiry (ADR-0003).

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `user_id` | text | NOT NULL |
| `token_hash` | text | NOT NULL |
| `client_type` | text | NOT NULL |
| `created_at` | text | NOT NULL |
| `last_seen_at` | text | NOT NULL |
| `expires_at` | text | NOT NULL |
| `revoked_at` | text | — |
| FK `user_id` | → `users.id` | on delete cascade |

Indexes: `sessions_token_hash_unique` (unique `token_hash`), `sessions_user_idx` (`user_id`), `sessions_expires_idx` (`expires_at`)

## `users`

Accounts. `role` is the hub role (ADR-0008); roles inside a network are in `network_members`.

| Column | Type | Constraints |
|---|---|---|
| `id` | text | PRIMARY KEY NOT NULL |
| `username` | text | NOT NULL |
| `password_hash` | text | NOT NULL |
| `role` | text | DEFAULT 'admin' NOT NULL (`admin`, `member`) |
| `status` | text | DEFAULT 'active' NOT NULL (`invited`, `active`, `disabled`); an invited account has an empty password hash |
| `email` | text | stored lower-case |
| `pending_email` | text | waiting for verification; not unique (0009) |
| `created_at` | text | NOT NULL |
| `unused_expires_at` | text | set by sign-up, see [Networks](#networks-migration-0008) |

Indexes: `users_username_unique` (unique `username`, case-sensitive), `users_email_unique` (unique `email`)

## `user_groups`, `user_group_members`, `user_group_grants`

Who may use which device groups (ADR-0015).

| Table | Columns | Keys and indexes |
|---|---|---|
| `user_groups` | `id`, `name`, `description`, `created_at`, `updated_at`, `network_id`, `auto_add_members`, `auto_grant_groups` | `user_groups_network_name_uq` (unique `network_id`,`name`); `network_id` required by trigger, cannot change |
| `user_group_members` | `user_group_id`, `user_id` | PK both; cascades from both sides; `user_group_members_user_idx` (`user_id`) |
| `user_group_grants` | `user_group_id`, `group_id` | PK both; cascades from both sides; both sides must be in one network (trigger) |

## `account_tokens`, `google_identities`, `account_events`

Accounts (ADR-0014).

| Table | Columns | Keys and indexes |
|---|---|---|
| `account_tokens` | `token_hash`, `user_id`, `kind` (`invite`, `reset`, `verify`), `created_at`, `expires_at`, `used_at`, `delivery`, `email` (0009) | PK `token_hash` (only the SHA-256 of a link token is stored); cascades from `users`; `account_tokens_user_idx` (`user_id`,`kind`) |
| `google_identities` | `sub`, `user_id`, `email`, `linked_at` | PK `sub`; `user_id` unique; cascades from `users` |
| `account_events` | `id`, `type`, `user_id`, `username`, `actor_id`, `timestamp`, `network_id` | no foreign key on the accounts, so history outlives them; `account_events_ts_idx` (`timestamp`) |

## `udp_device_keys`

One row per real (UDP) device (ADR-0013): `device_id` (PK, cascades from `devices`), `ciphertext`, `nonce`, `created_at`, `rotated_at`, `revoked_at`. The key is encrypted with the hub's master key, which is not in the database.
