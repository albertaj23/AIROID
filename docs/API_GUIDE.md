# API guide

A practical guide to the hub's REST and WebSocket API. The complete list of endpoints and schemas is generated from the contracts: [API_SPECIFICATION.md](API_SPECIFICATION.md), `contracts/generated/openapi.json` and `contracts/generated/json-schema/`. Example bodies for every schema are in `contracts/fixtures/valid/`.

- Base path: `/api/v1`. Contract version **2.3.0**. Realtime protocol **1** at `/api/v1/ws`.
- The source of truth is the zod code in `contracts/src/`. If this guide and the code disagree, the code wins.

The examples use `curl` against a hub on `http://127.0.0.1:3000`, with the fake credentials `admin` / `change-me-please`.

## Conventions

These rules come from ADR-0007, and every client relies on them:

- **Optional fields are absent, never `null`.**
- **Request bodies are strict.** An unknown key gets `400 VALIDATION_FAILED`.
- **Responses can gain fields at any time.** Ignore fields you don't know, and ignore WebSocket message types you don't know.
- **Timestamps** are ISO-8601 UTC with milliseconds, for example `2026-12-23T15:27:47.456Z`.
- **IDs** are ULIDs with a type prefix: `dev_`, `cmd_`, `evt_`, `grp_`, `usr_`, `ses_`, `cand_`, `boot_`, `net_`, `ugr_`, `acc_`. They sort in creation order.
- **Host header.** The hub answers only when `Host` is an IP address, `localhost`, a `.local` (mDNS) name or the Mac's own name. Any other name gets `403 FORBIDDEN` "Host not allowed". This blocks DNS rebinding: a web page can't reach a hub on this Mac by re-pointing its own domain at 127.0.0.1. Use the IP address or the `.local` name; a custom DNS name or a reverse proxy is not supported.
- **Headers on every response:** a strict `Content-Security-Policy` (same-origin scripts, styles and connections; `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`. API responses also carry `Cache-Control: no-store`.
- **The online hub** (`NEXUS_HOSTED=1`, ADR-0018) differs as follows:
  - Only the public host is answered; `healthcheck.railway.app` and `localhost` for `GET`/`HEAD /health` alone. Anything else is `403`.
  - Every response carries `Strict-Transport-Security: max-age=31536000`.
  - The session cookie is `__Host-nexus_session` with `Secure`; the plain name is not accepted. The Google cookies are `Secure`.
  - The Origin rule compares with `NEXUS_PUBLIC_URL`; `Host` and `X-Forwarded-*` are not used for it.
  - Address limits count the proxy's `X-Real-IP` (IPv6 by /64); without a usable one, everyone shares one limit.
  - `POST /auth/setup` needs `NEXUS_SETUP_CODE` even from loopback (`403` without the variable). 20 tries over all addresses, then a wait of up to a minute, on top of 10 a minute per address.
  - `GET /auth/setup` sends `hosted: true` and `emailRequired: true`, and a posted Google ID token needs the hub's nonce.
  - `POST /networks` and `POST /networks/join` need a verified email or a linked Google account (the hub owner does not): `409`, `details.reason` `email_unverified`, before any code is looked at.
  - Google's redirect URI is `<NEXUS_PUBLIC_URL>/api/v1/auth/google/callback`.
- **Never put a token in a URL.** Use the cookie or the `Authorization` header. Query strings are not written to the hub's log.

## Authentication

Every endpoint needs a session except `GET /health`, `POST /auth/login`, the first-run setup (`GET`/`POST /auth/setup`), sign-up (`POST /auth/signup`), the join and password-reset link routes, and Google sign-in and sign-up (see [API_SPECIFICATION.md](API_SPECIFICATION.md)). Without one you get `401 UNAUTHENTICATED`.

### Sign in

```bash
curl -s -X POST http://127.0.0.1:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"change-me-please","clientType":"android"}'
```

`clientType` decides how the session token travels:

| `clientType` | Token | Send it as |
|---|---|---|
| `web` | `Set-Cookie: nexus_session=…; HttpOnly; SameSite=Strict; Path=/`, never in the body | the cookie (the browser does this) |
| `android` (also scripts and tools) | `token` in the response body | `Authorization: Bearer <token>` |

The response always has `user` and `session` (`id`, `clientType`, `expiresAt`):

```json
{
  "user": { "id": "usr_…", "username": "admin", "role": "admin", "createdAt": "…" },
  "session": { "id": "ses_…", "clientType": "android", "expiresAt": "…" },
  "token": "…43 characters…"
}
```

For scripts, keep the token in a variable:

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"change-me-please","clientType":"android"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
curl -s http://127.0.0.1:3000/api/v1/auth/me -H "Authorization: Bearer $TOKEN"
```

Rules:

- A wrong username or password gets `401` with the same message for both.
- Login is limited to 10 attempts per minute per IP (`429 RATE_LIMITED`).
- Each username also gets 10 failures in 15 minutes (capitals ignored, unknown names included). After that, attempts must wait 1 s, then 2 s, doubling up to 60 s (`429` with `retry-after`). A successful sign-in or a password reset clears it; open sessions are never affected.
- At most 4 passwords are hashed at once; others wait, and when too many wait the answer is `429`.
- Sessions last 30 days and slide: any authenticated request pushes the expiry 30 days out, at most once a minute. An open WebSocket does not extend a session.
- `POST /auth/logout` ends the current session (`204`). `GET /auth/me` returns the user and session.

### Accounts and sessions (ADR-0008, ADR-0014)

| Endpoint | Who | What |
|---|---|---|
| `GET /auth/setup` | anyone | `{ needsSetup, codeRequired, signupOpen, recovery?, emailRequired? }`: `recovery` when the hub can send mail; `emailRequired` when sign-up needs an address; `needsSetup` while no account exists; `codeRequired` is true unless the caller is the hub's own Mac; `signupOpen` when `POST /auth/signup` would accept a new account |
| `POST /auth/signup` | anyone | `{ username, password, clientType, email? }` creates a member account and signs in (`LoginResponse`). An `email` is kept as `user.pendingEmail` and gets a verification link. `409` with `details.reason` `setup_required`, `username_taken` or `account_limit`; `403` when the hub has sign-up off (`NEXUS_SIGNUP=off`). 10 attempts an hour per address |
| `POST /auth/setup` | anyone, once | `{ username, password, clientType, setupCode? }` creates the first admin and signs in (`LoginResponse`). Wrong or missing code from another device: `403`. Already set up: `409`. Rate-limited like login |
| `POST /auth/password` | you | `{ currentPassword, newPassword }` → `204`; your **other** sessions are signed out. Wrong current password: `403`. 10 a minute per address |
| `GET /auth/sessions` | you | your active sessions, with `current: true` on this one |
| `DELETE /auth/sessions/:id` | you | sign out one of your sessions (`204`; someone else's id is `404`) |
| `POST /auth/sessions/revoke-others` | you | `{ revoked: n }` |
| `DELETE /auth/me` | you | `{ currentPassword }`, or `{ idToken }` (a Google ID token under 5 minutes old) for an account without a password → `204`. `409` with `details.reason` `last_hub_owner`, `only_member` (delete the network first) or `last_network_admin` |
| `GET /users`, `POST /users`, `PATCH /users/:id`, `DELETE /users/:id`, `POST /users/:id/password` | hub owner | list, create (`username`, `role`, plus `email` for an invitation or `password` for an active account), change role, delete (also their sessions), reset password (signs out all their sessions). The last admin can't be demoted or deleted, and you can't delete yourself: `409` |

A member gets `403 FORBIDDEN` on every admin route (hub-owner routes and network-admin routes alike). The setup code looks like `ABCDE-12345`; case and the dash don't matter, and `I`/`L`/`O` are read as `1`/`1`/`0`. Every sign-out above closes that session's open WebSockets at once (close `4001`).
- If both are sent, the `Authorization` header wins over the cookie. A malformed `Authorization` header gets `401`.
- A password reset on the Mac revokes every session of that user.

An account that signed itself up and never created or joined a network (nor asked to), and is not the admin is removed after 7 days, with its sessions. This includes an account made by signing up with Google; linking Google to an account that already exists keeps it. On the online hub a password sign-up whose address is not confirmed is removed after 48 hours (as long as its link lasts); confirming the address starts the usual 7 days.

A request whose headers or body are not complete after 30 seconds is given up on.

### Sign-up with Google (ADR-0019)

| Endpoint | Who | What |
|---|---|---|
| `POST /auth/google/nonce` | anyone | `{ nonce, expiresAt }`: put it in the next Google ID token. Single use, 10 minutes, kept in memory (a restart voids it). `409` without Google; 10 a minute per address |
| `POST /auth/google/token` | anyone | `{ idToken, clientType, nonce?, offerSignup? }` signs in a linked account. An unknown one gets `403`, or with `offerSignup` `200 { signup: { ticket, email, suggestedUsername, expiresAt } }`; a web client gets the ticket only as a cookie, so `signup` has no `ticket` |
| `POST /auth/google/signup/info` | anyone | `{ ticket? }` (the web sends `{}`) → `{ email, suggestedUsername, expiresAt }`. `410` when the ticket is missing, altered, expired or used |
| `POST /auth/google/signup` | anyone | `{ ticket?, username, password?, clientType }` creates a member account with that verified email, links Google and signs in (`LoginResponse`). `web` uses only the cookie and needs a matching `Origin`; `android` only `ticket` |

**The nonce.** An ID token that a client posts (sign-in, join, link, delete account) may carry a nonce. If it does, or the body has `nonce`, it must be one this hub issued, unexpired and unused, and the two must agree; it is used up once the token's signature has verified. A token without one is still accepted, for older apps.

**Refusals.** Sign-up is offered and finished under the rules of `POST /auth/signup`: `403` when sign-up is off, `409` with `details.reason` `setup_required` or `account_limit`, and the same 10 attempts an hour per address. An email that already has an account is never linked or offered: `409`, `details.reason` `email_in_use` (an unverified `pendingEmail` does not count). `409` `username_taken` leaves the ticket usable. An address the hub cannot show (unusual characters) is `409` `email_unusable`. A disabled linked account stays `403`.

Confirming an email address unlinks a linked Google account that has a different address (`google.unlinked`); an account without a password gets `409` instead.

**Web redirect.** An unknown account comes back to `/signup/google` with the ticket in the `nexus_signup` cookie (`httpOnly`, `SameSite=Lax`, 10 minutes), never in the address. Problems come back to `/login?google_error=`: `email_in_use`, `signup_closed`, `expired` (the redirect took over 10 minutes) and the earlier reasons.

The password is optional. With one, the person can also sign in with the username, on the web and on Android. Without one, "Forgot password?" sets one later, when the hub can send mail.

### Passwords, email and recovery (ADR-0019)

**Passwords** are 10 to 256 characters and are refused if they are in the common list (`backend/assets/`), contain the username or the part of the email before `@` (4 characters or more), contain "airoid" or "nexus", or are one repeated or sequential run. The answer is `400 VALIDATION_FAILED` with a plain-words `message` and `details.field`. This applies wherever a password is set, including the CLI; old passwords keep working.

| Endpoint | Who | What |
|---|---|---|
| `POST /auth/email` | you | `{ email, currentPassword }` → `202`. The address waits in `pendingEmail` until verified; a verified address that it replaces is told. An account without a password gets `409`: set one with "Forgot password?" first |
| `POST /auth/email/resend` | you | a new link (`202`); older ones stop working. Set, change and resend share 5 an hour per account, and 15 a day per client address together with sign-ups that give an address |
| `POST /auth/email/verify` | anyone | `{ token }` → `204`. Links work once, for 48 hours. `410` when used, replaced or expired; `409` if another account verified the address first |
| `POST /auth/forgot` | anyone | `{ identifier }` (username or verified email) → always `202 {}`, with the work done after the answer. 3 links an hour and 5 a day per account; 10 requests an hour and 20 a day per address (and 10 a minute). The link lasts 1 hour. Nothing is mailed to invited or disabled accounts |

Sign-up and these routes never say that an address is taken: that address is told it already has an account. Those mails and verification links are limited to 3 per inbox per hour (further ones are dropped without saying so). An inbox ignores a `+tag`, and for `gmail.com` and `googlemail.com` also dots and which of the two is used. The 15 a day per client address is counted before anything is looked up, and answers `429` with `retry-after`. After every change or reset of a password a notice goes to the verified address, and the account's links and any address waiting to be confirmed stop working. Without mail, `forgot`, `email` and `resend` answer `409` with the reason.

**Mail** (`NEXUS_MAIL_TRANSPORT`): `smtp`, `brevo` (Brevo's HTTPS API; needs `NEXUS_BREVO_API_KEY` and `NEXUS_MAIL_FROM`), `file` or `none`. At most `NEXUS_MAIL_DAILY_MAX` mails (default 100) in 24 hours; Each kind has its own part of that: 60% for verification and "already registered" mails, 30% for reset links asked for with `forgot`, and the rest (10 at the default) for invitations, notices and an admin's reset links. Past its part a mail is marked `failed` and recorded as `mail.failed`; other kinds are not affected. The count is kept in memory.

### Networks (contract 2.2.0, codes 2.3.0)

Every device, device group, user group and history record belongs to one network. An account can be in several, with a role in each.

| Who | What they see and do |
|---|---|
| Network admin | everything in that network, including its user groups and members |
| Member | the device groups granted to their user groups there, and the devices in them |
| Pending member, or in no network | nothing |
| Hub owner (`role: admin` on the account) | accounts, hub events, the list of networks, hub codes, and creating networks without one. **No devices** of a network they are not in |

| Endpoint | Who |
|---|---|
| `GET /networks` | you: your networks, with role, status and `canSeeActivity` |
| `POST /networks` `{ name, hubCode? }` | the hub owner, or anyone with a hub code. The answer carries the network's first join code, once |
| `POST /networks/join/preview`, `POST /networks/join` `{ code }` | anyone signed in, with a join code |
| `GET`, `POST`, `DELETE /networks/:id/join-code` | its admins |
| `GET`, `POST /hub/codes`, `DELETE /hub/codes/:id` | hub owner |
| `PATCH /networks/:id`, `DELETE /networks/:id` (body `{ name }`; refused while it has devices) | its admins |
| `GET /networks/:id/members`, `PATCH`, `DELETE /networks/:id/members/:userId` | its admins; anyone may remove themself |
| `GET /hub/networks`, `POST /hub/networks/:id/admins` (only for a network with no admin who can sign in) | hub owner |

- A network you are not in is answered like one that does not exist. Something you can see but do not administer is `403`.
- Create requests take an optional `networkId`. Leave it out if you administer exactly one network; with several it is required (`400`).
- Ids in a request body must belong to that network. A foreign id gets the same `400` as an unknown one.
- The last active admin of a network can't be demoted or removed (`409`).
- `GET /events` takes `networkId` as a filter.
- Disabling or deleting an account ends its sessions and revokes the join codes of its networks, which it may know.
- A username is taken if another account has it in any mix of capitals (`409`). Sign-in compares it exactly.
- Approving a discovery candidate takes `networkId` by the same rule as the other create requests.
- The hub owner can also add people with `POST /users` and `networkId`.

#### Codes (ADR-0016)

A code looks like `ABCDE-12345`; case and the dash don't matter, and `I`/`L`/`O` are read as `1`/`1`/`0`. It is returned by the call that makes it and never again, so show it then. Send it only in a request body, never in a URL.

| Code | Made by | Lasts | Uses |
|---|---|---|---|
| Hub code (create one network) | hub owner: `POST /hub/codes` or `pnpm nexus hub:code` | 24 hours | 1 |
| Join code (one network) | its admins: `POST /networks/:id/join-code` `{ maxUses?, expiresInDays? }`; also returned by `POST /networks` | 7 days (1–30) | 10 (1–50) |

- A network has one join code at a time: a new one replaces the old. `GET` answers `{ joinCode: { createdAt, expiresAt, maxUses, usesLeft } }` or `{}`; `DELETE` revokes (`204`).
- Every code that cannot be used (unknown, mistyped, expired, used up, revoked, or of the other kind) gets the same `403` "This code is not valid or has expired". So does creating a network without a code.
- `preview` returns `{ networkName, admins, approveJoins }` and uses nothing.
- `join` returns your membership `{ id, name, role, status }`. With `approveJoins` on, `status` is `pending`: you see nothing until a network admin approves you (`PATCH /networks/:id/members/:userId`), and clients learn of it through `access.changed` on the WebSocket. Joining a network you are already in (or waiting for) returns that membership and uses nothing.
- Removing someone (or turning down their request) also revokes the join code, so they can't come straight back. Make a new one for the next person. Leaving a network yourself doesn't revoke it.
- Limits, on the three code routes: 10 attempts a minute per address, and 10 wrong codes an hour per account (`429 RATE_LIMITED`, `retry-after`).
- An account can administer at most 3 networks when creating another (`409`, `details.reason: network_limit`); the hub owner is not limited. A network holds at most 200 devices (`409`, `details.reason: device_limit`).

### The Origin rule

For **cookie** sessions, every `POST`, `PATCH`, `PUT` and `DELETE`, and every WebSocket upgrade, must carry an `Origin` header that matches the `Host` header (scheme, host and port; default ports are normalised, and `https://` never matches an `http://` hub). A missing or different `Origin` gets `403 FORBIDDEN`. Browsers send it on their own.

For **Bearer** sessions, `Origin` may be left out. If one is sent, on any request or WebSocket upgrade, it must match too; otherwise `403 FORBIDDEN`.

```bash
# cookie session from curl: send the Origin yourself
curl -s -b cookies.txt -X POST http://127.0.0.1:3000/api/v1/groups \
  -H 'Content-Type: application/json' -H 'Origin: http://127.0.0.1:3000' \
  -d '{"name":"Kitchen"}'
```

## Errors

Every error has the same shape:

```json
{ "error": { "code": "VALUE_OUT_OF_RANGE", "message": "brightness must be between 0 and 100",
             "details": { "commandId": "cmd_…" }, "requestId": "req-g" } }
```

- Switch on `code`, never on `message`. Show `message` to people.
- `details` is optional and depends on the code (below).
- `requestId` matches the `reqId` in the hub's log line for that request.

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Body, query or params don't match the schema, unknown keys, a body over 256 KiB, unknown group ids. `details.issues` is a list of `{path, message}`, for example `{"path":"body.name", …}` |
| `UNAUTHENTICATED` | 401 | No session, or it expired or was revoked. Also a wrong login |
| `FORBIDDEN` | 403 | The Origin rule; a Host that is not allowed; a member on an admin route; a wrong setup code or wrong current password (ADR-0008) |
| `NOT_FOUND` | 404 | Unknown id or unknown route |
| `CONFLICT` | 409 | Duplicate name (for example a group), or an idempotency key reused with a different command (`details.commandId`, `details.idempotencyKey`) |
| `CAPABILITY_UNSUPPORTED` | 422 | The device has no such capability, or `toggle` on a non-boolean capability. `details.commandId` |
| `CAPABILITY_READ_ONLY` | 422 | The capability isn't writable. `details.commandId` |
| `VALUE_OUT_OF_RANGE` | 422 | Wrong type, out of range, off the step, not in the enum, too long. `details.commandId` for commands |
| `ADAPTER_UNAVAILABLE` | 422 | Registering a device whose `connection` has no adapter on this hub (only `simulator` exists in the MVP), or a simulator call on a device that isn't simulated |
| `DEVICE_OFFLINE` | 409 | Reserved. A command to an offline device returns `200` with a `failed` record instead (see below) |
| `ADAPTER_TIMEOUT` | 504 | Reserved. A timeout returns `200` with a `timed_out` record instead |
| `ADAPTER_ERROR` | 502 | Reserved. An adapter failure returns `200` with a `failed` record instead |
| `RATE_LIMITED` | 429 | Too many logins, sign-ups, password changes, mail requests, code attempts or live connections, or the hub is busy hashing |
| `INTERNAL` | 500 | A bug or a storage error. The hub logs the cause |

`DEVICE_OFFLINE`, `ADAPTER_TIMEOUT` and `ADAPTER_ERROR` appear today only inside a `CommandRecord.error`, not as HTTP errors.

## Devices

```bash
# list, with state, optionally filtered
curl -s "http://127.0.0.1:3000/api/v1/devices?include=state&type=light" -H "Authorization: Bearer $TOKEN"

# simulator profiles, to build an "add device" form
curl -s http://127.0.0.1:3000/api/v1/simulator/profiles -H "Authorization: Bearer $TOKEN"

# register a simulated light
curl -s -X POST http://127.0.0.1:3000/api/v1/devices \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Desk Lamp","type":"light","connection":"simulator",
       "capabilities":[{"name":"power","type":"boolean","writable":true},
                       {"name":"brightness","type":"integer","min":0,"max":100,"step":1,"unit":"%","writable":true}],
       "adapterConfig":{"profile":"light"}}'
```

- Devices are listed in registration order. `state` is included only with `?include=state`.
- `capabilities` and `connection` are fixed after registration. `PATCH /devices/:id` changes `name`, `type`, `metadata` and `groupIds`.
- `rev` goes up by 1 on every metadata change, including group membership.
- `state.version` goes up by 1 on every change to reported values, desired values or status.
- `POST /simulator/devices/:id/connectivity` with `{"online":false}` takes a simulated device offline.

## Commands

```bash
curl -s -X POST http://127.0.0.1:3000/api/v1/devices/$DEV/commands \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"type":"set","capability":"brightness","value":80,"idempotencyKey":"tap-0001-abcd"}'
```

A command is `{"type":"set","capability","value"}` or `{"type":"toggle","capability"}`. `toggle` works on boolean capabilities only; the hub turns it into a `set` of the negated reported value.

What happens:

1. The hub validates it against the capability: it exists, is writable, and the value has the right type and range. If not: **422**, and the command is stored as `rejected` with its id in `error.details.commandId`.
2. It stores the command as `pending` and sets `state.desired` (clients can show "pending" from it).
3. Commands for one device run one at a time, in order.
4. The adapter has `NEXUS_COMMAND_TIMEOUT_MS` (5 s) to answer.
5. `desired` is cleared. On success the reported value is applied, and the record gets `resultVersion`.

The response:

| HTTP | `status` | Meaning |
|---|---|---|
| 200 | `succeeded` | Done. `resultVersion` is the state version after it |
| 200 | `failed` | `error.code` is `DEVICE_OFFLINE` (no dispatch), `ADAPTER_ERROR`, or `INTERNAL` ("server restarted": it was pending when the hub stopped) |
| 200 | `timed_out` | `error.code` `ADAPTER_TIMEOUT` |
| 202 | `pending` | Still running after `NEXUS_COMMAND_WAIT_MS` (8 s). The outcome arrives as `command:result` over the WebSocket, or read `GET /commands/:id` |
| 422 | (`rejected`) | Validation failed (step 1) |

History: `GET /devices/:id/commands` (paged, newest first) and `GET /commands/:id`. Both follow [Who sees activity](#who-sees-activity).

### Idempotency keys

A retry after a timeout or a dropped connection must not run a command twice; a retried `toggle` would flip twice. Send an `idempotencyKey` (8 to 64 characters of `A-Z a-z 0-9 _ -`).

- **Same device, same key, same command:** the hub returns the existing command and never runs it again.
  - Still running: the retry waits on the same completion (200, or 202 after the wait limit).
  - Finished: the stored record (200).
  - Rejected: the same 422 with the same `details.commandId`.
- **Same key, different command** (type, capability or value): `409 CONFLICT` with `details.commandId` of the original.
- Keys are per device. A key lives as long as its command row, which retention deletes 30 days after the command finished.
- The key is echoed as the top-level `idempotencyKey` of the `CommandRecord`. `request` never contains it.

**Client rule:** create one fresh key per user action (a tap, a slider release). Reuse it only for automatic retries of that same attempt. Never reuse it for a new action.

## Paging

`GET /events` and `GET /devices/:id/commands` are newest first and cursor-paged:

- `limit`: 1 to 200, default 50.
- `before`: the previous page's `nextCursor`.
- No `nextCursor` in the response means there are no more items.

```bash
curl -s "http://127.0.0.1:3000/api/v1/events?limit=50" -H "Authorization: Bearer $TOKEN"
curl -s "http://127.0.0.1:3000/api/v1/events?limit=50&before=evt_…" -H "Authorization: Bearer $TOKEN"
```

## Events

`GET /api/v1/events?limit=&before=&deviceId=&type=&networkId=` reads the event log, limited to what you may see. `deviceId` and `type` filter and can be combined. An unknown `type` gets `400`. Events outlive their device: a removed device's history stays until retention deletes it.

### Who sees activity

Each network has a switch, `activityAccess`, set by its admins with `PATCH /networks/:id`:

| `activityAccess` | Who may see the network's activity |
|---|---|
| `members` (default) | every active member, for the devices they can use |
| `chosen` | admins, and members with `canSeeActivity` (`PATCH /networks/:id/members/:userId`) |
| `admins` | admins only |

- `GET /networks` says `canSeeActivity` for you. In `GET /networks/:id/members` it is that member's switch for `chosen`.
- Without it: `GET /events` leaves the network's events out (pages stay full), `GET /devices/:id/commands` answers an empty list, and `GET /commands/:id` and `command:result` cover only commands you sent. Live device state is not activity and is not affected.
- A change applies at once: open connections get `access.changed`. Both kinds of change appear in account activity as `network.activity_access_changed`.

**Who did it.** Commands and events caused by a person carry `actor: { id, username }`. It is absent for what devices or the hub did, for older records, and once the account is deleted.

Each record has `id`, `type`, `timestamp`, `payload`, `deviceId` when a device is involved, and `actor` as above. Payload keys per type:

| `type` | `payload` keys |
|---|---|
| `device.registered` | `name`, `type`, `connection` |
| `device.updated` | `name`, `type`, `rev` |
| `device.removed` | `name`, `type` |
| `device.state_changed` | `changed` (sorted capability names), `values` (`{name: value}` for each changed name), `version` |
| `device.status_changed` | `status`, `version` |
| `command.succeeded` | `commandId`, `commandType`, `capability`, `value` (opt.; for `toggle`, the value it produced), `resultVersion` (opt.) |
| `command.failed` | `commandId`, `commandType`, `capability`, `value` (opt., `set` only), `status` (`failed`/`timed_out`/`rejected`), `error.code`, `error.message` |
| `connection.failure` | `adapter`, `error.message` (`deviceId` optional) |
| `discovery.approved` | `candidateId` (`deviceId` is the new device) |
| `server.started` | `bootId`, `version` (no `deviceId`) |

- Every failure has `payload.error.message`, so a client can show any failure the same way.
- `device.state_changed` is logged only when at least one **writable** capability's reported value changed. Desired-only changes and read-only telemetry drift are not logged; they reach clients over the WebSocket.
- `group.changed` and `server.status` are realtime only, not logged.
- New payload keys may be added. Ignore keys you don't know.

Full rules and examples: `backend/src/modules/events/README.md`.

## Server info

`GET /api/v1/server/info` (authenticated):

```json
{ "name": "nexus", "version": "0.1.0", "protocolVersion": 1, "bootId": "boot_…",
  "startedAt": "…", "lan": true, "urls": ["http://192.168.1.20:3000"], "mdns": true }
```

- `urls` lists the addresses clients can use. Local-only mode: the loopback URL only. LAN mode: one URL per private IPv4 address on a real interface, Wi-Fi and Ethernet first, never loopback. Empty when the Mac has no LAN address.
- `udp` (real devices) is told to network admins only.
- `mdns` is true when `_nexus._tcp` is being advertised.
- `bootId` changes on every hub start. It matches the WebSocket `bootId`.
- `GET /api/v1/health` (public) returns `{status, version, uptimeSeconds}`. It reads the database, and answers `503` (code `INTERNAL`) when it cannot.
- Online, `urls` is the public address only, and `lan` and `mdns` are `false`.

## WebSocket

### Connect

Open `ws://<hub>/api/v1/ws` with the same credentials as REST:

- web: the `nexus_session` cookie, plus a matching `Origin` (browsers send both);
- Android and tools: `Authorization: Bearer <token>`. There are no tokens in the query string.

The upgrade is refused before the socket opens: `401` without a valid session, `403` for an Origin mismatch, `429 RATE_LIMITED` when the account already has 10 open sockets (3 if it is in no network; a hub admin always has 10) or the hub has 300. Sockets still closing count. Upgrades that arrive together and go over are closed with 1013. In both cases try again later. A plain `GET /api/v1/ws` without an upgrade gets `426` (or `401` without a session).

### Envelope

Every server message:

```json
{ "type": "device:updated", "id": "c1.4", "ts": "…", "seq": 4, "bootId": "boot_…", "data": { … } }
```

- `seq` starts at 1 on each connection and goes up by exactly 1 per message sent to it. **A gap means you missed something: resync.**
- `bootId` is the hub's start id. **A different `bootId` than the one you cached means the hub restarted: clear your cache and resync.**
- Client messages are `{ "type", "id"?, "data" }`. They are strict: unknown keys close the socket with 4002.

### Session flow

1. Open the socket. The first message is always `server:hello`:

   ```json
   { "type": "server:hello", "seq": 1, "bootId": "boot_…",
     "data": { "protocolVersion": 1, "serverTime": "…", "heartbeatMs": 15000 } }
   ```

2. If `bootId` differs from the cached one, clear the cache.
3. Subscribe:

   ```json
   { "type": "client:subscribe", "data": { "scope": "all" } }
   ```

   or only some devices: `{ "scope": { "deviceIds": ["dev_…"] } }` (1 to 256 ids). Each subscribe replaces the previous scope. Before the first subscribe you get only `server:hello`, `server:status` and `pong`.
4. **Then** take the snapshot: `GET /api/v1/devices?include=state`. Subscribing first means no change can fall between the snapshot and the stream.
5. Merge the snapshot and every message with the rule below.

On disconnect, back off from 0.5 s, doubling up to 30 s, with ±20% jitter. Retry at once when the network comes back. Repeat steps 1–5 on every reconnect.

### Client merge rule

The hub has one version counter per device, shared by state and status. Track it **separately per field group**, and keep only newer values (ADR-0004, addendum CCR-WEB-001-1):

| Field group | Guard | Applies when |
|---|---|---|
| `reported`, `desired` | `stateVersion` | `device:updated` or a snapshot `state` with `state.version > stateVersion` |
| `status` | `statusVersion` | `device:status` with `version > statusVersion`, or a snapshot device's `status`, using that snapshot's `state.version` |
| metadata (name, type, groups, …) | `rev` | `device:created`, `device:changed` or a snapshot device with a greater `rev` |

Each group only moves forward, so duplicate or late messages never overwrite newer data. The hub also never sends an older version after a newer one, and sends nothing for a device after `device:deleted`.

### Messages

| `type` | `data` | Sent to |
|---|---|---|
| `server:hello` | `protocolVersion`, `serverTime`, `heartbeatMs` | every connection, first |
| `device:created` | `device` (as in the REST 201, `rev` 1) | subscribers of that device |
| `device:changed` | `device` | subscribers of that device |
| `device:deleted` | `deviceId` | subscribers of that device |
| `device:updated` | `state` (DeviceState), `changed` (names of reported values that changed) | subscribers of that device |
| `device:status` | `deviceId`, `status`, `version` | subscribers of that device |
| `group:changed` | `groupId`, `group` (absent when deleted), `deleted` | every subscriber, whatever its scope |
| `command:result` | `command` (CommandRecord) | subscribers of that device who sent it or may [see activity](#who-sees-activity) |
| `server:status` | `status` (`ok`, `degraded`, `shutting_down`), `urls` | every connection, subscribed or not |
| `pong` | `nonce` (echoed, if sent) | the sender of `client:ping` |

`server:status` is sent when the hub's LAN URLs change (`degraded` with empty `urls` means LAN mode without a LAN address) and before shutdown (`shutting_down`, then close 1001). Read the current URLs from `GET /server/info`.

### Heartbeat

- The hub pings every connection at the WebSocket protocol level every `heartbeatMs` (15 s). Any frame from the client counts as traffic. After 2 intervals with no traffic, the hub drops the connection.
- Browsers can't see protocol pings, so clients send `client:ping` every `heartbeatMs`, and treat a missing `pong` as a dead connection:

  ```json
  { "type": "client:ping", "data": { "nonce": "n1" } }
  ```

- A logout closes that session's sockets with 4001 at once. On every heartbeat the hub also re-checks the session (read-only, so it doesn't extend it) and closes the socket with 4001 if the session ended in another way (a CLI password reset, expiry).

### Close codes

| Code | Meaning | What the client does |
|---|---|---|
| 1001 | The hub is shutting down. A `server:status` `shutting_down` comes first | Reconnect with backoff |
| 1009 | An incoming frame was over 64 KiB (`NEXUS_WS_MAX_PAYLOAD_BYTES`) | Fix the client |
| 4001 | The session was signed out, revoked or expired | Sign in again; don't loop |
| 4002 | Protocol error: invalid JSON, not an object, invalid data or unknown keys for a known type, or a binary frame. A well-formed message of an **unknown** type is ignored | Fix the client |
| 4008 | Slow consumer: the hub's send buffer for this socket went over 256 KiB | Reconnect and resync |
| 1013 | Too many live connections | Reconnect with backoff |

A connection the hub closes is torn down after 2 seconds if the closing handshake has not finished.

## Simulator and discovery

- `GET /simulator/profiles`: built-in profiles (`light`, `plug`, `thermostat`, `sensor`, `speaker`) with their capabilities, default state and config.
- `POST /simulator/devices/:id/connectivity` `{"online": true|false}`.
- `POST /discovery/scan` with `{}` runs the simulated discovery provider and returns candidates. `GET /discovery/candidates` lists them. `POST /discovery/candidates/:id/approve` (optional `name`, `groupIds`) registers one as a device (`201`). `…/reject` drops it (`204`). Candidates live in memory and are lost on restart.
