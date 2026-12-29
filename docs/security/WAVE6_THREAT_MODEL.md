# Wave 6 threat model and security review (QA-002)

Scope: ADR-0013 (NXU/1, NXR/1, UDP devices), ADR-0014 (accounts, mail, Google sign-in) and ADR-0015 (user groups). Reviewed by reading the code on `integration/wave-6` and by running the tests named below. This is a review by the project's own tooling, not an external penetration test.

## Result

- **One product gap** was found and is **fixed**: GAP-1, below (low to medium).
- No way was found to forge or decrypt device traffic without the device key, to reach a hidden device as a member, or to get a session for an account without its password, a mailed link or its linked Google identity.
- The largest risks are design limits: **plain HTTP on the LAN** (ADR-0006) and **no forward secrecy** in NXU/1. The persistence paths around Google linking (R-1, R-2) are **fixed** (ADR-0014 addendum 1, contract 2.1.0).

### GAP-1: changing your password leaves reset links usable

`changePassword` (`backend/src/modules/auth/accounts.ts`) ends the other sessions but does not call `repos.accountTokens.deleteForUser`, unlike `resetUserPassword` and `disableUser`. A password-reset link sent (or intercepted) earlier still sets a new password for up to 48 h, after the owner believes they secured the account.

- Test: `harness/tests/security/threat-model-gaps.test.ts`, "GAP-1".
- **Fixed** (coordinator, Wave 6 merge): `changePassword` now deletes the account's tokens; the test is a normal `it` and passes.

## Assets and attackers

| Asset | Where |
|---|---|
| Device keys (PSK), hub master key | `udp_device_keys` (AES-256-GCM), `<dataDir>/secret.key` or `NEXUS_SECRET_KEY` |
| Relay secret, SMTP password, Google client secret | hub environment |
| Passwords, session tokens, link tokens | database (argon2id; SHA-256 of tokens) |
| Device control and state | hub API, realtime, UDP |

Attackers considered: someone on the internet who can reach the UDP port or the relay; someone on the same LAN or hotspot; the relay operator or whoever takes over the relay; a signed-in member; someone who reads a user's mail; a stolen device.

## 1. NXU/1 and NXR/1

Test file short names: `hs` = `packages/udp-protocol/tests/handshake.test.ts`, `cr` = `packages/udp-protocol/tests/crypto.test.ts`, `udp` = `backend/tests/integration/udp/udp.test.ts`, `fz` = `backend/tests/integration/udp/fuzz.test.ts`, `rf` = `relay/tests/forwarding.test.ts`, `e2e` = `harness/e2e/cross/udp-devices.spec.ts`.

