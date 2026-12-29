# Wave 7 threat model and security review (QA-003)

Scope: ADR-0015 and ADR-0016 (networks, self sign-up, access codes) and the four web animation packages. Reviewed by reading the code on `integration/wave-7` and by running the tests named below, on temporary hubs. This is a review by the project's own tooling, not an external penetration test. The Rooms view (card UI8-04) was merged afterwards. Its code was read then: it calls no new route, and shows only devices and groups the page already has.

## Result

- **No way was found** for an account to read or control a device, group, event or member of a network it is not an active member of, over REST or WebSocket. That includes a stranger in no network, a pending member, an admin of another network, a removed member and the hub owner who is not in the network.
- Four defects were found (F-1 to F-4) and **have been fixed**. They are listed under [Findings](#findings).
- The largest risks are design limits: **plain HTTP on the LAN** and **whoever runs the computer can read everything**.

## What changed in who is trusted

Until Wave 7 every signed-in person had been invited. Now "signed in" means only that someone who can reach the hub chose a username.

- **Sign-up is open by default**, also on a hub upgraded from 2.1.0 (`NEXUS_SIGNUP`, `backend/src/server/config.ts`). A hub already on the Wi-Fi accepts new accounts from the first start after the upgrade. Such an account is in no network and sees nothing. Set `NEXUS_SIGNUP=off` to stop it.
- **The hub owner** (the accounts with the hub role "admin") manages accounts and hub codes and sees every network's name, admins and member count. They do **not** see the devices, groups or history of a network they are not in.
- That last point is a rule of the program, not a lock. **Whoever runs the computer** can read the database file, which holds every network's devices and history, and can reset any password from the command line. The hub owner can also get in from the app: by setting a member's password, or by disabling a network's only admin and then naming themselves. Naming an admin is written to the server log only. Use a hub only if you trust whoever runs it.

## Assets and attackers

| Asset | Where |
|---|---|
| Devices, their state and history, per network | database, hub API, WebSocket |
| Passwords, session tokens | database (argon2id; SHA-256 of tokens) |
| Hub codes and join codes | database, as a keyed MAC under a key from `secret.key` |
| The right to make accounts and networks | sign-up route, hub codes |

Attackers considered: a stranger on the Wi-Fi who signs up; a signed-in account of another network; a pending or removed member; someone who was given a join code they should no longer use; the hub owner; someone who listens on the LAN.

Test file short names, all under `backend/tests/` unless they start with `harness/`: `codes` = `integration/security/codes.test.ts`, `signup` = `integration/security/signup.test.ts`, `none` = `integration/security/no-network.test.ts`, `matrix` = `integration/security/network-matrix.test.ts`, `nadm` = `integration/security/network-admin.test.ts`, `ws` = `integration/ws/networks.test.ts`, `mig` = `database/networks-migration.test.ts`, `rep` = `contract/repositories.contract.ts`, `cross` = `harness/e2e/cross/networks-cross.spec.ts`, `w7` = `harness/tests/security/wave7.test.ts`.

## Risks N1 to N11 (plan section 5.7)

| # | Risk and protection | File | Test (file, name) | What is left |
|---|---|---|---|---|
| N1 | **A stranger signs up.** An account in no network gets empty lists, 404 for every id and no WebSocket data | `backend/src/modules/access/index.ts`, `websocket/index.ts` | none "no signed-in route tells it a device, group, event, member, user or network", "its WebSocket carries nothing about anyone", "a pending member sees nothing until approved; a removed one needs a valid code"; cross | `GET /server/info` and `/health` answer anyone, as before |
| N2 | **Guessing a code.** 50 random bits; 10 tries a minute per address; 10 wrong codes an hour per account; one error for every failure; `X-Forwarded-For` ignored | `modules/tenancy/codes.ts`, `core/codes.ts`, `core/limiter.ts` | codes "a code is 50 random bits, stored only as a keyed MAC, and returned once", "unknown, malformed, expired, used-up, revoked and wrong-kind answer alike", "10 tries a minute per address, over preview, join and create, X-Forwarded-For ignored", "10 wrong codes an hour lock that account only, whatever its address or session", "parallel wrong codes cannot overshoot the account limit", "many parallel joins with a single-use code: exactly one succeeds", "many parallel creations with one hub code: exactly one network" | Limits are in memory and reset when the hub restarts. Many accounts from many addresses each get their own allowance; at 50 accounts and 10 tries an hour, guessing 1 of 2^50 is not practical |
| N3 | **Another network's id in a request body.** Every id must belong to the target network, and database triggers refuse a row that crosses networks | `modules/access`, `modules/{devices,groups,userGroups}`, `backend/migrations/0008_networks.sql` | matrix "N3: an id in a request body must belong to the target network", "another network’s objects answer 404 exactly like unknown ids"; mig "no membership or grant crosses networks", "devices and both group tables need a network, which never changes" | None found |
| N4 | **Learning about other networks.** 404 for hidden ids; names unique per network only; a preview needs a valid code | `modules/access`, `modules/tenancy/index.ts` | matrix "another network’s objects answer 404 exactly like unknown ids", "lists, events and /auth/me cover exactly the caller’s networks"; rep "group and user-group names are unique per network only"; codes "unknown, malformed, ... answer alike" | The hub owner is told every network's name, admins and size (by design) |
| N5 | **Flooding with accounts.** 10 sign-ups an hour per address, 50 accounts, unused sign-ups removed after 7 days | `modules/auth/join.ts`, `modules/auth/lifecycle.ts`, `server/config.ts` | signup "10 an hour per address, refused before hashing, X-Forwarded-For ignored", "refused at the account limit, also when many arrive at once", "removes only unused sign-ups older than 7 days, and ends their sessions" | A stranger can fill the 50 places in a few hours and block sign-up for up to 7 days. Accounts an admin makes are not limited |
| N6 | **Finding out usernames at sign-up.** A chosen username can be "taken". Rate limited and accepted | `modules/auth/join.ts` | signup "two sign-ups for one username at once: one succeeds" (asserts `username_taken`), "10 an hour per address, ..." | Accepted. Sign-in itself does not tell: `integration/security/login.test.ts` "unknown user and wrong password: same status, code, message and headers" |
| N7 | **A removed member keeps watching.** Their live view is recomputed at once and they get `access.changed` | `websocket/index.ts`, `modules/tenancy/index.ts` | ws "N7: removal, approval and role changes recompute the view at once"; w7 "N7, N8: a removed member gets nothing by subscribing or connecting again"; cross | What they already saw stays on their screen or in their app until it refreshes |
| N8 | **A leaked join code.** Expires in 7 days, 10 uses, one per network, revocable, removal revokes it, optional approval | `modules/tenancy/{codes,index}.ts` | codes "join codes: network admins only, one active, revocable", "removing someone revokes the join code they know; leaving does not", "no use for a preview, a member, a pending request or a join that fails", "a deleted network’s join code is dead"; w7 "N7, N8: ..." (join date in the member list) | The plan also promised "joined" in the network's activity. **That was not built** (CCR-BE-016-1). The member list shows each member's join date instead, so someone who joins and leaves again before you look is not visible to you. A pending request can also use up a code's 10 uses by asking and withdrawing |
| N9 | **Losing data in the upgrade.** Migration 0008 only adds; a backup is written first | `backend/migrations/0008_networks.sql`, `database/connection.ts` | mig "a populated 2.1.0 hub keeps every row and every account’s view", "no table is rebuilt" | The backup is a plain copy of the database (mode 0600) next to it; delete it when you no longer need it |
| N10 | **Exhausting the hub.** 3 administered networks per account, 200 devices per network, password changes rate limited | `modules/tenancy/index.ts`, `modules/devices`, `modules/auth` | codes "an account may administer 3 networks, without using up the code it is refused with", "a network holds 200 devices", "password changes have the login rate limit" | The hub owner is not held to 3. Device groups and user groups have no limit |
| N11 | **A harmful package update.** Exact versions, lockfile with checksums, no install scripts except `esbuild`, pages load nothing from outside | `web/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` | w7 "N11: the four animation packages are pinned exactly and run no install script"; `harness/e2e/web/offline.spec.ts` "every page loads with no request to any host but the hub"; `harness/e2e/web/offline-wave7.spec.ts` "sign-in, sign-up, welcome and networks ask no host but the hub" | A package already harmful at the pinned version would not be caught: no code audit of the four was done here |

## Other points

| Topic | State |
|---|---|
| Plain HTTP on the LAN (R-3, ADR-0006) | Passwords, codes, cookies and tokens cross the Wi-Fi unencrypted, so anyone listening on it can read them and use them. This matters more now that strangers on the same network can also sign up. TLS is the recommended next step |
| No password reset by email for people who signed up | No email is asked for. The hub owner can set a new password (**Users**, web or Android), add an email address and send a reset link, or run `pnpm nexus user:reset-password`. |
| Codes and passwords afterwards | Returned once and not logged: codes "... returned once"; `harness/tests/security/accounts-secrets.test.ts` "hub and join codes appear once, then nowhere: log, responses or socket"; cross (hub log check) |
| Member emails | A network admin never learns them: nadm "a network admin never learns a member’s email address" |
| Cross-site sign-up | signup "a cross-site form cannot sign anyone up, as for login" |
| Last admin | nadm "the last admin can neither leave nor be demoted", "the hub owner names an admin only for a network without one" |
| Clean-up never removes real users | signup "removes only unused sign-ups ...": accounts that joined, asked, made a network, were invited, made by an admin or the CLI, linked to Google, promoted or disabled all stay |
| Hub admin and network admin are separate | nadm "D3: making someone a hub admin gives them no devices". The reverse also holds: making a hub admin a "member" on the Users page leaves them admin of the networks they administer |

## Findings

All four are fixed. Reproductions, fixes and their tests are in `docs/ledger-notes/QA-003.md`.

| # | Severity | Finding |
|---|---|---|
| F-1 | Medium, fixed | Disabling or deleting an account did not revoke join codes, so the same person could make a new account and join again with a code they remembered. Now the codes of all its networks are revoked with it |
| F-2 | Medium (function, not a leak), fixed | On a new hub, people who joined "Home" saw no devices, unlike every network made later (plan D4). Now "Home" on a new hub shares by default too. **This means a join code for "Home" gives control of its device groups at once**, unless the owner narrows "Everyone" or turns on approval. Upgraded hubs are unchanged |
| F-3 | Low, fixed | Usernames differing only in capitals were different accounts (`priya`, `Priya`). New ones are now refused. Names that look alike in other ways (`priya1`, `pr1ya`) are still possible |
| F-4 | Low, fixed | The web app offered the hub owner no way to set a new password for an account without email. **Users** now has "Set password" |

## Not covered

No physical phone, no Safari or Firefox, no real router between devices, no load test, no audit of third-party package code.

## Recommended order

1. TLS for the LAN (R-3).
2. The "joined" activity entry (CCR-BE-016-1).
