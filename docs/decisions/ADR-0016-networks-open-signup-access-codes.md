# ADR-0016 — Networks, per-network admin, open sign-up and access codes

**Status:** Accepted (owner decisions D1–D4, 2026-12-28, Wave 7). **Supersedes in part:** ADR-0008 (no open sign-up), ADR-0014 (who creates accounts) and ADR-0015 (admins see and manage everything). Plan: `docs/plans/WAVE7_PLAN.md` §1 and §5. Not yet built: cards BE-015, BE-016, WEB-010, AND-009 and QA-003 implement it.

## Context

The owner wants anyone to be able to sign up. Creating a network must need a special access code and make the person admin of that network only; joining someone else's network must need that network's code, verified by the hub.

ADR-0008 rejected open sign-up because every account could control every device. That reason goes away only if an account on its own reaches nothing, and networks are really separate.

## Decision

- **D1. Two kinds of code.** A **hub code** (from the hub's owner, one use, 24 h) lets a signed-up user create one network. A **join code** (from a network's admin, 10 uses and 7 days by default) lets a user join that network. A new account has no network and can see nothing.
- **D2. Admission.** A valid join code admits at once. Each network has an **"Approve new members"** switch, off by default.
- **D3. Admin is per network.** The hub owner (`users.role = admin`) still manages accounts, hub codes and hub settings, but no longer sees devices in networks they don't belong to.
- **D4. Defaults.** In a **new** network, members can control every device group unless the admin narrows it. Access on an existing hub does not change on upgrade.

A **network** is not a device group. A network admin creates device groups freely, with no code. The first person on a new hub becomes hub owner and admin of a first network, "Home".

## Roles

| Can | Hub owner | Network admin | Network member | No network |
|---|---|---|---|---|
| Manage accounts, hub codes, hub settings | yes | no | no | no |
| Add, remove, group and provision devices; user groups; join code; members | only in networks they administer | own network | no | no |
| See and control devices | only in their networks | all in own network | granted device groups | nothing |
| List all networks (name, admins, counts) | yes | no | no | no |
| Name a new admin for a network whose admins are all gone or disabled | yes, logged | no | no | no |

Making someone a hub admin gives them no devices. The last admin of a network can't leave or be demoted (409). An account without an email address can only have its password reset by the hub owner; the sign-up page says so.

**Honest limit: the hub owner.** The hub owner owns the computer, the database and password resets, so they could get into any network if they set out to. D3 gives privacy by default, not protection from the hub's owner. The hub owner's network list says so.

## Data and upgrade (migration 0008)

- New tables `networks`, `network_members` and `access_codes`.
- Nullable `network_id` columns on devices, device groups, user groups and both event tables. Only `ADD COLUMN`, `CREATE` and `DROP INDEX`: a SQLite table rebuild inside the migration transaction deletes all child rows.
- "Home" is always created, and everything that exists moves into it. Hub admins become its admins; other users become members. Existing access does not widen.
- Group and user-group names are unique per network. Triggers refuse rows that cross networks.
- The database is copied to `nexus.db.before-0008` (mode 0600) before pending migrations run.

## Codes

- 10 Crockford characters (50 random bits), stored only as an HMAC with a key derived from the hub's secret key.
- Returned once, when made. Never in a URL, QR code, log or account event.
- Wrong, expired, used-up and revoked codes give one identical 403. Checking, counting the use and adding the member are one transaction.
- Limits: 10 tries per minute per address and 10 wrong codes per hour per account. The join preview counts too.
- One active join code per network; a new one revokes the old.

**Honest limit: plain HTTP.** Someone listening on the same network can read a code as it is typed, as they can read a password today (ADR-0006). A challenge scheme would not help while the session cookie travels the same way. Short lifetimes, use counts and the approval switch limit the damage; TLS (R-3) is the real fix.

## API, enforcement and settings

- Contract 2.2.0 (networks) then 2.3.0 (sign-up and codes), both additive (plan §5.5).
- Every access rule stays in `backend/src/modules/access`. The `null` meaning "sees everything" is removed. Hidden objects answer 404. Ids in request bodies must belong to the target network, because a foreign device id would otherwise move that device.
- `NEXUS_SIGNUP=open|off` (default `open`), `NEXUS_MAX_ACCOUNTS` (default 50). Sign-up takes no email address.

## Consequences

- "Signed in" no longer means "trusted". Each risk in plan §5.7 (N1–N11) needs a test.
- At most 3 networks per account and 200 devices per network; 10 sign-ups per hour per address; unused new accounts are removed after 7 days.
- Usernames can be discovered through sign-up ("taken"). Accepted, and rate limited.
- Sign-up with Google stays forbidden (ADR-0014). Devices can't move between networks: remove and add again.
- Undo: `NEXUS_SIGNUP=off` switches sign-up off. Going back past migration 0008 means restoring `nexus.db.before-0008`.
