# ADR-0008 — Accounts: first-run setup, invites, roles, sessions, sync status

**Status:** Accepted (owner decision, 2026-12-23, Wave 5A). Extends ADR-0003.

> **Invite codes were removed in contract 2.0.0; see [ADR-0014](ADR-0014-accounts-email-invitations-google.md).** The "Invites" section below, `POST /auth/register`, `/invites` and the `invites` table are history. Setup, roles, sessions and sync status still apply.

> **Superseded in part by [ADR-0016](ADR-0016-networks-open-signup-access-codes.md) (Wave 7).** (1) In "Context", the choice of "not open sign-up": anyone may now sign up, and reaches nothing until a code puts them in a network. (2) In "Roles", "`admin` and `member`. Both can use every device, group, command, discovery and event feature. Only an admin can manage users": `users.role = admin` now means hub owner, and device rights come from network membership. (3) In "First-run setup", the first user now also becomes admin of the network "Home". The rest of that section, sessions, sync status and the last-hub-admin rule still apply.

## Context

Until Wave 4 the first account could only be made with the CLI (`pnpm nexus user:create`) or the `NEXUS_BOOTSTRAP_*` variables, and nobody could add more users. The owner opened the dashboard in LAN mode and had no way in. The owner chose **first-run setup plus invite codes** (not open sign-up: on a shared Wi-Fi or hotspot any stranger could create an account and control devices), and asked for account/session management, user management, a visible sync status with a resync action, and the same features on Android.

## Decision

### Roles
- `admin` and `member`. Both can use every device, group, command, discovery and event feature. Only an admin can manage users and invites (`/users/*`, `/invites/*`): a member gets `403 FORBIDDEN`.
- There is always at least one admin: demoting or deleting the last admin is `409 CONFLICT`.
- Existing users (made by the CLI or bootstrap) are admins.

### First-run setup (no user exists yet)
- `GET /auth/setup` (public) says `{ needsSetup, codeRequired }`.
- `POST /auth/setup` (public, rate-limited like login) creates the first admin and signs them in (`LoginResponse`).
  - From this Mac (a loopback peer address) no code is needed.
  - From any other device the body must carry `setupCode`: a one-time code the hub prints in its terminal at startup while no user exists (10 characters, Crockford base32, shown as `XXXXX-XXXXX`; never logged by the JSON logger, never in `/server/info`, never in a QR code).
  - Once any user exists, `POST /auth/setup` is `409 CONFLICT` and `needsSetup` is false. The check-and-create runs in one transaction.
- The CLI and `NEXUS_BOOTSTRAP_*` keep working.

### Invites
- An admin creates an invite: role (`member` by default, or `admin`) and lifetime (1–168 hours, default 24). The response carries the invite **code once**; only its sha256 is stored. Format as the setup code.
- `POST /auth/register` (public, rate-limited) with `{ inviteCode, username, password, clientType }` creates the user with the invite's role, marks the invite used, and signs them in. An unknown, used, revoked or expired code gets one generic `403 FORBIDDEN` "Invite code is invalid or expired" (no oracle). A taken username is `409`.
- Admins list invites (status: active, used, expired, revoked; who used it), and revoke unused ones.
- Invite codes are typed, never put in `nexus://` links or QR codes (the owner's Wave 3 rule: links carry the hub URL only). The web invite dialog shows the hub URL and the code side by side.

### Own account and sessions
- `POST /auth/password` `{ currentPassword, newPassword }` changes the caller's password and signs out every *other* session of that user; the current one stays.
- `GET /auth/sessions` lists the caller's active sessions (`id`, `clientType`, `createdAt`, `lastSeenAt`, `expiresAt`, `current`).
- `DELETE /auth/sessions/:id` signs out one of the caller's sessions (404 for anyone else's); `POST /auth/sessions/revoke-others` signs out all but the current one.
- Every revocation in the hub publishes `session.revoked`, so open WebSockets close with 4001 at once (CCR-BE-008-1).

### User management (admin)
- `GET /users`, `POST /users` (username, password, role), `PATCH /users/:id` (role), `DELETE /users/:id` (also deletes their sessions; an admin can't delete themselves), `POST /users/:id/password` (reset; signs out all of that user's sessions).
- Password rules are the existing ones (ADR-0003, `MIN_PASSWORD_LENGTH`).

### Sync status ("desync")
No API change. Both clients show one sync indicator with these states and a **Resync now** action (reconnect + subscribe + snapshot, ADR-0004):
- **Live**: socket open, last snapshot applied; show "synced <time>".
- **Reconnecting**: socket lost; show the attempt and the next retry; data stays visible but marked stale after 10 s.
- **Offline**: the client has no network (hint only, Android) or the hub is unreachable.
- **Resynced after a server restart** (bootId changed) or after a sequence gap: a short notice; the data was reloaded.
- **Signed out** (4001): back to sign-in, with the reason.

## Consequences
- Contract 1.2.0 (additive): new schemas and 15 routes; `User.role` gains `member`; `RouteDef.admin` marks admin-only routes (OpenAPI lists 403).
- Migration 0002: `invites` table. `users.role` needs no migration (text column; existing rows are `admin`).
- The security sweep (TST-003) covers the new routes automatically; it must also check that a member gets 403 on every admin route.
