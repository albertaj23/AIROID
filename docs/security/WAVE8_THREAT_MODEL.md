# Wave 8 threat model and security review (QA-004)

Scope: ADR-0018 (the hub on the internet) and ADR-0019 (verified email, recovery, sign-up with Google), on `integration/wave-8` at `fd24cb2`. Reviewed by reading the code and by attacking hubs started on this Mac with temporary data. This is a review by the project's own tooling, not an external penetration test. Nothing was run on Railway, Google or Brevo, and no Docker image was built.

## Result

- The seven findings of this review, and F-15 (filling the hub, T15), are fixed on `feature/SEC-W8` (card SEC-W8). Each has a test, listed under [Findings](#findings). The fixes were not reviewed by anyone outside the project.
- The `X-Real-IP` check below passed on the real service on 2026-12-30 (result in ADR-0018): a visitor cannot pretend to be another address. Its second half, a try from another network within the same minute, is still to do.
- What is left: someone with many addresses can still use up the day's verification mail, the public reset mail or the 50 places. See T15 and T16.
- In what was tried, a stranger could not claim a new hub, forge a session, get another site to act with the owner's cookie, or make the hub log a password or link token.
- Cross-network access was not attacked again: the Wave 7 tests still cover it, and the Wave 8 routes name no network.

## Who is trusted now

| Who | What they are trusted with |
|---|---|
| Anyone on the internet | The sign-in, sign-up, forgot, link and Google routes, and `/health`. Sign-up is open by default (`NEXUS_SIGNUP`) |
| A new, unproven account | Its own account. It is in no network and cannot create or join one until it has a verified email or Google |
| Whoever reads a mailbox | The account that verified that address: a reset link goes there |
| Google | Saying who owns an address |
| The mail service (Brevo) | Every address and every link |
| The host (Railway) | Everything: it ends TLS, so it sees passwords, cookies and links; it holds the database and the secrets |
| The hub owner | Accounts, passwords and the stored data (as in Wave 7) |
| GitHub and whoever can push to `main` | The code that runs |

## Assets and attackers

| Asset | Where |
|---|---|
| Devices, their state and history | database, API, WebSocket |
| Accounts: passwords, sessions, verified addresses, Google links | database (argon2id; SHA-256 of tokens) |
| Secrets: secret key, setup code, Google secret, mail key | host's variables, process memory, `secret.key` |
| The hub's availability: memory, 50 account places, 100 mails a day | one process |

Attackers considered: a stranger; someone who signs up and never proves an address; a proven member of another network; a removed member; someone who learned a password; someone who registers another person's address first.

Test file short names, under `backend/tests/` unless they start with `harness/`: `qa` = `integration/security/hosted-attacks.test.ts`, `hqa` = `harness/tests/security/hosted-attacks.test.ts`, `hosted` = `integration/security/hosted.test.ts`, `hhosted` = `harness/tests/security/hosted.test.ts`, `rec` = `integration/auth/recovery.test.ts`, `gs` = `integration/auth/google-signup.test.ts`, `rules` = `unit/auth/password-rules.test.ts`, `signup` = `integration/security/signup.test.ts`, `secrets` = `harness/tests/security/accounts-secrets.test.ts`, `login` = `integration/security/login.test.ts`, `limits` = `integration/security/limits.test.ts`.

`wsl` = `integration/ws/connection-limits.test.ts`.

## Threats

Code paths are under `backend/src/`.

| # | Risk and protection | File | Test (file, name) | What is left |
|---|---|---|---|---|
| T1 | **Claiming a new hub.** Online, setup always needs `NEXUS_SETUP_CODE`; no account can be made before the owner | `modules/auth/accounts.ts`, `signup.ts` | hosted "loopback never skips the code", "without NEXUS_SETUP_CODE nobody can set the hub up"; hhosted "refuses strangers and takes the owner with the code"; qa "neither sign-up nor Google can make the first account" | The code stays valid if the database is ever emptied or the volume is not mounted. Remove it after setup |
| T2 | **Guessing the setup code.** 10 a minute per address; 20 over all addresses in 15 min, then a wait up to 60 s | `modules/auth/accounts.ts` | hosted "guesses are limited per address and over all addresses" | 40 bits at about one try a minute is out of reach. Someone hammering setup can make the owner wait |
| T3 | **`NEXUS_BOOTSTRAP_*` online** makes the first owner from variables, with no code. The password rule applies | `modules/auth/index.ts` (`bootstrap`) | hqa "NEXUS_BOOTSTRAP_PASSWORD is held to the password rule, and not echoed" | The password then sits in the host's variables. Do not use it online. The name is not held to the username rule (read, not tried) |
| T4 | **Pending address blocks its owner.** Only a verified address is unique or gets a reset | `modules/auth/recovery.ts`, `signup.ts` | gs "someone else’s unverified address does not block its real owner"; rec "409 when someone else verified the address first"; qa "a Google account that verified an address beats a pending claim on it" | None found |
| T5 | **Registering someone else's address first.** Verification needs a button press, so a mail scanner does nothing. Confirming unlinks a Google account of another address | `modules/auth/recovery.ts`, `web/src/pages/VerifyEmailPage.tsx` | qa "F-3: whoever pre-registered an address is out after its reset", "unlinks a Google account of another address, and says so" | An owner who presses the button still confirms an account someone else made, and that person keeps its password and sessions until the owner resets |
| T6 | **Changing the address with a stolen session.** Needs the current password; the old address is told after the change | `modules/auth/recovery.ts` | rec "setting an address needs the current password; newer links replace older", "an account without a password cannot set or change its email", "the old address is told when a verified one replaces it" | The old address hears nothing while the change is only waiting |
| T7 | **Old links after recovery.** Every change of password (own, reset link, admin, command line) ends all the account's links and the waiting address, in one transaction. A reset and the admin or command line also end sessions | `modules/auth/passwords.ts` (`setPassword`) | qa "the reset signs the attacker out", "F-1: a password reset also ends a waiting email change", "the person’s own change", "the admin’s reset", "the command line’s reset" | An invitation is an admin's link and is not affected (an invited account has no password to change) |
| T8 | **Using a link twice or in parallel.** Token stored as a hash, marked used in a transaction | `modules/auth/lifecycle.ts` | qa "one verify link and one reset link each work exactly once"; gs "a tampered, expired or used ticket is 410", "two sign-ups racing for one Google id make one account" | None found |
| T9 | **Google takes over an account.** Never linked by email; `email_verified` must be true; a linked Google id cannot be linked again | `modules/auth/oidc.ts`, `join.ts`, `signup.ts` | gs "D5: an email that has an account is never linked or offered", "the ticket and the state cookie cannot stand in for each other"; `integration/auth/invitations.test.ts` "a bad signature, audience, issuer or time is refused" | Real Google not tried |
| T10 | **Delete and re-create.** Sessions, links and tokens go with the account; a used sign-up ticket stays used | `modules/auth/accounts.ts`, `signup.ts` | rec "needs the current password; sessions, memberships and codes go"; gs "a tampered, expired or used ticket is 410" | Limits counted per account start again for the new one, within sign-up's 10 an hour. Read, not tried |
| T11 | **Finding out who has an account.** Sign-up, forgot, set email and sign-in answer alike | `modules/auth/recovery.ts`, `lifecycle.ts`, `index.ts` | rec "a taken address gets the same answer, and its owner is told", "the same answer for anything; a link only for a verified, active account", "known and unknown names alike, whatever the address or capitals"; login "unknown user and wrong password take about the same time (argon2 always runs)" | A username is "taken" at sign-up (accepted). Google sign-up tells the holder of that Google address. On the built hub, medians for a real and an unknown name: sign-in 8.5 and 8.3 ms, forgot 0.13 and 0.13 ms. Sign-up and set-email timing were not measured |
| T12 | **Forged client address.** Only `X-Real-IP` is read; missing, repeated or malformed means one shared limit; IPv6 by /64 | `server/http.ts` (`clientIp`) | hosted "without X-Real-IP everyone shares one limit", "sign-ups are counted by X-Real-IP, IPv6 by /64"; hqa "a repeated or malformed X-Real-IP is one shared address, not a new one" | **Worth nothing if Railway passes a visitor's header through. Not tried: see below** |
| T13 | **Sign-in delay used against its victim.** A wait, never a lockout | `core/limiter.ts` | rules "10 free failures, then a delay that doubles up to 60 s, never a lockout"; rec "a password reset clears it" | Accepted: about one request a minute keeps a named person from signing in by password. Open sessions, Google and reset still work |
| T14 | **Limiter memory.** Every map is bounded (10,000 keys or nonces; the rate-limit plugin 5,000) | `core/limiter.ts`, `modules/auth/nonces.ts` | rules "bounded memory: a flood of names does not forget a name being guessed" | Read for the others. All are cleared by a restart. Many addresses can push out other people's nonces |
| T15 | **Filling the 50 places.** 10 sign-ups an hour and 15 a day (with an address) per client address. Unused accounts go after 7 days, Google sign-ups too; online, a password sign-up with no confirmed address goes after 48 hours | `modules/auth/accounts.ts`, `lifecycle.ts`, `recovery.ts` | signup "refused at the account limit, also when many arrive at once", "removes only unused sign-ups older than 7 days, and ends their sessions"; qa "an unconfirmed password sign-up goes after 48 h", "F-4: a Google sign-up that was never used is removed", "a Google sign-up that was used in any way is never removed" | One address holds at most about 30 places (15 a day for 48 h). Four addresses fill the hub. Confirmed or Google accounts stay 7 days, and linking Google to an existing account keeps it. Set `NEXUS_SIGNUP=off` once your people are in |
| T16 | **Using up the day's mail, or filling one inbox.** Verification mail 60% of the cap, public reset mail 30%, the rest for invitations and notices. 3 mails an hour per inbox (`+tag`, Gmail dots ignored); resets 3 an hour and 5 a day per account; 15 a day per client address for requests that name an address; forgot 20 a day | `modules/auth/lifecycle.ts`, `recovery.ts` | rec "3 verify or already-registered mails per address an hour, silently"; qa "F-5: a visitor cannot use up the mail another person needs", "15 a day per address over sign-up, set and resend, before any look-up", "+tags, and Google’s dots and domains, are one inbox", "a used-up share stops only its own kind" | With 4 addresses or more the verification share (60) can still be used up for a day. About 6 verified accounts use up the public reset share (30). One inbox can still get 72 verification mails a day, if the share allows. Limits are forgotten at a restart |
| T17 | **Exhausting the hub.** At most 4 password hashes, 64 waiting; bodies 256 KiB; frames 64 KiB; live connections 10 per account (3 in no network), 300 in all; 256 KiB unsent per socket, then closed and torn down 2 s later; a request must arrive within 30 s | `modules/auth/crypto.ts`, `server/http.ts`, `websocket/index.ts` | rules "at most 4 at once, a bounded queue, then 429"; limits "a body of 256 KiB + 1 byte → 400 VALIDATION_FAILED envelope on every body route, nothing changes"; hqa "F-2: one unproven account cannot hold 100 live connections", "F-2: sockets that never read leave the hub’s memory bounded"; wsl; qa "F-6: a request that never finishes is given up on" | 100 accounts in no network can hold all 300 sockets (the hub takes 50 by default, so 150). Node looks for late requests every 30 s, so one may live 60 s. Many addresses can keep the hash queue full so others get 429 |
| T18 | **Cross-site requests and WebSocket hijacking.** Cookie writes and upgrades need the public Origin; `SameSite=Strict`, `__Host-`, `Secure` | `modules/auth/index.ts`, `origin.ts`, `websocket/index.ts` | hosted "the session cookie is __Host-, Secure, and the plain name is nothing", "cross-origin writes are refused, forwarded headers change nothing", "a WebSocket upgrade needs the public host and origin" | The two Google cookies are `Secure` without a prefix; see "only on the real service" |
| T19 | **Login CSRF.** Only JSON bodies are read, so another site's form cannot sign a browser in; Google's state is in a signed cookie | `server/http.ts`, `modules/auth/join.ts` | signup "a cross-site form cannot sign anyone up, as for login"; `integration/auth/invitations.test.ts` "a wrong state, a forged cookie, no cookie or a refusal never signs in" | None found |
| T20 | **Open redirect or injection.** `google_error` values and redirect targets are fixed; the sign-in return path comes from the app's own history, not the address; usernames are `A-Z a-z 0-9 . _ -` | `modules/auth/join.ts`, `web/src/pages/LoginPage.tsx`, `modules/mail/templates.ts` | read only | A username that looks like a domain (`evil.example`) may be turned into a link by a mail program, in a mail the hub sends |
| T21 | **Personal answers cached.** Every API answer is `no-store` | `server/http.ts` | qa "carry no-store, also when they refuse" | None found |
| T22 | **Secrets in logs or answers.** Paths of link pages are redacted, queries dropped; `/health` says status, version, uptime; `/server/info` names only the public address | `server/http.ts` | hqa "logs no password, session token or link token through recovery"; hhosted "puts no secret in stdout or the log, even when mail fails"; secrets "verify and reset tokens, addresses and passwords stay out of logs, events and errors" | The host's own request log keeps the paths, so link tokens may appear there |
| T23 | **Files on the volume.** The hub and its command line set umask 077; an existing database readable by others is set to 0600 on opening. Key and copies are 0600 | `index.ts`, `cli/index.ts`, `database/connection.ts`, `core/secretKey.ts` | hqa "the copies, the key and the mail folder are private", "F-7: the database and its log are private to the hub’s user"; qa "an existing database that others can read is tightened on opening" | Not on Windows. Deleted accounts stay in daily copies for 3 days and in `before-` copies for good |
| T24 | **Upgrading a Wave 7 database** | `migrations/0009_online.sql` | qa "people still sign in, and stored addresses count as verified" | A stored address counts as verified although an admin typed it (decided) |

## Findings

All fixed by SEC-W8. What was found is in the history of this file at `07d66d0`.

The coordinator repeated F-2 on this Mac with a separate script. Before the fix, 200 unread sockets of one account made the hub refuse new connections, although its memory did not grow there: the 671 MB below was seen only by the review. After it, the same account got 3 sockets and the owner was still answered. 240 unread sockets of 40 accounts were all cut off within seconds, with the owner answered in 3 to 6 ms.

| # | Severity | Finding | Fixed by | Test |
|---|---|---|---|---|
| F-2 | **High** | 200 unread sockets of one unproven account took the built hub from 217 to 671 MB | Upgrade refused (429) past 10 per account, 3 in no network, 300 in all, asked again at registration; 256 KiB buffer; a dropped socket is terminated after 2 s | hqa "F-2: one unproven account cannot hold 100 live connections", "F-2: sockets that never read leave the hub’s memory bounded"; wsl |
| F-1 | **Medium** | A password reset left a waiting email change and its link alive | `setPassword` ends tokens and the waiting address for all four ways of changing a password | qa "F-1: a password reset also ends a waiting email change" and three more (T7) |
| F-5 | **Medium** | One address could use all 100 mails of a day in 3 hours | Shares of the cap, inbox keys, daily limits per account and per client address | qa "F-5: a visitor cannot use up the mail another person needs" and four more (T16) |
| F-3 | **Medium** | A Google account linked before the address was confirmed outlived the reset | Confirming unlinks it | qa "F-3: whoever pre-registered an address is out after its reset", "unlinks a Google account of another address, and says so", "refuses instead when the account has no password" |
| F-6 | **Low** | A body that never arrives held its socket | `requestTimeout` 30 s | qa "F-6: a request that never finishes is given up on" |
| F-4 | **Low** | A Google sign-up was never cleaned up | Only linking to an existing account ends the expiry | qa "F-4: a Google sign-up that was never used is removed", "a Google sign-up that was used in any way is never removed" |
| F-7 | **Low** | `nexus.db`, `-wal` and `-shm` were 0644 | umask 077; tightened on opening | hqa "F-7: the database and its log are private to the hub’s user" |
| F-15 | (T15) | One address filled the hub and kept it for 7 days | 48 hours for an unconfirmed password sign-up online; 15 a day per address | qa "an unconfirmed password sign-up goes after 48 h", "confirming the address gives 7 days from then, once" |

## The image and CI (read, not run)

- CI's token is `contents: read`; no secrets, no deploy step; checkout keeps no credentials; actions are `actions/*` pinned to commit SHAs (the SHAs were not checked against GitHub).
- On a pull request the whole of that pull request's code runs, with nothing to steal. A push to `main` deploys, so protect the branch and use two-factor sign-in on GitHub and Railway.
- Not pinned by checksum: the `node:22-slim` base image (a tag) and `npm install -g pnpm@12.30.1`. gitleaks is checked by SHA-256.
- The image runs as `node`. **`RAILWAY_RUN_UID=0` makes the hub run as root in its container.** A flaw that runs code in the hub then owns the whole container and volume. The hub listens on a high port and needs no root for itself. An entry step that gives `/data` to `node` and then drops to it would remove the need.
- `pnpm audit --prod` on 2026-12-29: no known vulnerabilities. Third-party code was not reviewed.

## Load (plan §9)

`harness/src/load/hosted.ts`, the built hosted hub on an Apple-silicon Mac, Node 26, 60 s: 20 people, 100 simulated devices (all visible to members), 40 live connections, none dropped; 2304 requests, 0 errors, p95 62 ms, p99 73 ms; 69,120 live messages; then 60 sign-ins at once, all answered, the slowest in 190 ms. **Peak memory 352 MB of 512.** The image runs Node 22 on Linux, where memory will differ. Watch it on the real service. Live message loss was not checked here. Run again after SEC-W8: the same 40 connections, none dropped, 0 errors, peak 352 MB.

## Accepted risks, in plain words

- Whoever runs the host, or reads its database and secrets, can read and change everything.
- Someone can keep you waiting at sign-in by guessing your name. You can still reset by mail or use Google.
- All limits and the day's mail count are forgotten when the hub restarts.
- Sign-up says whether a username is taken.
- Anyone may sign up unless you turn sign-up off. Such an account sees nothing.
- The daily copy is on the same volume as the database and lacks `secret.key`.
- The first owner has no email address. Add and confirm one on the account page at once, or losing the password means using the command line on the host.
- `NEXUS_ENV=test` online would allow a test sign-in issuer. Never set it.

## Only the real service can show

Run these against your own hub once it is up. `HUB=https://your-hub.up.railway.app`.

**1. Can a visitor set `X-Real-IP`?** (the most important). Sign-in allows 10 tries a minute per address:

```sh
for i in $(seq 1 12); do
  curl -s -o /dev/null -w '%{http_code}\n' -H 'content-type: application/json' \
    -H "X-Real-IP: 203.0.113.$i" \
    -d "{\"username\":\"nobody$i\",\"password\":\"wrong-password-$i\",\"clientType\":\"android\"}" \
    "$HUB/api/v1/auth/login"
done
```

Right: ten `401`, then `429`. Twelve `401` means the fake header is believed: **stop and do not go public**. Then, within the same minute and from another network (a phone on mobile data), send one such request. Right: `401`. A `429` there means every visitor shares one limit (Railway sends no usable `X-Real-IP`).

**2. The same with two headers and with `X-Forwarded-For`.** Wait a minute, run the loop again with `-H "X-Real-IP: 203.0.113.$i" -H "X-Real-IP: 198.51.100.$i"`, then again with `-H "X-Forwarded-For: 203.0.113.$i"`. Right both times: ten `401`, then `429`. Record the result in ADR-0018. Repeat once with `curl -6` if the host has an IPv6 address.

**3. Headers and plain HTTP.**

```sh
curl -sI "$HUB/api/v1/auth/setup"                 # strict-transport-security, cache-control: no-store
curl -sI "${HUB/https:/http:}/"                   # a redirect to https, never a page
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: evil.example' "$HUB/api/v1/auth/setup"   # not 200
curl -s "$HUB/api/v1/auth/setup"                  # "needsSetup":false once you have set it up
```

**4. By hand.** The session cookie is named `__Host-nexus_session` and is `Secure`. Open the HTTP log in Railway after a reset and see whether the token in `/reset/…` is kept there, and for how long. Note how long the edge holds a slow request and how many WebSockets it lets one visitor open. Check memory after a day. Check that `up.railway.app` is on the Public Suffix List (if not, another Railway app could set cookies for your hub's Google sign-in). Try Google and Brevo.

## Not covered

Railway, Google, Brevo, a real Docker image, a phone, the Android app, any browser, TLS itself, third-party package code, long runs. The home TLS option (plan §4.5) is not built and was not reviewed.