| # | Threat | Mitigation in code | Test | Residual risk |
|---|---|---|---|---|
| U1 | **Spoofing a device** (forged state, fake acks) | Every DATA and CLOSE is ChaCha20-Poly1305 under keys derived from the PSK (`udp-protocol/src/keys.ts`, `session.ts`); the hub reports state only after `openPacket` succeeds (`hub.ts` `sealedPacket`) | cr "fails when any single byte is flipped"; hs "fails against a hub that holds a different key" | A stolen key impersonates that one device (U8) |
| U2 | **Spoofing the hub** to a device | WELCOME is sealed with the session key bound to `clientRandom`; the device rejects anything else (`device.ts`) | hs "rejects a tampered or foreign WELCOME" | A forged COOKIE (it is unauthenticated) from someone who sees the device's traffic can delay a handshake |
| U3 | **Replay** of commands or reports | 64-packet window per direction, committed only after authentication (`replay.ts`); new `serverRandom` per handshake, so old packets fail on a new session; devices remember the last 32 command ids | cr "drops replays, reflections and foreign packets", "matches a model over any order of counters" | None found |
| U4 | **Replayed or spoofed HELLO2** knocking a device off | A new session stays pending until a DATA packet authenticates; the active one is kept (`hub.ts`) | hs "keeps the active session until the new one proves the key" | Someone who knows a `deviceId` (sent in clear) and uses 4+ source ports can keep evicting the **pending** session and delay a reconnect; they cannot end a live one |
| U5 | **Reflection / amplification** | No state and no larger reply before a valid cookie: HELLO is padded to 96 bytes, COOKIE is 17 (`codec.ts`, `cookie.ts`); unknown and revoked ids get nothing | hs "is stateless and silent", "random and mutated packets ... never amplified"; fz "random and mutated datagrams: no crash, no amplification" | WELCOME (64 bytes) can exceed HELLO2, only after the address proved itself. The cookie reply tells an attacker that a `deviceId` exists (ids are unguessable) |
| U6 | **Flooding the hub** | Token buckets per source for handshakes and data, plus a global handshake bucket, bounded to 10 000 keys (`backend/src/adapters/udp/rate-limit.ts`, `adapter.ts`); 1200-byte cap; handler never throws | `backend/tests/unit/udp/timing.test.ts` "keeps a bounded number of sources"; fz | Spoofed sources can use up the global 500 handshakes/s and starve real devices; spoofing a device's address fills its bucket. Inherent to a public UDP port |
| U7 | **Flooding the relay**, or using it to attack others | Never answers a sender; forwards only to a registered hub, or to a peer that wrote within 90 s; per-source and per-hub limits; bounded tables (`relay/src/relay.ts`, `limits.ts`) | rf "never answers the sender", "does not let a hub send to an address that never wrote to it", "limits a source by address", "keeps its tables bounded" | `hubId` travels in clear: a few sources can consume one hub's inbound budget (1000 pps). A firewall or provider-level protection is the only answer |
| U8 | **Key compromise** (stolen or dumped device) | Per-device key; rotate and revoke drop all sessions at once (`modules/udp/index.ts`, `adapter.ts` `forget`); stored encrypted with the device id as AAD, master key file 0600 (`modules/udp/keys.ts`) | udp "rotate: the session is dropped and the old key refused", "revoke: offline for good"; `backend/tests/unit/udp/keys.test.ts` "a wrong master key, tampering or a moved row give no key"; `harness/tests/security/udp.test.ts` | **No forward secrecy:** whoever records traffic and later gets the PSK can read all of it. Keys on an ESP32 are extractable without flash encryption. The holder can change that device's reported capabilities and state, and flood the event log. Losing `secret.key` means re-keying every device; leaking it with the database leaks every key |
| U9 | **Relay compromise** | The relay holds no device keys; it sees `hubId`, `deviceId` in HELLO, sizes, timing, addresses | rf "passes an NXU handshake and encrypted DATA both ways, untouched"; e2e relay test | Can drop, delay, redirect or observe metadata. Can invent `peer` values, so per-peer limits don't bind it; the global limits still do |
| U10 | **Hijacking the hub's registration** at the relay | HMAC over `hubId` and timestamp, 60 s freshness, strictly increasing (`udp-protocol/src/relay.ts` `verifyRegistration`); a registered hub cannot pose as another hub's device | rf "does not let a replayed registration move a hub", "keeps two hubs apart" | After a relay restart the last timestamp is forgotten: a registration captured in the previous 60 s can be replayed, black-holing the hub until its next keepalive (20 s). A leaked relay secret allows the same, without decryption |
| U11 | **NAT and hotspot realities** | Device and hub connect outward to the relay; heartbeats every 20 s keep mappings; the hub follows an address change only on a newer authenticated packet | hs "follows an address change only on a newer packet"; e2e relay restart and hub restart | Phone hotspots and carrier NAT block inbound ports: use the relay. An on-path attacker who delivers a captured new packet first gets the hub's replies until the next one. A relay restart leaves relayed devices unreachable for up to 20 s |
| U12 | **Exposure by default** | UDP is off unless `NEXUS_UDP` or `NEXUS_UDP_PORT` is set; binds the same host as HTTP (`server/config.ts`) | `backend/tests/unit/udp/config.test.ts` "is off unless asked for" | Direct mode needs `NEXUS_LAN=1`, which also puts HTTP on the LAN |

