# Wave 8 plan: a real online service

**Status:** Phase 1 approved by the owner on 2026-12-29 (Railway). The hub went live on Railway the same day. Phase 2 approved and built on 2026-12-30. Phase 3 needs its own approval.
**Base:** `main` at `713c1d8` (`wave-7-green`), contract 2.3.0, migration 0008.

**What the owner asked for**
1. Encrypt the connection (HTTPS) and block common passwords.
2. Create an account with Google on web and Android, and choose a username that works on both.
3. "Forgot password" by email, shown on the sign-in and sign-up pages.
4. Activity (event log): the admin decides who sees it. Redesign it for ordinary people while keeping its distinct look.
5. Host it in the cloud. First Render; then "explore Render vs Railway, I just want a proof of concept". This plan now recommends Railway (§2).
6. A complete, standard application, at proof-of-concept scale.
7. Plan first, and use Sonnet and Haiku agents wherever possible.

**How to use this file.** Agents read §1, their own card in §8, and only the sections that card names. If the code contradicts the plan, stop and write a CCR (`docs/AGENT_GUIDELINES.md` §4).

---

## 1. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Railway, one Docker service with a 0.5 GB volume, keeping SQLite.** $0 on the Free plan; $5 a month (Hobby) if it must never sleep | Railway's free plan keeps data on a disk; Render's does not, so Render starts at $7.25 a month. The app is an ordinary container, so moving to Render later needs settings, not code |
| D2 | **The online hub is the main one.** The Mac hub stays for development and offline use. They are separate: accounts and devices do not sync between them | Two-way sync between hubs is a project of its own. Web and Android stay in sync because both use the same hub |
| D3 | The online hub **starts empty**. Existing Mac data stays on the Mac | Safest. Moving it later is possible (§4.6) |
| D4 | **Google sign-up:** Google proves the email, then the person picks a username and, optionally, a password. With a password they can use either way in, on either client | This is the "like Instagram" behaviour |
| D5 | Google is **never linked silently** to an existing account with the same email. The person signs in once, then links | Silent linking is a known way to take over accounts |
| D6 | An email counts only **once verified**. Password resets go only to verified addresses | A typo at sign-up would otherwise hand the account to a stranger |
| D7 | Activity access per network: **Everyone**, **People I choose** or **Only admins**. Recording always stays on. Upgraded networks keep today's behaviour | A switch that stopped recording would let an admin hide what happened |
| D8 | Activity also shows **who did it** ("Priya turned on Desk lamp"), from the upgrade on | Covers the other reading of "see who accesses it", and is what people expect |
| D9 | On home Wi-Fi the hub gets its own certificate. The Android app trusts it by scanning the QR code. The old unencrypted Wi-Fi address only redirects | Public certificate authorities don't issue certificates for private addresses such as 192.168.x.x. **Optional for the proof of concept:** the online address has HTTPS already |
| D10 | A small **home bridge** lets real devices at home reach the online hub | Neither host documents incoming UDP, which our devices use. **Optional for the proof of concept** |
| D11 | Wave 7 rules stay: open sign-up gives access to nothing, a hub code creates a network, a join code joins one | The owner's decision; it matters more on the internet |

FND-002 records these as ADR-0018 (hosting and TLS; replaces the "plain HTTP" and "no reverse proxy" parts of ADR-0006), ADR-0019 (identity; replaces "no sign-up by Google" in ADR-0014) and ADR-0020 (activity access).

**New packages:** none for the proof of concept. The optional home HTTPS would need `@peculiar/x509@3.1.1` (MIT), because Node cannot create certificates by itself.
**New data file needing approval:** a common-password list built from SecLists (MIT, github.com/danielmiessler/SecLists). The card reports the source file and its size before downloading it.

---

## 2. Facts behind the plan (checked 2026-12-29)

**Render or Railway**