## 2. Accounts (ADR-0014)

`inv` = `backend/tests/integration/auth/invitations.test.ts`, `acc` = `backend/tests/integration/auth/accounts.test.ts`, `flow` = `harness/e2e/cross/accounts-flow.spec.ts`.

| # | Threat | Mitigation in code | Test | Residual risk |
|---|---|---|---|---|
| A1 | **Token theft from the database or logs** | 32 random bytes; only SHA-256 stored; single use inside a transaction; 48 h (`auth/lifecycle.ts`); join/reset paths redacted and query strings never logged (`server/http.ts`) | inv "links expire after 48 h", "two people with one link"; `harness/tests/security/accounts-secrets.test.ts`; flow (log check) | The `file` transport writes live links to `outbox/` (0600): development only |
| A2 | **Interception of an emailed link** (mail account, or the plain-HTTP page on the LAN) | Short life, single use, resend and new email void older links, disable deletes them | inv "resend replaces the old one; revoke removes"; flow | Whoever reads the mail first owns the invitation. The link and the chosen password cross the LAN in clear (R-3). See GAP-1 |
| A3 | **Manual delivery** (`transport=none`) | Link returned once, to the admin only | inv "without mail the admin gets the link once" | The admin can use it. A reset link an admin kept stays valid for 48 h even if that admin is demoted |
| A4 | **Links built from attacker input** | Base is `NEXUS_PUBLIC_URL` or the hub's own interface URLs, never the `Host` header; mail HTML is escaped | `backend/tests/unit/mail` | None found |
| A5 | **Android deep link** naming a hostile hub | The app asks before using a hub other than the configured one (`AccountLinkViewModel` `CONFIRM_HUB`) | `android/app/src/test/java/com/nexus/android/AccountLinkScreensTest.java` "anotherHubIsContactedOnlyAfterConfirming" | Another app can register the `nexus://` scheme and capture a `nexus://join` token |
| A6 | **Forged Google ID token** | `jose`: signature against JWKS, RS256 only, `iss`, `aud`, `exp`, `iat`, `email_verified` (`auth/oidc.ts`) | inv "a bad signature, audience, issuer or time is refused" | The Android token route has no nonce, so a leaked ID token for this client id can be replayed until it expires (about an hour) |
| A7 | **Google as a sign-up path** | Sign-in only for a linked `sub`; join needs the invited email (`auth/join.ts` `linkedUser`, `activate`) | inv "no sign-up through Google", "join with Google needs the invited email", "R-1: linking needs the current password", "R-2: changing the email unlinks Google" | None found (R-1, R-2 fixed) |
| A8 | **CSRF / code injection in the web OAuth flow** | PKCE S256, `state`, `nonce`, HMAC-signed httpOnly cookie, 10 min; linking is bound to the starting session | inv "PKCE and state", "a wrong state, a forged cookie", "link through the redirect flow needs the session"; `backend/tests/unit/auth/oidc.test.ts` "sealed state" | None found |
| A9 | **Test issuer in production** | Honoured only with `NEXUS_ENV=test`, otherwise ignored with a warning | `backend/tests/unit/auth/oidc.test.ts` "a token from it is refused by a hub outside test mode" | Whoever controls the hub's environment controls sign-in anyway |
| A10 | **Password guessing** | argon2id; 10/min per address on login, setup, join, reset and Google routes | `backend/tests/integration/security/login.test.ts`; inv "the public routes are rate limited per IP" | No per-account lockout. `changePassword` is not limited, so a stolen session can guess the current password quickly. Behind a same-host reverse proxy every client is one address (and loopback skips the setup code); proxies are unsupported (ADR-0006) |
| A11 | **Account enumeration** | One message and one argon2 verify for unknown, wrong, invited and disabled; one 410 for any bad link | `login.test.ts` "same status, code, message", "about the same time" | "This account is disabled" is shown only to a holder of a valid Google token for it. Admins see everything |
| A12 | **Disabled or reset accounts keeping access** | All sessions revoked and sockets closed with 4001; only `active` resolves (`auth/index.ts` `resolve`) | inv "disabling ends every session and closes realtime with 4001"; flow (web and Android sockets) | The socket heartbeat re-check looks at the session, not `user.status` (`websocket/index.ts` `sessionStillValid`); fine while every disable path revokes, which is true today |
| A13 | **Secrets leaking** (SMTP, client secret) | Never returned; errors logged by code only (`modules/mail/index.ts`) | `harness/tests/security/accounts-secrets.test.ts` | None found |

### Design risks to decide on (no test: the code does what ADR-0014 says)

- **R-1 (medium), fixed 2026-12-27:** the first admin has no email, and an account without one could link **any** verified Google address with no password re-entry, so a stolen admin session could keep access after a password change. Now linking needs the current password (web and Android ask for it; the web checks it before the redirect), and the Account screens show the linked address. Test: `backend/tests/integration/auth/invitations.test.ts` "R-1". Not done: unlinking Google on a password reset. With re-authentication in place an attacker can no longer add the link, so a reset leaves an existing link the owner made; they can unlink it on the Account screen.
- **R-2 (low), fixed 2026-12-27:** changing an account's email kept the Google identity of the **old** address, which could still sign in. Now an email change removes it. Test: same file, "R-2". An account that joined with Google only then needs a reset link to the new address.
- **R-3 (accepted, ADR-0006):** HTTP and WebSocket are plain text on the LAN, including passwords, cookies and bearer tokens. This matters more now that accounts have emailed passwords and admins can provision devices. TLS remains the first post-MVP item.

## 3. Access control (ADR-0015)

`mx` = `backend/tests/integration/security/access-matrix.test.ts`, `wsa` = `backend/tests/integration/ws/access.test.ts`, `sys` = `harness/e2e/web/access-matrix.spec.ts`.

| # | Threat | Mitigation in code | Test | Residual risk |
|---|---|---|---|---|
| C1 | **Client-side-only enforcement** | One service (`modules/access/index.ts`) used by every device, state, command, group and event route; `admin` routes gated in `route()` before validation (`server/http.ts`) | mx "classifies every authenticated route", "management routes answer 403"; `harness/tests/security/member-sweep.test.ts` | A new non-admin route must call the service itself; the matrix test's classification is the guard |
| C2 | **Probing for hidden devices** | 404 identical to an unknown id for devices, commands and group actions; 403 only for management routes, which reveal nothing about ids | mx "answer 404 for hidden ones, exactly like unknown ids", "also not by idempotency key"; sys | Timing differences were not measured |
| C3 | **Realtime leaking hidden devices** | Each connection has its own view; storage is read at publish time; `access.changed` on grants, membership, role and moves (`websocket/index.ts` `permits`, `refresh`) | wsa (all); sys (every frame of both members is checked) | None found |
| C4 | **Lists and history** | Lists and events filtered; group ids hidden in move events (`modules/events/index.ts`) | mx "lists hold exactly what each member was granted", "hides ids of groups that were not granted" | A newly granted member sees a device's **earlier** history too (by design) |
| C5 | **Revoked access lingering in clients** | Clients drop what `access.changed` removes and resnapshot | sys (web); `AccessIT.java` (Android) | Data already shown or cached on a member's device cannot be recalled |
| C6 | **Member reaching UDP or account data** | Provisioning, keys, users, account events and `server/info.udp` are admin-only | udp "members get 403 and no udp details" | None found |
| C7 | **Upgrade widening access** | Migration creates "Everyone" with every member and group; new device groups are not granted automatically | `backend/tests/database/user-groups-migration.test.ts` | Admins must narrow "Everyone" themselves |

## Recommended order

1. ~~Fix GAP-1.~~ Done.
2. ~~Decide R-1 and R-2.~~ Both fixed (owner decision 2026-12-27).
3. TLS for the LAN (R-3).
4. Later: forward secrecy (an ephemeral X25519 exchange in a future `nxu/2`), a per-account login back-off, and a rate limit on `changePassword`.