| | Railway | Render |
|---|---|---|
| Free plan | $0, no card, $5 of usage every month ([docs](https://docs.railway.com/pricing/free-plan)) | $0 ([docs](https://render.com/docs/free)) |
| Data on the free plan | **Kept**, on a 0.5 GB volume | **Lost** at every restart, deploy or sleep |
| Sleeping when free | After 5 to 10 min with no outgoing traffic; the first request may be slow or fail once ([docs](https://docs.railway.com/deployments/serverless)) | After 15 min; about a minute to wake |
| Cheapest always-on, with data | **$5/month**, $5 usage included ([pricing](https://railway.com/pricing)) | **$7.25/month** ([pricing](https://render.com/pricing)) |
| Email by SMTP (Gmail) | Only from the $20 plan; otherwise an HTTPS email service ([docs](https://docs.railway.com/networking/outbound-networking)) | Works on the $7 plan |
| HTTPS, WebSockets, deploy after CI | Yes | Yes |
| Singapore | Trial and paid plans; Free can't choose a region | Yes |
| Visitor's real address | Documented: `X-Real-IP` ([docs](https://docs.railway.com/networking/public-networking/specs-and-limits)) | Not documented |
| Backups | Daily, weekly or monthly, once switched on ([docs](https://docs.railway.com/volumes/backups)) | Daily, kept 7 days |
| Incoming UDP | Not documented | Not documented |

What this means:
- **It fits the free credit.** Measured on this Mac: 0.22 GB of memory idle, 0.28 GB during eight sign-ins at once, almost no CPU. At Railway's prices ($10 per GB a month) that is about $3 a month even if it never slept.
- An open dashboard sends a heartbeat every 15 s, so the hub should stay awake while someone uses it. For a demo, open the page a minute early, or use Hobby for that month.
- New accounts start with a 30-day trial. **When it ends, services stop until the owner switches to the Free plan and redeploys.** Trial volumes are deleted 30 days after that.
- Railway retires `railway.json` on 2027-01-01, so the few settings are made in its dashboard, following `docs/DEPLOY.md`.
- Health checks come from the host name `healthcheck.railway.app`, which the Host allowlist must accept for that one address.

**Email**

| Option | Consequence |
|---|---|
| Brevo, over HTTPS | 300 a day free, no card. It replaces a gmail.com sender with an address of its own, so no domain is needed. **Recommended.** Not confirmed: whether a new account needs approval before it can send to anyone. BE-017 checks this first |
| Resend, over HTTPS | Needs a domain you own; without one it sends only to yourself ([docs](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)) |
| Gmail with an app password | Blocked on Railway below the $20 plan. Still works on the Mac hub, and on Render |

**The code today**

| Today | Effect |
|---|---|
| Custom host names are refused; `trustProxy` is off; the Origin check compares with `req.protocol` | Behind any cloud host every page would get 403 |
| Session cookies have no `Secure` flag | Must change for HTTPS |
| First-run setup skips its code for loopback visitors and prints the code to the terminal | Unsafe behind a proxy, where the terminal is the host's log (§4.2) |
| The Google redirect is fixed to `http://localhost:<port>` | Must use the public address |
| Unknown Google accounts get "Ask an admin to invite this email" | Replaced by D4 |
| Only admins can start a password reset; self sign-up asks for no email | §5 |
| `NEXUS_SECRET_KEY` must be base64url; most tools generate standard base64 | The parser should accept both |
| Mail is sent only by SMTP | Add an HTTPS transport for Brevo beside it (no new package) |
| `GET /devices/:id/commands` is also a history | Activity access must cover it too |
| There is no CI, and Docker is not installed on this Mac | The image is built and tested in GitHub Actions |
| Android allows unencrypted traffic to any address | Turned off (§4.5) |

---

## 3. What it looks like when finished

```
 Browser ──HTTPS/WSS──┐
                      ├─► Railway edge (TLS) ─► AIROID hub (Docker, 1 instance) ─► SQLite on a volume
 Android ──HTTPS/WSS──┘                              │   ├─► Brevo (verify, reset, invite)
                                                     │   └─► Google (sign-in)
 Optional:  ESP32 / Node devices ─UDP, encrypted─► home bridge ──WSS──┘

 GitHub: push ─► CI (checks, tests, Docker smoke) ─► Railway deploys only when CI is green
```

---

## 4. Hosting and HTTPS

### 4.1 Hosted mode
`NEXUS_HOSTED=1` turns on one strict set of rules. The Mac hub never sets it, and behaves as before.
- Listens on `0.0.0.0:$PORT`. The public address comes from `NEXUS_PUBLIC_URL`. It must be `https://`, or the hub refuses to start.
- **Host allowlist:** the public host only, plus `healthcheck.railway.app` and `localhost` for `/api/v1/health` only. IP addresses and `.local` names are refused.
- **Origin check** (HTTP and WebSocket): compares with the public address, not with `req.protocol`.
- **Cookies:** `Secure`, with the `__Host-` prefix for the session. The Google state cookie keeps its path, so it gets `Secure` only.
- Adds `Strict-Transport-Security: max-age=31536000`. The CSP is unchanged.
- mDNS, Wi-Fi scanning, LAN addresses and the direct UDP listener are off.
- `/api/v1/health` also runs one database query, and answers 503 when it fails.

### 4.2 First owner
In hosted mode, being on loopback never skips the code. Setup needs `NEXUS_SETUP_CODE`, which the owner generates and types into Railway's dashboard. The hub never prints it, and refuses setup if it is missing. This stops a stranger from claiming a new hub first.

### 4.3 Limits that hold on the internet
- Address limits stay. Online they use `X-Real-IP`. OPS-001 sends fake headers to the real service to prove a visitor can't change it, and records the result in ADR-0018.
- New limits that ignore the address: 10 failed sign-ins per account in 15 min (then a growing delay, never a lockout an attacker can trigger for good), 3 resets per account per hour, 100 emails per day in total.
- At most 4 password hashes run at once, so a burst can't fill the free plan's 0.5 GB of memory.
- Online, a person needs a verified email or Google before creating or joining a network.

### 4.4 Deploying
- `Dockerfile` at the root: `node:22-slim`, multi-stage, frozen lockfile, runs as a normal user, data in `/data`. Check that this user can write to the mounted volume.
- Railway finds the `Dockerfile` by itself. In its dashboard: volume at `/data`, health check `/api/v1/health`, "Wait for CI" on, a spending limit, daily backups if the plan offers them, and the secrets.
- `.github/workflows/ci.yml`: static checks, unit and contract tests, integration tests, Android unit tests, secret scan, then build the image, start it, and check setup, sign-in, restart and data kept. The load and chaos tests stay on the Mac, because shared CI machines make timing tests unreliable.
- Secrets live only in Railway's dashboard, and are typed there by the owner.

### 4.5 HTTPS at home (optional)
Until this is built, the app allows unencrypted connections to private home addresses only, never to an internet address.
- With `NEXUS_LAN=1` the hub creates its own authority and certificate in the data folder (keys `0600`), renews it when an address changes, and serves HTTPS on port 3443.
- `http://127.0.0.1:3000` keeps working on the Mac. Any other visitor on 3000 only gets a redirect, never a sign-in form.
- **The TLS server must pass requests straight to the app.** Do not put a local TLS proxy in front of it: every visitor would look like loopback, and the first-run setup code would be skipped.
- The QR code carries the certificate's fingerprint, which is public and not a secret: `nexus://connect?url=https://…&fp=…`. The app trusts only that certificate for that hub. Without a QR code, it shows the fingerprint for the person to compare.
- The app then refuses unencrypted hubs, except the emulator and loopback in debug builds.
- Other browsers at home will warn until the hub's authority is installed; the page explains how. The online address has no warning.
- An already-paired phone must be paired once more.

### 4.6 Data safety
Railway's volume backups, plus a daily copy the hub makes itself (newest three kept), plus the automatic copy before each migration. HANDBOOK gets a restore procedure, which is **tried once** before go-live. It also explains how to move a Mac database online: `nexus.db` and `secret.key` together, with the hub stopped.

---

## 5. Accounts

### 5.1 Passwords
At least 10 characters, as now, and not: in the common list (ignoring case), containing the username, the part of the email before the @ or "airoid", or one repeated or sequential run. One server function, used everywhere a password is set, including the CLI. Existing passwords keep working until changed. The message says why, in plain words.

### 5.2 Email
- Sign-up asks for an email when the hub can send mail. It goes to `users.pending_email` and moves to `users.email` when the link is opened. Only `email` is unique, so nobody can block someone else's address by typing it.
- Sign-up never says that an email is taken. That address gets a message saying it already has an account.
- Until verified: a quiet banner with "Send again" and "Change email".
- Addresses already stored count as verified, because an admin entered them.

### 5.3 Forgot password
1. "Forgot password?" is on the sign-in page, and on the sign-up page as "Already have an account? Sign in or reset your password".
2. The person enters a username or email. The answer is always the same, equally fast: "If an account matches, we've sent a link."
3. The link lasts 1 hour, works once, and replaces older ones. Setting a new password signs out every device and sends a "Your password was changed" email.
4. A Google-only account can use it to add a password. An account with no verified email is told to ask the hub's owner.
5. If the hub can't send mail, the page says so instead of pretending.

### 5.4 Google
- **Known Google account:** signs in.
- **New one:** the hub creates a 10-minute ticket, sealed as the state cookie is today. Web keeps it in an `httpOnly` cookie, never in the address; Android gets it in the response. Then "Choose your username" shows a suggestion, whether it is free, and an optional password.
- **Email already used:** "You already have an account. Sign in, then link Google." (D5)
- Android sends a nonce issued by the hub, which the token must contain. Today it sends none.
- Sign-up by Google follows the same rules as normal sign-up: `NEXUS_SIGNUP`, the account cap and clean-up of unused accounts.

### 5.5 Standard account pages
"Delete my account" (asks for the password or Google again; refused for a network's last admin), and a public `/privacy` page describing what is stored, which Google's consent screen links to.

---

## 6. Activity

### 6.1 Who can see it
Network page, "Who can see activity": **Everyone in this network**, **People I choose** (a switch beside each member) or **Only admins**. Admins always can.
- The server decides, for `GET /events`, `GET /devices/:id/commands` and anything else built on them. Clients only read `canSeeActivity` on the network and hide the page, the Overview card, the charts and the device history.
- "Everyone" keeps today's rule: members see events only for devices they can use.
- Changes apply at once, to open pages too, and are recorded in account activity.
- Live device state is not activity: people still see and control their devices.

### 6.2 A friendlier page
The Journey picture stays as the signature at the top. Below it:

| Today | New |
|---|---|
| One long flat list | Grouped by day: "Today", "Yesterday", "Monday 21 December" |
| 40 lines while a slider moves | One line: "Priya changed Desk lamp brightness to 70, 12 changes". Opens to show each |
| "Command failed (TIMEOUT)" | "Desk lamp didn't respond", with "Try again" where the person may control it |
| Three technical dropdowns | Chips: **All, Devices, Problems, People**. Device and group under "Filter" |
| Two charts always open | "Trends", closed by default |
| Raw type names (Android: raw `key=value`) | Plain sentences, the same on both clients. Technical details under "Details" |

Wording comes from one table in `contracts/fixtures`, tested on web and Android, so the two can't drift apart. Grouping happens in the clients and never hides a failure inside a group. Look: Lumen Field tokens, both themes, 375 px and 1440 px, reduced motion, keyboard and screen reader.

---

## 7. Data and contract

**Migration 0009, only additions** (never rebuild a table; Wave 7 plan §2):
`users.pending_email` · `account_tokens.email` (the address a link verifies; new kind `verify`) · `networks.activity_access` default `members` · `network_members.can_see_activity` default 0 · `commands.actor_id` and `device_events.actor_id`, nullable · table `bridges` (id, network_id, name, token_hash, created_by, created_at, last_seen_at, revoked_at).
The hub copies the database to `nexus.db.before-0009` first.

**Contract 2.4.0, frozen in FND-002** so the cards can run side by side:

| Endpoint | Change |
|---|---|
| `GET /auth/setup` | adds `recovery`, `emailRequired`, `hosted` |
| `POST /auth/signup` | optional `email` |
| `POST /auth/forgot` | `{identifier}`, always 202 |
| `POST /auth/email`, `/auth/email/resend`, `/auth/email/verify` | set, resend, verify |
| `POST /auth/google/nonce`, `POST /auth/google/token` | nonce; answers with a session **or** `{signup: {ticket, email, suggestedUsername}}` |
| `POST /auth/google/signup/info`, `POST /auth/google/signup` | read the ticket; `{username, password?}` finishes |
| `DELETE /auth/me` | delete my account |
| `PATCH /networks/:id`, `/networks/:id/members/:userId` | `activityAccess`; `canSeeActivity` |
| Network, event and command records | `canSeeActivity`; optional `actor {id, username}` |
| `GET/POST/DELETE /networks/:id/bridges`, WebSocket `/bridge` | home bridge |

---

## 8. Cards

Rules for every card: branch `feature/<ID>` from `integration/wave-8`; tests first for access and account rules; `verify.sh --level merge` green; notes in `docs/ledger-notes/<ID>.md`; no push. Allowed paths below also include tests beside the code. FND-002 copies them into the ledger, where `check-scope.mjs` reads them.

### Phase 1: online and safe

**FND-002 Foundation** — Sonnet, coordinator reviews every line of the contract
§1, §7. ADR-0018 to 0020, migration 0009, contract 2.4.0 with fixtures and generated files, ledger cards. Handlers for new routes answer "not available yet".
*Paths:* `contracts/`, `backend/migrations`, `backend/src/database`, `docs/decisions`, `docs/TASK_LEDGER.md`. *Done when:* a copy of a filled 0008 test database upgrades with no row lost and no visible change.

**BE-017 Passwords, email, recovery** — Sonnet
§4.3, §5.1 to §5.3, §5.5 (delete). *Paths:* `backend/src/modules/{auth,mail}`, `backend/src/database/repositories`, `backend/src/cli`.
*Tests:* identical answer and similar timing for known and unknown names; expired, used and replaced links; reset ends every session; two people claiming one email; daily cap; no token or address in logs.

**BE-018 Google sign-up** — Sonnet, after BE-017 (same paths)
§5.4. *Tests* with the existing fake issuer: new, known, disabled, email in use, wrong nonce, reused and expired ticket, two people racing for one username, sign-up switched off, cap reached.

**BE-020 Hosted mode** — Sonnet, coordinator reviews
§4.1, §4.2, the secret-key parser. *Paths:* `backend/src/server`, `backend/src/core/secretKey.ts`, `backend/src/websocket`, `backend/src/modules/auth/{index,origin,accounts}.ts`, `backend/src/index.ts`. After BE-018.
*Tests:* a stranger can't claim a new hub, even from loopback; forged Host, Origin and forwarded headers; every existing security test passes unmodified with hosted mode off.

**WEB-011 Account pages** — Sonnet, after FND-002; finishes after BE-018
§5.3 to §5.5. Forgot password, choose a username, verify banner, email settings, delete account, "Continue with Google" on both pages, `/privacy`. Uses the Wave 7 auth scene. *Paths:* `web/src`, `harness/e2e/web`.

**OPS-001 Docker, CI, Railway** — Haiku writes it, Sonnet reviews
§4.4. *Paths:* `Dockerfile`, `.dockerignore`, `.github/`, `docs/DEPLOY.md`, `docs/HANDBOOK.md`. *Done when:* CI is green on GitHub and the image keeps its data after a restart.

**QA-004 Before opening the door** — Sonnet, coordinator judges
Attack the hosted build as a stranger, a new member and a removed member. `docs/security/WAVE8_THREAT_MODEL.md`, each threat with its test. Then go live (§10). *Paths:* `harness/`, `docs/security`.

### Phase 2: Android and Activity

**BE-019 Activity access and names** — Sonnet · §6.1, D8
*Paths:* `backend/src/modules/{events,commands,tenancy,access}`, `backend/src/database`. *Tests:* all three settings, for admin, chosen member, member and removed member, on **both** history routes; changing the setting while a page is open.

**WEB-012 Activity page** — Sonnet · §6 · after BE-019. Shows a mock-up to the owner before building. *Paths:* `web/src`, `harness/e2e/web`.

**BE-021 HTTPS at home (optional)** — Sonnet · §4.5
*Paths:* `backend/src/server`, `backend/src/modules/network`, `backend/src/index.ts`, `web/src` (the QR code and help page).
*Tests:* redirect only on 3000; WebSocket over TLS; the real peer address reaches the setup rule; new certificate after an address change; key permissions.

**AND-010 Android accounts** — Sonnet · §5 (and the certificate part of §4.5 only if BE-021 is built)
Opens straight to sign-in on the online hub ("Use my own hub" is under Advanced). Email sign-up, forgot password, Google sign-up, unencrypted internet traffic refused, web links that open the app, signed release APK. The owner keeps the signing key. *Paths:* `android/`.

**AND-011 Android Activity** — Haiku, Sonnet if the gate fails twice · §6 · after BE-019 and AND-010 · *Paths:* `android/`

### Phase 3: final proof

**DEV-001 Home bridge (optional)** — Sonnet, coordinator reviews · D10. While running, it keeps the free service awake
`devices/bridge`: takes UDP from devices at home, forwards it over WSS with a per-network token (shown once, stored as a hash, can be revoked). It fits beside the direct and relay transports in `backend/src/adapters/udp`. Packets stay encrypted from device to hub, so the bridge can't read them. *Paths:* `devices/bridge`, `backend/src/adapters/udp`, `backend/src/websocket`, `backend/src/modules/{devices,udp,tenancy}`, `web/src`. *Tests:* a bridge reaches only its own network's devices; reconnects; revoked at once; flood limits.

**DOC-001 Documentation** — Haiku · HANDBOOK, API guide, database guide, architecture diagram, troubleshooting, README · *Paths:* `docs/`, `README.md`

**QA-005 Final proof** — Sonnet · the §9 journey against a test copy of the hosted build, full gate green twice, then the coordinator reviews the whole wave · *Paths:* `harness/`, `docs/security`

### Order

```
Phase 1  FND-002 ─┬─ BE-017 ─ BE-018 ─ BE-020 ─┐
                  ├─ WEB-011 ───────────────────┼─ QA-004 ─► GO LIVE
                  └─ OPS-001 ───────────────────┘
Phase 2  BE-019 ─ WEB-012      AND-010 ─ AND-011
Phase 3  DOC-001 ─ QA-005
Optional BE-021 (home HTTPS) · DEV-001 (home bridge)
```
The owner approves each phase before it starts. Simulated devices are enough for the proof of concept; the optional cards can be added at any time.

---

## 9. Finished means

One recorded journey on the online address, web and Android:
1. Priya signs up with Google on the web, picks a username and adds a password.
2. She signs in on Android with that username and password, then with Google. It is the same account.
3. She uses a hub code to create "Home", adds devices, and turns one on from the phone. The web shows it at once.
4. Sam signs up by email, verifies, joins with a code, forgets the password and resets it. All of Sam's old sessions end.
5. Priya sets Activity to "Only admins". Sam's page disappears at once, and the API refuses too.
6. The hub sleeps, wakes, and nothing is lost. (With DEV-001: a real device at home responds to the web page.)
7. A push to GitHub deploys only after CI passes. Data survives the deploy and a practice restore.

Load target: 20 people, 100 devices, 40 live connections, within 0.5 GB of memory.

---

## 10. What only the owner can do

| When | Step |
|---|---|
| Before phase 1 | Approve this plan and the password list |
| Phase 1 | Allow the push to GitHub. One commit there (`3a9969c`) is missing here and must be merged first |
| Go live | Railway: create the account (no card), connect the repository, make the settings in `docs/DEPLOY.md`, type the secrets |
| Day 30 | Railway: switch from the trial to the Free plan and redeploy |
| Go live | Google Cloud: create the web client and set its redirect address; for Android, add the package name and signing fingerprint; publish the consent screen |
| Go live | Brevo: create a free account, verify the sender address, create an API key |
| Phase 2 | Install the new app and test on a real phone |

`docs/DEPLOY.md` will give each step in order. Agents never see or type these secrets.

---

## 11. Saving tokens

- **Haiku:** configuration, documentation, mechanical Android work. **Sonnet:** features and tests. **Coordinator (Opus):** the contract, security-sensitive reviews and merges only.
- One agent per card, at most two at once. They get this file's named sections and exact paths, not the project's history.
- The contract is frozen first, so agents don't redo each other's work.
- Agents report in 200 words or fewer: result, tests run, problems. Test output is saved to a file, and only failures are read.
- A Haiku card that fails its gate twice moves to Sonnet, instead of being tried again and again.
- Review happens on the difference, once per card, plus one review per phase.

## 12. Risks

| Risk | What we do |
|---|---|
| One instance, one disk: a Railway outage takes the service down | Accepted for a proof of concept. Backups and a tested restore |
| Mail lands in spam, or the daily cap is reached | Shown to the person honestly; Google sign-in needs no mail; a domain fixes it later |
| Hosted rules weaken the Mac hub | One switch; old security tests must pass unmodified |
| The free service is asleep when a demo starts | Open it a minute early, or pay $5 for that month |
| Tests can't cover Google, Brevo and Railway themselves | Checked by hand at go-live, and reported as such |

## 13. Not in this wave

Several servers or Postgres · syncing the Mac and online hubs · two-factor sign-in and passkeys · Play Store release · Alexa or Google Home · payments · an iPhone app.
