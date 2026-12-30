# Nexus — Task Ledger

The coordinator owns this file. Workers never edit it; they write `docs/ledger-notes/<TASK-ID>.md` instead.
**Status values:** `todo` · `ready` (dependencies met) · `in-progress` · `review` · `merged` · `blocked`
**Size:** S ≈ under 1 h of agent work · M ≈ 1–3 h · L ≈ 3 h or more. These are rough guesses, refined after each wave.

## Status board

| ID | Title | Wave | Owner | Size | Depends on | Status | Branch | Gate |
|---|---|---|---|---|---|---|---|---|
| F-001 | Toolchain + doctor | 0 | coordinator | S | — | merged | develop | w0-green |
| F-002 | Git repo, branches, hooks, env | 0 | coordinator | S | F-001 | merged | develop | w0-green |
| F-003 | Workspace, lint, format, arch rules | 0 | coordinator | M | F-002 | merged | develop | w0-green |
| F-004 | Package skeletons + dependency freeze | 0 | coordinator | M | F-003 | merged | develop | w0-green |
| F-005 | Android Gradle skeleton | 0 | coordinator | M | F-001 | merged | develop | w0-green |
| F-006 | verify.sh gate framework + stability log | 0 | coordinator | M | F-004, F-005 | merged | develop | w0-green |
| A-001 | Contract schemas (zod) | 1 | coordinator | L | W0 | merged | develop | contracts-v1 |
| A-002 | Generation + fixtures + lock | 1 | coordinator | M | A-001 | merged | develop | contracts-v1 |
| A-003 | DB schema + migration 0001 | 1 | coordinator | M | A-001 | merged | develop | contracts-v1 |
| A-004 | Backend ports + in-memory fakes | 1 | coordinator | M | A-001 | merged | develop | contracts-v1 |
| A-005 | Android DTOs + fixture round-trip | 1 | coordinator | M | A-002 | merged | develop | contracts-v1 |
| A-006 | Architecture/API/DB docs + ADRs | 1 | coordinator | S | A-001…A-005 | merged | develop | contracts-v1 |
| BE-001 | SQLite repositories | 2 | backend-core | M | M1 | merged | feature/backend-core | w2.2-green |
| BE-002 | Authentication | 2 | backend-core | M | BE-001 | merged | feature/backend-core | w2.2-green |
| BE-003 | Device registry + groups API | 2 | backend-core | M | BE-001, BE-002 | merged | feature/backend-core | w2.2-green |
| BE-004 | Simulator adapter + profiles | 2 | backend-device | M | M1 | merged | feature/backend-device | w2.1-green |
| BE-005 | Adapter registry + lifecycle | 2 | backend-device | S | BE-004 | merged | feature/backend-device | w2.1-green |
| BE-006 | State + command manager | 2 | backend-device | L | BE-005 | merged | feature/backend-device | w2.1-green |
| BE-007 | Discovery framework (simulated) | 2 | backend-device | S | BE-005 | merged | feature/backend-device | w2.1-green |
| WEB-001 | Web foundation + clients + store | 2 | web | M | M1 | merged | feature/web | w2.4-green |
| WEB-002 | Auth UI | 2 | web | S | WEB-001 | merged | feature/web | w2.4-green |
| WEB-003 | Dashboard + capability controls | 2 | web | L | WEB-001 | merged | feature/web | w2.4-green |
| WEB-004 | Device management + groups UI | 2 | web | M | WEB-003 | merged | feature/web | w2.4-green |
| WEB-005 | Events + command history UI | 2 | web | S | WEB-001 | merged | feature/web | w2.4-green |
| AND-001 | Android core (API, WS, store, reconnect) | 2 | android | L | M1 | merged | feature/android | w2-green |
| AND-002 | Android app screens | 2 | android | L | AND-001 | merged | feature/android | w2-green |
| HAR-001 | Smoke harness (REST) | 2 | testing | M | M1 | merged | feature/harness | w2.5-green |
| CCR-REV-001 | Command idempotency key (contract 1.1.0) | 3 | coordinator | S | w2-green | merged | integration/wave-3 | w3-base |
| BE-008 | WebSocket hub | 3 | backend-core | L | BE-003, BE-006 merged | merged | feature/BE-008 | w3.3-green |
| BE-009 | Event manager + events/commands history API | 3 | backend-device | M | BE-006 merged | merged | feature/BE-009 | w3.1-green |
| BE-010 | Network manager (LAN bind, server info, mDNS) | 3 | backend-core | S | BE-008 | merged | feature/BE-010 | w3.2-green |
| WEB-006 | Web on real server + Playwright E2E | 3 | web | M | BE-008 | merged | feature/WEB-006 | w3.4-green |
| AND-003 | Android core vs real server + app wiring | 3 | android | M | BE-008 | merged | feature/AND-003 | w3.6-green |
| HAR-002 | Smoke WS + cross-client + offline scan | 3 | testing | M | BE-008, AND-001 | merged | feature/HAR-002 | w3.6-green |
| DOC-001 | Technical + operational docs | 3–6 | docs | M | M1 | merged | feature/DOC-001 | w3-green |
| TST-001 | Chaos suite | 4 | testing | M | W3 | merged | feature/TST-001 | w4.2-green |
| TST-002 | Load/perf suite | 4 | testing | S | W3 | merged | feature/TST-002 | w4.1-green |
| TST-003 | Security sweep + fuzz | 4 | testing | M | W3 | merged | feature/TST-003 | w4-green |
| TST-004 | Requirement trace to 100% | 4 | coordinator | S | TST-001…003 | merged | develop | w4-green |
| ACC-001 | Accounts backend + contract 1.2.0 (ADR-0008) | 5A | coordinator | M | owner request | merged | integration/wave-5 | w5a-base |
| WEB-007 | Web: setup, invites, account/sessions, users, sync status | 5A | web | L | w5a-base | merged | feature/WEB-007 | w5a.1-green |
| AND-004 | Android: setup, invites, account/sessions, users, sync status | 5A | android | L | w5a-base | merged | feature/AND-004 | w5a-green |
| UI-001 | Frontend overhaul: PlaySync visual language + Anime.js v4 (docs/plans/FRONTEND_OVERHAUL.md) | 5B | web | L | w5a-green | merged | feature/UI-001 | ui-green |
| UI2-00 | Deps + ADR-0010 + bundle-budget script (coordinator) | 5B | coordinator | S | owner approval | merged | integration/ui-002 | w5b-base |
| UI2-01 | Foundations: tokens, fonts, base, motion prefs | 5B | web | M | UI2-00 | merged | feature/UI2-01 | w5b.1-green |
| UI2-02 | The Field (particles, aurora, grain, events) | 5B | web | M | UI2-01 | merged | feature/UI2-02 | w5b.2-green |
| UI2-03 | The Iris logo (states, pointer, password lids, docking) | 5B | web | M | UI2-01 | merged | feature/UI2-03 | w5b.4-green |
| UI2-04 | Shell: Orbit Rail, status capsule, mobile dock, transitions | 5B | web | M | UI2-01 | merged | feature/UI2-04 | w5b.5-green |
| UI2-05 | Device Objects (animated SVG per type) + dev gallery | 5B | web | L | UI2-01 | merged | feature/UI2-05 | w5b.4-green |
| UI2-06 | Overview Stage → Dock → Focus sheet + Pulse | 5B | web | L | UI2-03,04,05 | merged | feature/UI2-06 | w5b.6-green |
| UI2-07 | Charts (ECharts, real data only) | 5B | web | M | UI2-01 | merged | feature/UI2-07 | w5b.3-green |
| UI2-08a | Page pass A: nav labels, brand, auth, device cards + device page, overview polish | 5B | web | L | UI2-01…07 | merged | feature/UI2-08a | w5b.8-green |
| UI2-08b | Page pass B: activity, groups, connect, add device, account/admin, shared states | 5B | web | L | UI2-01…07 | merged | feature/UI2-08b | w5b.7-green |
| UI2-09 | QA, budgets, performance, polish | 5B | testing | M | UI2-08 | merged | feature/UI2-09 | w5b-green |
| FND-001 | Dependencies, ADR-0016/0017, design §22, budgets, import bans | 7 | coordinator | S | sec-r12-green | merged | feature/FND-001 | w7-FND-001-green |
| UI8-01 | Smooth scroll (Lenis) and page turning | 7 | web | M | FND-001 | merged | feature/UI8-01 | w7-UI8-01-green |
| UI8-02 | Auth scene (GSAP) and fog background (Vanta) | 7 | web | L | FND-001 | merged | feature/UI8-02 | w7-UI8-02-green |
| UI8-03 | GSAP on Overview | 7 | web | S | UI8-01 | merged | feature/UI8-03 | w7-UI8-03-green |
| UI8-04 | Rooms: page per group, large controls | 7 | web | L | UI8-03 | merged | feature/UI8-04 | w7-UI8-04-green |
| BE-015 | Networks: migration 0008, contract 2.2.0, access per network | 7 | backend | L | FND-001 | merged | feature/BE-015 | w7-BE-015-green |
| BE-016 | Open sign-up, hub codes, join codes (contract 2.3.0) | 7 | backend | M | BE-015 | merged | feature/BE-016 | w7-BE-016-green |
| WEB-010 | Sign-up, welcome, code entry, networks pages, switcher | 7 | web | L | BE-016, UI8-02 | merged | feature/WEB-010 | w7-WEB-010-green |
| AND-009 | Android: sign-up, networks, codes | 7 | android | L | BE-016 | merged | feature/AND-009 | w7-AND-009-green |
| QA-003 | Cross-client e2e, threat model, full gate | 7 | testing | M | all of the above | merged | feature/QA-003 | w7-QA-003-green |
| FND-002 | ADR-0018..0020, contract 2.4.0, migration 0009 | 8 | backend | M | wave-7-green | merged | feature/FND-002 | w8-FND-002-green |
| BE-017 | Password rules, verified email, recovery, delete account | 8 | backend | L | FND-002 | merged | feature/BE-017 | w8-BE-017-green |
| BE-018 | Sign-up with Google and username choice | 8 | backend | M | BE-017 | merged | feature/BE-018 | w8-BE-018-green |
| BE-020 | Hosted mode | 8 | backend | M | BE-018 | merged | feature/BE-020 | w8-BE-020-green |
| WEB-011 | Account pages: recovery, Google sign-up, email, privacy | 8 | web | L | FND-002 | merged | feature/WEB-011 | w8-WEB-011-green |
| OPS-001 | Docker image, CI, Railway guide | 8 | ops | M | wave-7-green | merged | feature/OPS-001 | w8-OPS-001-green |
| QA-004 | Security check of the hosted build | 8 | testing | M | all of the above | merged | feature/QA-004 | w8-QA-004-green |
| SEC-W8 | Fix QA-004 findings F-1 to F-7 | 8 | backend | M | QA-004 | merged | feature/SEC-W8 | w8-SEC-W8-green |
| BE-019 | Who can see activity, and who did it | 8 | backend | M | go-live | merged | feature/BE-019 | — |
| WEB-012 | Activity page for ordinary people | 8 | web | L | mock-up approved by the owner 2026-12-30 | merged | feature/WEB-012 | — |
| AND-010 | Android: online hub, account pages, Google sign-up | 8 | android | L | go-live | merged | feature/AND-010 | — |
| AND-011 | Android: Activity | 8 | android | M | WEB-012, AND-010 | merged | feature/AND-011 | — |
| DOC-001b, QA-005; optional BE-021, DEV-001 | Phase 3 (needs its own approval) | 8 | — | — | phase 2 | todo | — | — |
| NET-001 | Shared Wi-Fi validation | 5 | coordinator + owner | M | M5 | todo | — | — |
| NET-002 | Mobile hotspot validation | 5 | coordinator + owner | M | M5 | todo | — | — |
| NET-003 | Network validation report | 5 | coordinator | S | NET-001, NET-002 | todo | — | — |
| REL-001 | Clean-clone regression | 6 | coordinator | S | M6 | todo | — | — |
| REL-002 | Release builds | 6 | coordinator | S | REL-001 | todo | — | — |
| REL-003 | Tag v0.1.0-mvp | 6 | coordinator | S | REL-002, H4 | todo | — | — |

---

## Task cards

Every card follows SRS §14.3. "Allowed" lists the only paths the scope check accepts. Every card also implicitly allows `docs/ledger-notes/<ID>.md`.

### Wave 0 — Foundation (coordinator)

**F-001 Toolchain + doctor**
- Objective: install and pin the toolchain, and write `scripts/doctor.sh`.
- Implementation: Homebrew `pnpm openjdk@17 gradle gitleaks`, cask `android-commandlinetools`. `sdkmanager` installs `platform-tools`, `platforms;android-<latest>`, `build-tools;<latest>` (needs owner approval to accept the licences). Record versions in `docs/TOOLCHAIN.md`.
- Acceptance: `doctor.sh` exits 0 and prints every version; `adb version` works.

**F-002 Git repo, branches, hooks, env**
- Implementation: `git init`, `main` + `develop`; `.gitignore` (node_modules, dist, data/, *.db, .env, local.properties, build/, reports/), `.editorconfig`, `.env.example` (`NEXUS_PORT=3000 NEXUS_HOST=127.0.0.1 NEXUS_LAN=0 NEXUS_DATA_DIR=./data NEXUS_SIM_SEED= NEXUS_LOG_LEVEL=info`), `.githooks/pre-commit` (verify fast + gitleaks) and `pre-push` (verify merge), `git config core.hooksPath .githooks`.
- Acceptance: committing a fake secret is blocked by the hook.

**F-003 Workspace, lint, format, architecture rules**
- Implementation: `pnpm-workspace.yaml` (contracts, backend, web, harness), `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`), ESLint flat config, Prettier, Vitest workspace, `.dependency-cruiser.cjs` with these rules:
  - modules import other modules only through their `index.ts`
  - `adapters/**` must not import `modules/**`
  - `web/**` may import only `@nexus/contracts`
  - no non-loopback network calls in backend code (except `bonjour-service` in `modules/network`)
- Acceptance: a deliberately bad import fails G2.

**F-004 Package skeletons + dependency freeze**
- Implementation: create `contracts`, `backend`, `web`, `harness` with every dependency on the approved list (EXECUTION_PLAN §2) installed. Backend hello-world serves `/api/v1/health` and the Vite build; one trivial test per package. Prove `better-sqlite3` loads on Node 26; otherwise switch the ADR to `node:sqlite`.
- Acceptance: `pnpm -r build && pnpm -r test` green; `curl localhost:3000/api/v1/health` returns 200; `GET /` serves `index.html`.

**F-005 Android Gradle skeleton**
- Implementation: `android/settings.gradle` with `:core` (java-library) and `:app` (application, Java only, minSdk 26); `gradle/libs.versions.toml` containing every Android dependency on the approved list; Gradle wrapper; JDK 17 toolchain; `gradle.properties` (`org.gradle.jvmargs=-Xmx2g`, caching on); empty `MainActivity`; one JUnit test in each module.
- Acceptance: `./gradlew :core:test :app:assembleDebug :app:testDebugUnitTest :app:lintDebug` green.

**F-006 verify.sh gate framework + stability log**
- Implementation: `scripts/verify.sh` with `--scope` and `--level`; gates G0–G7 wired (G5–G7 are placeholders until Wave 1 and 2 fill them); JSON report + `docs/STABILITY_LOG.md` row; `scripts/check-scope.sh <ID>`, which reads the "Allowed" globs from this ledger.
- Acceptance: `verify.sh --level merge` green on the skeleton → tag `w0-green`.

### Wave 1 — Contracts freeze (coordinator as Architect)

**A-001 Contract schemas** — FR-DEV-02/03, FR-CMD-02/07, FR-RT-05, NFR-SEC-03, NFR-MAINT-03
- Implementation: zod in `contracts/src/` for Capability (discriminated union: boolean, integer{min,max,step,unit}, number, enum{values}, string{maxLength}; `name` matches `^[a-z][a-z0-9_]{0,31}$`), Device (`id, name, type, status, connection, metadata, capabilities, groupIds, rev, createdAt, updatedAt`), DeviceState (`version, reported, desired`), CommandRequest/CommandRecord, ErrorBody + codes, Auth (login, me), Group, DiscoveryCandidate, EventRecord, and the WS envelope plus every event payload (EXECUTION_PLAN §4.4). Request and response schemas for every endpoint in §4.6.
- Acceptance: unit tests at 90% or more; examples from SRS §3.4 validate.

**A-002 Generation + fixtures + lock**
- Implementation: a script generates `generated/openapi.json` and `generated/json-schema/*.json`; `fixtures/` holds a valid example for every schema and event, plus `invalid/` counter-examples; `CONTRACT.lock` with `scripts/contract-lock.sh`.
- Acceptance: G5 green; changing a schema without regenerating fails the gate.

**A-003 DB schema + migration 0001** — SRS §7
- Implementation: Drizzle schema for every SRS table, plus `sessions` (ADR-0003); `devices.rev`; `device_states` with one row per device (`desired` and `reported` JSON, `version`); `commands.error` JSON; indexes on `device_events(device_id, timestamp)` and `commands(device_id, created_at)`; foreign keys with `ON DELETE CASCADE` for capabilities, states and group members. Events keep `device_id` (no FK) so history survives deleting a device.
- Acceptance: migrate a fresh DB in a test; the schema snapshot is committed.

**A-004 Backend ports + in-memory fakes**
- Implementation: `backend/src/core/`: `DeviceRepository`, `StateRepository`, `CommandRepository`, `EventRepository`, `GroupRepository`, `UserRepository`, `SessionRepository`; `DeviceAdapter` (SRS §3.5) + `AdapterContext`; typed `EventBus`; `Clock` (real + fake); `IdGen`. An in-memory implementation of every repository, sharing one **repository contract test suite** that BE-001 must also pass.
- Acceptance: the fakes pass the shared contract suite.

**A-005 Android DTOs + fixture round-trip**
- Implementation: Java DTOs in `android/core/.../dto` that mirror the schemas; a Gson configuration; a JUnit test that loads every file in `contracts/fixtures` (wired in as Gradle test resources), deserializes it, re-serializes it, and checks it is JSON-equal.
- Acceptance: green inside G5.

**A-006 Docs + ADRs**
- Implementation: `ARCHITECTURE.md`, `API_SPECIFICATION.md` (rendered from OpenAPI), `DATABASE_SCHEMA.md`, and finalise ADRs 0001–0006. Produce a one-page contract summary for the owner (H2).
- Acceptance: owner approves → **M1**, tag `contracts-v1`.

### Wave 2 — Parallel build

**BE-001 SQLite repositories** — FR-DEV-02/06, NFR-REL-03
- Allowed: `backend/src/database/repositories/**`, `backend/tests/persistence/**`
- Implementation: Drizzle implementations of every port, with WAL mode, transactions, and the version increment done atomically.
- Acceptance: pass the shared repository contract suite from A-004; reopening a database file keeps its data.
- Exclusions: no schema changes (CCR), no routes.

**BE-002 Authentication** — FR-AUTH-01…04, NFR-SEC-01/02/05
- Allowed: `backend/src/modules/auth/**`, `backend/src/cli/**`, `backend/tests/{unit,integration}/auth/**`
- Implementation: argon2id hashing, `user:create` and `user:reset-password` CLI, login (cookie for web, token for Android), logout (revoke), `me`, a `requireAuth` hook for both header and cookie, Origin check, login rate limit, sliding expiry.
- Tests: wrong password, expired or revoked session, cookie and bearer paths, rate limit, no plaintext passwords anywhere (a test greps the DB file).
- Exclusions: no roles, no UI.

**BE-003 Device registry + groups API** — FR-DEV-01…07, FR-LOG-01 (events emitted on the bus only)
- Allowed: `backend/src/modules/{devices,groups}/**`, `backend/tests/{unit,integration}/{devices,groups}/**`
- Implementation: CRUD routes per the contract; validation via contracts schemas; `rev` bump; `device:created/changed/deleted` and `group:changed` bus events; capabilities stored per row.
- Tests: unique IDs, invalid metadata rejected (422 with code), 404s, cascade delete, groups membership.
- Exclusions: no WebSocket, no commands.

**BE-004 Simulator adapter + profiles** — FR-SIM-01…06
- Allowed: `backend/src/adapters/simulator/**`, `backend/tests/unit/simulator/**`
- Implementation: the profiles from EXECUTION_PLAN §4.8; latency, failure rate and offline settings; a tick loop driven by `Clock`; seeded RNG; pushes changes through `AdapterContext`.
- Tests: deterministic output for a given seed + fake clock; offline devices reject commands with `DEVICE_OFFLINE`.

**BE-005 Adapter registry + lifecycle** — NFR-MAINT-02, NFR-PORT-02
- Allowed: `backend/src/modules/protocol/**`, `backend/tests/{unit,integration}/protocol/**`
- Implementation: register adapters by `connection` type; connect on startup and disconnect on shutdown; an adapter crash marks its devices `offline` and logs the failure (FR-LOG-03).

**BE-006 State + command manager** — FR-CMD-01…07, NFR-REL-04, FR-RT-05 (server side)
- Allowed: `backend/src/modules/{state,commands}/**`, `backend/tests/{unit,integration}/{state,commands}/**`
- Implementation: the lifecycle in EXECUTION_PLAN §4.3: per-device FIFO queue, timeout, desired/reported handling, `version`+1 in the same transaction, `command:result` and `device:updated` bus events, the `POST /devices/:id/commands` and `GET /devices/:id/state` routes.
- Tests: property test for validation; concurrent commands on one device come out in order; adapter timeout → `timed_out`; failure clears `desired`.
- Exclusions: no WebSocket transport (BE-008).

**BE-007 Discovery framework** — FR-DISC-01…05
- Allowed: `backend/src/modules/discovery/**`, `backend/tests/{unit,integration}/discovery/**`
- Implementation: a `DiscoveryProvider` interface (mDNS/SSDP/MQTT stubs carry a README only), a simulated provider, candidate store, approve (registers the device) and reject; nothing becomes manageable until approved.

**WEB-001 Web foundation** — FR-UI-07, FR-RT-03/04/05 (client side)
- Allowed: `web/**` (WEB-001…006 share `web/**` and run one after another in the same worker).
- Implementation: router; typed API client using `@nexus/contracts` types and runtime parsing of responses; `RealtimeClient` with the ADR-0004 reconnect algorithm; device store with the version guard; connection-status context; MSW handlers built from contract fixtures and a mock WS server.
- Tests: version-guard property test; reconnect state machine with fake timers.

**WEB-002 Auth UI**
- Allowed: `web/**`
- Scope: login, protected routes, logout, session-expired handling.
**WEB-003 Dashboard + capability controls** — FR-UI-01/03/04/05
- Allowed: `web/**`
- Scope: device cards by category and group; controls generated from capability type (switch, slider, select, number); pending state while `desired` differs from `reported`; command errors shown inline.
**WEB-004 Device management + groups**
- Allowed: `web/**`
- Scope: add (manual + from discovery candidates), edit, remove with a confirm step, group CRUD and membership, simulator connectivity toggle.
**WEB-005 Events + command history** — FR-LOG-04
- Allowed: `web/**`
- Scope: paged list filtered by device, plus error toasts.
- Exclusions for all WEB cards: no direct device protocols, no business rules that the server already enforces (only basic form validation).

**AND-001 Android core** — FR-RT-03/04/05, §8.2
- Allowed: `android/core/**`
- Implementation: `ApiClient` (Retrofit, Bearer interceptor, error-body mapping), `RealtimeClient` (OkHttp WS, heartbeat, the ADR-0004 reconnect algorithm), `DeviceStore` (thread-safe, version guard, listeners), `ServerConfig` (host/port validation), `ReconnectPolicy`.
- Tests: MockWebServer for REST and WS, using fixtures; the same version-guard and reconnect scenarios as WEB-001.

**AND-002 Android app screens** — FR-UI-02…07, §8.2
- Allowed: `android/app/**`
- Implementation: the screens in EXECUTION_PLAN §4.9; `network_security_config` that permits cleartext; token storage; `NetworkCallback` triggers a reconnect.
- Tests: Robolectric for ViewModels, with a fake `:core` API.
- Exclusions: no Bluetooth/BLE code, no business rules.

**HAR-001 Smoke harness (REST)**
- Allowed: `harness/**`
- Implementation: `harness/src/server.ts` (build, start on an ephemeral port with a temp data dir, wait for health, stop and restart); `smoke.ts` with the G7 steps that don't need WS; p95 latency measurement.

### Wave 3 — Realtime + real integration

Items marked *(review)* come from the external SRS review, triaged in `docs/reviews/2026-12-23-external-srs-review.md`.

**CCR-REV-001 Command idempotency key** *(review)* — done by the coordinator on `integration/wave-3` before the agents start, so every card builds on contract 1.1.0
- Contract (additive, `CONTRACT_VERSION` 1.1.0): optional `idempotencyKey` on the execute-command body (8–64 chars, `[A-Za-z0-9_-]`), echoed as a top-level field of `CommandRecord`. Fixtures for both.
- Migration: nullable `commands.idempotency_key` + **partial** unique index on `(device_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. A key lives as long as its row (until BE-009 retention prunes it).
- Same device + same key + same payload → the existing command, never a second execution: while it is still in flight the retry waits on the same completion (200/202 as usual); once final it returns the stored record; a stored `rejected` record replays its 422. Same key with a different payload → 409 `CONFLICT` with `details.commandId`.
- Backend commands module + repository contract suite (SQLite and memory).
- Clients (WEB-006 / AND-003): one fresh key per user action; reuse it **only** for automatic retries of that same attempt (timeout, dropped connection), never for a new action.

**BE-008 WebSocket hub** — FR-RT-01…05, NFR-PERF-02/03, NFR-REL-02
- Allowed: `backend/src/websocket/**`, `backend/tests/integration/ws/**`, `backend/src/server/app.ts` (wiring lines only), `backend/tests/server/composition.test.ts` (its WAVE3_PENDING list and wiring assertions only)
- Implementation: auth during the upgrade; `server:hello`; subscriptions; bus → WS fan-out; heartbeat; disconnect slow consumers; per-connection `seq`.
- Tests: two clients both receive an update; a stale event is never sent after a newer one; a client that reconnects then snapshots ends up consistent; unauthenticated upgrade → 401.
- Origin rule (use `originMatchesHost` / `authenticateToken` exported by auth): a **cookie**-authenticated upgrade must carry an `Origin` that matches the host; missing or mismatched → 403, socket never opened. A **Bearer**-authenticated upgrade (Android) may omit `Origin`; if it sends one that mismatches, still 403. Tests for all four cases.
- *(review)* Cap incoming frames at `config.wsMaxPayloadBytes` (64 KiB), closing with 1009; test it.
- Wiring: you may add the hub's lines to `backend/src/server/app.ts` (wiring only); the coordinator resolves conflicts there at merge.

**BE-009 Event manager + history API** — FR-LOG-01…04, WBS 2.8
- Allowed: `backend/src/modules/events/**`, `backend/tests/{unit,integration}/events/**`, `backend/src/server/app.ts` (wiring lines only), `backend/tests/server/composition.test.ts` (its WAVE3_PENDING list and wiring assertions only)
- Implementation: bus → `device_events` and `commands` persistence; `GET /events` (cursor paging, filter by device) and the command history routes.
- Document the event payload keys per event type (capability, value, status, changed, error.message) in the module README, for both clients.
- *(review)* Retention: on start and hourly (injected Clock), delete events older than 30 days or beyond the newest 10 000 rows, final commands (not `pending`) older than 30 days, and expired or revoked sessions. Limits come from config (`eventRetentionDays`, `eventRetentionMaxRows`, `retentionIntervalMs`, already added by the coordinator). Pruning runs **once at startup and then on the interval timer only**, never inline on a write path; delete in bounded batches so a large prune can't block the event loop for long. Test with FakeClock.
- Wiring: you may add the module's lines to `backend/src/server/app.ts` (wiring only).

**BE-010 Network manager** — NFR-SEC-07, §8.1/8.3, FR-DISC-03
- Allowed: `backend/src/modules/network/**`, `backend/tests/{unit,integration}/network/**`, `backend/src/index.ts` (startup printout), `backend/src/server/app.ts` (wiring lines only), `backend/tests/server/composition.test.ts` (its WAVE3_PENDING list and wiring assertions only)
- Implementation: bind according to config; list LAN interfaces; `GET /server/info`; mDNS advertisement when LAN mode is on; `server:status` events when interfaces change.
- *(review)* In LAN mode, print each LAN URL with a terminal QR code encoding `nexus://connect?url=<url-encoded http://ip:port>`. **URL only: never a token, username or any secret.** Use an offline QR library with no network calls.
- Host choice for the QR and for `/server/info` `urls`: private IPv4 on real interfaces only. Exclude loopback, link-local (169.254/16), and virtual interfaces (`utun*`, `ipsec*`, `ppp*`, `tun*`, `tap*`, `bridge*`, `vmnet*`, `vboxnet*`, `docker*`, `veth*`, `llw*`, `awdl*`, `anpi*`). Order Wi-Fi/Ethernet (`en*`) first. Unit-test the filter with fixture interface tables.
- Wiring: you may add the module's lines to `backend/src/server/app.ts` (wiring only).

**WEB-006 Web on real server + Playwright**
- Allowed: `web/**`, `harness/e2e/web/**`
- Scope: switch the dev proxy to the real backend; Playwright specs for G8 in `harness/e2e/web/**` (this card is also allowed there).
- Findings from the coordinator's live check at w2.4-green (real backend, no WS hub yet):
  1. The dashboard stays on "Loading devices…" until the WebSocket handshake completes, because the snapshot is only taken after `server:hello`. Load a REST snapshot immediately on page load. Keep the ADR-0004 order (subscribe, then snapshot) for every (re)connect. A blocked or failed WS must still show data, with the indicator saying "reconnecting".
  2. A newly created device keeps showing status "unknown" until realtime events arrive. Fine once BE-008 lands; the E2E test must assert it turns "online".
  3. The "Bring online" button appears for status "unknown". Offer it only when status is "offline".
- *(review)* "Connect a phone" panel: the `/server/info` URLs as QR codes (same URL-only `nexus://connect` link as BE-010, no token), rendered offline.
- *(review)* Send an `idempotencyKey` per user action (CCR-REV-001); reuse it only for automatic retries of that same attempt.
- *(review)* Forward compatibility, at the **parser** level: response parsing must accept a capability whose `type` this client doesn't know (map it to a client-side "unsupported" capability before strict validation) so the device list still loads and the UI actually reaches the "unsupported" control state. Test with `contracts/fixtures/forward/DeviceListResponse.unknown_capability.json`, through the real fetch/parse path, not only the component.
- Discovery scan sends body `{}`.

**AND-003 Android vs real server**
- Allowed: `android/core/**`, `android/app/**`
- Scope: `:core` integration test task (`./gradlew :core:integrationTest -PnexusUrl=…`) run by the harness; finish wiring the app; manual run on the emulator or a device if one is available.
- Missing screens versus web: discovery (scan, approve, reject), per-device command history, `server:status` display.
- Check that the OkHttp 15 s read timeout can't kill a healthy WebSocket between heartbeats (WS client without read timeout, or above 2× heartbeat).
- *(review, bug)* `RealtimeClient.networkLost()` parks the client in OFFLINE until `networkAvailable()`. When the phone hosts the hotspot with mobile data off, no default network comes back, so it never reconnects although the Mac is reachable. Treat ConnectivityManager as a hint only: keep reconnecting with backoff **capped at 30 s**, **only while the app is in the foreground** (ForegroundTracker stops all retries in background); reconnect at once on `networkAvailable()` or on return to foreground. `:core` tests with a fake scheduler.
- *(review)* `nexus://connect?url=…` deep link: URL only (ignore any other query parameter, never accept a token from a link); validate it is `http(s)://` with a host and port; pre-fill the setup screen. If a hub is already configured and the URL differs, show a confirmation ("Switch hub from A to B? You'll need to sign in again") before changing anything.
- *(review)* Tokens scoped per hub: store the Bearer token keyed by the normalised hub URL (scheme+host+port). Switching hubs never sends hub A's token to hub B; ApiClient/RealtimeClient only ever read the token for their own base URL. Test: switch A→B→A.
- *(review)* "Find hubs on this network": `NsdManager` discovery for `_nexus._tcp` with a short timeout (≈5 s, then stop discovery and show results or "none found"). Hold a `WifiManager.MulticastLock` only for the scan where needed, always released in `finally` (permission `CHANGE_WIFI_MULTICAST_STATE`).
- *(review)* Send an `idempotencyKey` per user action; reuse it only for automatic retries of that same attempt.
- *(review)* Forward compatibility at the **parser** level: Gson/DTO mapping must accept an unknown capability `type` (map to an "unsupported" capability) without failing the device-list response, so the UI reaches the "unsupported" control. Test with `contracts/fixtures/forward/DeviceListResponse.unknown_capability.json` through ApiClient + MockWebServer.

**HAR-002 Smoke WS + cross-client + offline scan**
- Allowed: `harness/src/**`, `harness/tests/**`, `harness/e2e/cross/**`, `harness/playwright.config.ts`
- Not allowed: harness/e2e/web (WEB-006) and any Android source (AND-003 provides the Gradle integrationTest task)
- Scope: add the WS steps to G7; the G9 cross-client runner (Playwright context + Gradle integration test against one server); offline-asset scanner; a guard that blocks non-loopback `net.connect` during the suites.
- The offline scan checks real resource loads (Playwright request log with the network blocked), not URL-like strings in bundles.
- *(review)* Smoke step: the same command with the same `idempotencyKey` twice → one execution.

**DOC-001 Docs**
- Allowed: `docs/{ARCHITECTURE,API_GUIDE,DATABASE_SCHEMA,SETUP_MAC,SETUP_WEB,SETUP_ANDROID,ADAPTER_GUIDE,TROUBLESHOOTING}.md`, `docs/guides/**`, `README.md`
- Scope: covers WBS 7.1 and 7.2: setup guides for Mac server, web and Android, adapter developer guide, troubleshooting (firewall, hotspot isolation, IP changes).
- *(review)* Troubleshooting: `adb reverse tcp:3000 tcp:3000` as the USB fallback when the network isolates clients; phone-as-hotspot vs Mac-on-phone-hotspot; the QR/`nexus://` pairing flow. State that Docker is for CI and future Linux/Raspberry Pi only, never the macOS runtime (its VM network breaks mDNS and LAN binding).

### Wave 4 — Hardening

**W4 carry-over from Wave 3 (coordinator, before the Wave 4 agents start)** — findings from DOC-001, WEB-006, AND-003:
- `pnpm dev` runs in `backend/` and uses `backend/data/`, while `pnpm start`/`pnpm nexus` use `./data`; make them share one data dir.
- `.env` is never loaded although `.env.example` says to copy it; load it (e.g. `node --env-file-if-exists`) or change the instructions. Add the missing keys to `.env.example`: `NEXUS_WEB_DIST`, `NEXUS_BOOTSTRAP_USER`/`_PASSWORD`, `NEXUS_ADMIN_PASSWORD`, `NEXUS_DEV_BACKEND`.
- **Mac Internet Sharing:** phones joining the Mac's own hotspot are on `bridge100`, which BE-010's filter drops, so the printout, `/server/info`, QR codes and `/connect` omit the only usable address. Distinguish Internet Sharing's bridge from VM bridges (or list bridge addresses last, labelled); check in NET-002.
- Adapter-reported values are not validated against the device's capabilities (owner decision); `getState`/`getCapabilities` on adapters are never called.
- A non-numeric `NEXUS_SIM_SEED` silently becomes seed 0; reject it.
- `doctor.sh` fails for server-only users without the Android SDK, adb or gitleaks: make those checks warn unless Android/dev work is requested.
- AGENT_GUIDELINES: stop test hubs by PID only, never by a `pkill -f` pattern (it killed another agent's hub).
- Optional CCR-BE-008-1: a `session.revoked` bus event so logout closes sockets at once instead of within one heartbeat.
- Timing tests (`[NFR-PERF-01]` SQLite list, `[NFR-PERF-02]` WS propagation) now take the best of several samples; TST-002 owns real performance budgets on a quiet machine.

**TST-001 Chaos**
- Allowed: `harness/src/chaos/**`, `harness/tests/chaos/**`, `harness/e2e/chaos/**`, `harness/src/server.ts`, `harness/src/e2e-setup.ts`, `backend/tests/integration/chaos/**`, `android/core/src/integrationTest/**`
- Scope: a harness TCP proxy that drops, stalls and resets connections; the server killed mid-command (on restart, commands still `pending` become `failed` with `INTERNAL`, which needs a BE-006 follow-up if missing); Wi-Fi-flap simulation for the clients.
- From Wave 3: a restart hook in `harness/src/e2e-setup.ts` so a G8 spec can restart the hub and assert the web reconnects (WEB-006 could not cover this); Android against a real hub restart (new bootId) and a 1001 shutdown (AND-003 only tested these against MockWebServer); the clean stop of an AND-003 integration hub mid-run is explained: DOC-001 ran a broad `pkill -f backend/dist/index.js` (one-off; agents must stop their own hub by PID, now in AGENT_GUIDELINES follow-up below).

**TST-002 Load**
- Allowed: `harness/src/load/**`, `harness/tests/load/**`
- Scope: 20 WS clients + autocannon at 50 rps on REST; checks NFR-PERF-01/02/03. Record the numbers in the ledger note; the coordinator copies them into STABILITY_LOG.

**TST-003 Security**
- Allowed: `harness/src/security/**`, `harness/tests/security/**`, `backend/tests/integration/security/**`
- Scope: unauthenticated route sweep extended to WS; fuzzing of every request body with fast-check from the zod schemas; oversized payloads; path traversal on static hosting; exposure check (default bind is loopback-only).

Wave 4 shared rules: TST-001/002/003 run in parallel. Each owns only its own `harness/src/<area>/**` and `harness/tests/<area>/**`; only TST-001 may edit `harness/src/server.ts` and `e2e-setup.ts`, and only by adding to them. Nobody edits `harness/package.json`, `scripts/` or backend/web/android sources: list needed scripts in the ledger note, and report backend bugs as findings (the coordinator fixes them). Never use port 3000 or the repo's `data/`: the owner runs a hub there.

**TST-004 Trace** (coordinator)
- Scope: G11 at 100% for MVP FRs, NFRs and AC1–15 (manual network items point to NET-003) → **M5**.

### Wave 5A — Accounts (owner request during Wave 5; ADR-0008)

The owner opened the dashboard in LAN mode and could not get in: only the CLI could create the first account. Owner decisions: first-run setup + invite codes (not open sign-up); account & sessions page; user management; visible sync status + resync; the same on Android. The backend, contract 1.2.0, migration 0002, Android DTOs and web API client methods are done (ACC-001, `w5a-base`); the cards below are the UI.

Shared rules for WEB-007 and AND-004:
- Behaviour is defined by ADR-0008 and `docs/API_GUIDE.md`; read `backend/src/modules/auth/accounts.ts` for exact errors. Clients never re-implement server rules (password length, last-admin, invite validity): show the server's error message.
- Invite and setup codes are typed (format `XXXXX-XXXXX`, accept lower case and no dash), never taken from a URL, QR code or `nexus://` link, never logged, never stored. Show a created invite code once with a copy button and the hub URL(s) from `/server/info` next to it.
- Admin-only UI is shown only to `role === 'admin'`; a member who reaches it anyway sees the 403 message.
- Sync status (ADR-0008 "Sync status"): one indicator with Live (+ "synced HH:MM:SS"), Reconnecting (attempt, next retry; data marked stale after 10 s), Offline, a short "Resynced: server restarted / missed updates" notice after a bootId change or seq gap, and **Resync now** (reconnect + subscribe + snapshot). Close 4001 returns to sign-in with the reason.
- Never use port 3000 or the repo's `data/` (the owner runs a hub there); stop only processes you started, by PID.

**WEB-007 Web accounts UI**
- Allowed: `web/**`, `harness/e2e/web/**`
- Scope: first-run setup page (shown when `GET /auth/setup` says `needsSetup`; setup-code field when `codeRequired`); "Create an account with an invite code" from the sign-in page; Account page (role, change password, sessions list with "this browser", sign out one / all others, sign out); Admin › Users (list, create, change role, reset password, delete, with confirmations) and Admin › Invites (create with role + expiry, code shown once with copy + hub URLs, list with status, revoke); nav shows Admin only to admins; the sync status indicator and Resync now; 4001 handling.
- Tests: component/unit tests with MSW for every screen and error path (409 last admin, 403 member, 403 invalid invite, 429), the sync-status state machine with fake timers. Playwright specs in `harness/e2e/web/**`: first-run setup on a fresh hub (start your own hub with an empty temp data dir and no bootstrap user via `harness/src/server.ts`), admin creates an invite, a second browser context signs up with it and sees no Admin menu, admin resets that user's password and the member is signed out, account page signs out another session, sync status goes Reconnecting → Live after a hub restart and Resync now works.

**AND-004 Android accounts UI**
- Allowed: `android/core/**`, `android/app/**`
- Scope: `:core` ApiClient methods for the 15 operations (DTOs exist in `com.nexus.core.dto`); first-run setup screen after choosing a hub (when `needsSetup`; code field when `codeRequired` — from a phone it always is); "Create an account with an invite code" from sign-in; Account screen (change password, sessions with "this phone", sign out one / all others, sign out); Admin screens for users and invites (admin only); a sync status banner with Live / Reconnecting / Offline / Resynced and Resync now; 4001 → sign-in with the reason.
- Tests: `:core` unit tests (MockWebServer) for every new call and error; Robolectric for the screens and the banner state machine; `:core:integrationTest` against a real fresh hub: setup with the printed code (read it from the hub's stdout in the test driver or pass it as `-PnexusSetupCode`), invite, register, member 403 on admin calls, password reset ends the member's session (realtime closes 4001).

**UI-001 Frontend overhaul** — requirements: FR-UI-01/03/04/05/07, FR-RT-03/04/05, FR-LOG-04, ADR-0004, ADR-0008, ADR-0009. Architecture: `docs/FRONTEND_ARCHITECTURE.md`; migration map: `docs/plans/FRONTEND_OVERHAUL.md`.
- Allowed: `web/**`, `harness/e2e/web/**`, `docs/plans/FRONTEND_OVERHAUL.md` (UI-001 implementation scope). The coordinator owns docs/architecture and shared plan/ledger/ADR edits.
- Dependencies: WEB-007 / `w5a-green`; no package changes. Anime.js v4 is already in the approved lockfile. Any additional package requires a separate coordinator-approved CCR.
- Acceptance: every existing route in the frontend screen map follows the visual brief and section interaction blueprint in `docs/FRONTEND_ARCHITECTURE.md` in light/dark themes; responsive shell and mobile navigation work at narrow widths; admin-only navigation and all auth/command/realtime behaviors remain intact; status text and keyboard focus remain accessible; motion respects reduced-motion and does not hide unmounted/failed-JS content; local-only assets pass offline scan; no fabricated telemetry, backend capability, or new contract behavior; existing web unit/component and real-server Playwright checks pass.
- Checks: `pnpm --filter @nexus/web typecheck`, `pnpm --filter @nexus/web test`, `pnpm --filter @nexus/web build`, and `scripts/verify.sh --scope web --level full`.
- Completed implementation: `ui-green`; follow-up work must start from the current route/source/tests and use a new task card when scope differs.

### Wave 5B — UI-002 "Lumen Field" (owner request; ADR-0010)

The full design and every card's files, steps and acceptance checks are in [`docs/design/AIROID_DESIGN.md`](design/AIROID_DESIGN.md) §14. The "Allowed:" globs per card are listed there under "Own:"; check-scope uses the copies below.

**UI2-01 Foundations**
- Allowed: `web/src/styles/**`, `web/src/main.tsx`, `web/src/styles.css`, `web/src/lib/motionTokens.ts`, `web/src/lib/theme.tsx`, `web/src/lib/themeCore.ts`, `web/src/app/AppProviders.tsx`, `web/tests/unit/contrast.test.ts`, `web/tests/unit/theme*.test.ts`

**UI2-02 The Field**
- Allowed: `web/src/components/ambient/**`, `web/src/App.tsx`, `web/tests/unit/motes.test.ts`, `web/tests/ui/ambient.test.tsx`

**UI2-03 The Iris**
- Allowed: `web/src/components/brand/**`, `web/public/**`, `web/index.html`, `web/src/components/PasswordFields.tsx`, `web/tests/ui/iris.test.tsx`, `web/tests/unit/irisState.test.ts`

**UI2-04 Shell**
- Allowed: `web/src/components/shell/**`, `web/src/components/Layout.tsx`, `web/src/components/ConnectionIndicator.tsx`, `web/src/components/widgets/CommandPalette.tsx`, `web/src/app/AppRoutes.tsx`, `web/tests/ui/shell*.test.tsx`, `web/tests/ui/layout*.test.tsx`

**UI2-05 Device Objects**
- Allowed: `web/src/components/objects/**`, `web/src/pages/DesignGalleryPage.tsx`, `web/tests/ui/objects.test.tsx`, `web/tests/unit/describe.test.ts`, `web/tests/unit/objectMath.test.ts`

**UI2-06 Stage → Dock → Focus + Pulse**
- Allowed: `web/src/components/overview/**`, `web/src/components/ambient/PulseLayer.tsx`, `web/src/components/ambient/pulseBus.ts`, `web/src/pages/DashboardPage.tsx`, `web/src/app/useCapabilityCommand.ts`, `web/src/components/shell/Brand.tsx`, `web/src/components/brand/Iris.tsx`, `web/src/components/brand/IrisHost.tsx`, `web/src/App.tsx`, `web/tests/ui/overview*.test.tsx`, `web/tests/ui/iris*.test.tsx`, `harness/e2e/web/overview-stage.spec.ts`
- Iris host rule (designer, 2026-12-25): exactly one Iris with `layoutId="iris"` is mounted at a time. On Overview the Iris lives in the Stage (lg) and Dock (sm) and the Rail brand shows the wordmark only; on every other route the Rail brand shows Iris `sm`. Navigating to/from Overview therefore flies the Iris between Rail and Stage.

**UI2-07 Charts**
- Allowed: `web/src/components/charts/**`, `web/tests/unit/aggregate.test.ts`, `web/tests/unit/liveBuffer.test.ts`, `web/tests/ui/charts.test.tsx`

**UI2-08a Page pass A**
- Allowed: `web/src/components/shell/**`, `web/src/components/brand/Wordmark.tsx`, `web/src/components/brand/brand.css`, `web/src/app/AppRoutes.tsx`, `web/src/pages/LoginPage.tsx`, `web/src/pages/RegisterPage.tsx`, `web/src/pages/SetupPage.tsx`, `web/src/pages/NotFoundPage.tsx`, `web/src/pages/DeviceDetailPage.tsx`, `web/src/pages/EditDevicePage.tsx`, `web/src/pages/DashboardPage.tsx`, `web/src/components/AuthFrame.tsx`, `web/src/components/DeviceCard.tsx`, `web/src/components/CapabilityControl.tsx`, `web/src/components/CommandHistory.tsx`, `web/src/components/MetadataEditor.tsx`, `web/src/components/overview/**`, `web/src/components/widgets/**`, `web/src/styles.css`, `web/src/styles/pages-a.css`, `web/tests/ui/**`, `web/tests/unit/**`, `harness/e2e/web/devices.spec.ts`, `harness/e2e/web/events.spec.ts`, `harness/e2e/web/accounts.spec.ts`, `harness/e2e/web/realtime.spec.ts`, `harness/e2e/web/overview-stage.spec.ts`, `harness/e2e/web/auth.spec.ts`

**UI2-08b Page pass B**
- Allowed: `web/src/pages/EventsPage.tsx`, `web/src/pages/GroupsPage.tsx`, `web/src/pages/ConnectPage.tsx`, `web/src/pages/AddDevicePage.tsx`, `web/src/pages/AccountPage.tsx`, `web/src/pages/AdminUsersPage.tsx`, `web/src/pages/AdminInvitesPage.tsx`, `web/src/components/QrCode.tsx`, `web/src/components/GroupPicker.tsx`, `web/src/components/ConfirmDialog.tsx`, `web/src/components/ToastViewport.tsx`, `web/src/components/FormError.tsx`, `web/src/components/PasswordFields.tsx`, `web/src/components/Forbidden.tsx`, `web/src/components/OverviewPanels.tsx`, `web/src/components/states/**`, `web/src/styles/pages-b.css`, `web/tests/ui/pagesB*.test.tsx`, `web/tests/ui/states*.test.tsx`, `harness/e2e/web/pagesB*.spec.ts`, `harness/e2e/web/connect.spec.ts`, `harness/e2e/web/groups.spec.ts`

**UI2-09 QA**
- Allowed: `web/tests/**`, `harness/e2e/web/**`, `web/src/**`

### Wave 5C — Exclusive groups, group actions, the activity journey (owner request; ADR-0011)

Design: [`docs/design/AIROID_DESIGN.md`](design/AIROID_DESIGN.md) §18. Foundation (contract 1.3.0, backend, migration 0003, web API client `executeGroupCommand`) is on `integration/wave-5c` at `1996e5c` (coordinator). Shared rules for every card: no package changes; CSP as in ADR-0006 (no inline style attributes in HTML, no eval, ECharts canvas tooltips only); one animation owner per element (§7); reduced motion respected; only real data; keep existing behaviour and tests green. Touch existing test files outside your Allowed list only to fix a selector your change broke, and say so in the handback.

**UI3-01 Groups: single-group picker, move confirmation, group panels and actions**
- Allowed: `web/src/components/groups/**`, `web/src/components/GroupPicker.tsx`, `web/src/pages/GroupsPage.tsx`, `web/src/pages/AddDevicePage.tsx`, `web/src/pages/EditDevicePage.tsx`, `web/src/styles/groups.css`, `web/tests/ui/groups*.test.tsx`, `web/tests/ui/groupPicker*.test.tsx`, `web/tests/unit/group*.test.ts`, `harness/e2e/web/groups*.spec.ts`
- Shared API it must export first (UI3-02 consumes it): `components/groups/useGroupCommand.ts` → `useGroupCommand(groupId)` returning `{ run(capability, value), pending, items: GroupMemberResult[], summary }` where each member result follows its own command to its final status (via the existing command result path, as single-device commands do); `components/groups/GroupActions.tsx` → `<GroupActions group members compact? />` (All on / All off, a slider per shared numeric capability, shared enums; §18.3 preview line and >5-device confirmation); `components/groups/GroupResults.tsx` (per-member live results + summary line); `components/groups/MoveConfirm.tsx` + `useMoveConfirm()` ("Move **X** from **A** to **B**?").
- Scope: §18.3, §18.4; Groups page shows each group as its own panel (members as `card` Objects, status summary, GroupActions, GroupResults) plus an "Ungrouped" panel; member editor tags devices already in another group and confirms moves; Add/Edit device pickers single choice with "No group" and move confirmation.

**UI3-02 Overview: one cluster per group, grouped Dock, group Focus**
- Allowed: `web/src/components/overview/**`, `web/src/pages/DashboardPage.tsx`, `web/src/styles/pages-a.css`, `web/tests/ui/overview*.test.tsx`, `web/tests/unit/stage*.test.ts`, `web/tests/unit/cluster*.test.ts`, `harness/e2e/web/overview-stage.spec.ts`, `harness/e2e/web/overview-groups.spec.ts`
- Scope: §18.1 (clusters + the compaction table, recomputed on resize/group change; scroll-compaction per cluster), the grouped Dock with collapsible group chips, §18.2 group mode of the Focus sheet (`?focus=group:<id>`). Group actions come from UI3-01's `components/groups/**` — build layout first; the coordinator tells you when UI3-01 has landed on the integration branch, then merge it and wire `GroupActions`/`GroupResults` into cluster headers and the group Focus sheet.

**UI3-03 The activity journey + Events follow groups**
- Allowed: `web/src/components/journey/**`, `web/src/components/OverviewPanels.tsx`, `web/src/pages/EventsPage.tsx`, `web/src/components/charts/EventsOverTime.tsx`, `web/src/components/charts/useRecentEvents.ts`, `web/src/lib/format.ts`, `web/src/styles/journey.css`, `web/src/styles/pages-b.css`, `web/tests/ui/journey*.test.tsx`, `web/tests/ui/events*.test.tsx`, `web/tests/unit/journey*.test.ts`, `web/tests/unit/format*.test.ts`, `harness/e2e/web/events.spec.ts`, `harness/e2e/web/journey.spec.ts`
- Scope: §18.5 (journey with lanes per current group, live in-frame entry, auto-compact trail and summary pill, a11y list + throttled live region) replacing the body of `RecentActivity` (keep the export) and heading the Activity page; §18.6 (Group filter sent as `groupId`, Ungrouped client-side, chart "By type / By group", group tag per row); `device.moved` described with group names when known.

**AND-005 Android: exclusive groups and group actions**
- Allowed: `android/core/**`, `android/app/**`
- Scope: `:core` DTOs/ApiClient for contract 1.3.0 (`executeGroupCommand`, `GroupCommandResponse`, `groupId` on events, `device.moved` text); device group choice becomes single choice with "No group" and a move confirmation dialog; Groups screen: per group actions (All on / All off, brightness for every light) with per-member results that update as each member's command finishes; events list shows "moved between groups". Tests: `:core` MockWebServer for the new call and errors; Robolectric for the picker, move dialog and group actions; `:core:integrationTest` against a real fresh hub (move + group command).

**Wave 5C status (2026-12-25):** UI3-01, UI3-02, UI3-03 and AND-005 merged into `integration/wave-5c`; coordinator QA fixes (grid cluster slots, Groups panel order) in `2526718`; full gate green (`reports/verify-20261225T141714Z.json`); tagged `w5c-green`. Follow-ups: web group results have no polling fallback while the WebSocket is down; Android Events has no group filter UI and `GroupRun.summary()` is not localized; journey lanes are sparse on a shared axis.

### Wave 5D — Drag-and-drop group membership (owner request; ADR-0012)

Design: [`docs/design/AIROID_DESIGN.md`](design/AIROID_DESIGN.md) §19; API: ADR-0012. Base: `integration/wave-5d`. The shared rules from Wave 5C apply:
- no package changes;
- the CSP of ADR-0006;
- one animation owner per element;
- reduced motion respected;
- only real data;
- existing behaviour and tests stay green;
- existing test files outside your Allowed list may be touched only to fix a selector your change broke, and the handback must list each one.

Order: BE-011 lands first (contract + server + client plumbing). UI4-01 and AND-006 start at the same time against ADR-0012 and merge the integration branch once the coordinator says BE-011 has landed. UI4-02 starts when UI4-01's engine has landed.

**BE-011 Membership routes (contract 1.4.0)**
- Allowed: `contracts/**`, `backend/**`, `harness/src/**`, `harness/tests/**`, `web/src/api/client.ts`, `web/tests/mocks/**`, `web/tests/unit/apiClient.test.ts`, `android/core/src/main/java/com/nexus/core/dto/**`, `android/core/src/test/java/com/nexus/core/ContractFixturesTest.java`, `docs/API_SPECIFICATION.md`
- Scope: everything in ADR-0012's API table.
  - Contract: `AddGroupMembersRequest`, `GroupMemberParams`, `MovedDevice`, `GroupMembershipChange`, routes `addGroupMembers` and `removeGroupMember`, version 1.4.0, the lock, and valid/invalid fixtures.
  - Backend: both repositories (memory + SQLite) with the side effects listed in ADR-0012.
  - Tests: unit + integration on the real composition root (add/move/no-op/unknown ids/remove/404/concurrent adds into the same group keep both); the harness security sweep and fuzzing pass, including the two-parameter path.
  - Clients: web API client methods and MSW handlers; Android DTOs registered in `ContractFixturesTest`, so `:core:test` stays green.

**UI4-01 Web drag-and-drop engine + Groups board**
- Allowed: `web/src/components/dnd/**`, `web/src/components/groups/**`, `web/src/pages/GroupsPage.tsx`, `web/src/styles/groups.css`, `web/src/styles/dnd.css`, `web/src/lib/toasts.ts`, `web/src/components/ToastViewport.tsx`, `web/tests/ui/groups*.test.tsx`, `web/tests/ui/dnd*.test.tsx`, `web/tests/ui/toast*.test.tsx`, `web/tests/unit/dnd*.test.ts`, `web/tests/unit/group*.test.ts`, `web/tests/unit/toast*.test.ts`, `harness/e2e/web/groups*.spec.ts`, `harness/e2e/web/dnd*.spec.ts`
- Scope: §19.1–§19.3.
  - First, a reusable engine in `components/dnd/` that UI4-02 will consume, committed on its own: `DndProvider`, `useDraggable`, `useDropZone`, and a keyboard + live-region controller (pointer events; mouse, touch and pen; auto-scroll; multi-item payloads).
  - A `components/groups/useMembershipMoves.ts` hook: optimistic move with rollback, using `addGroupMembers` / `removeGroupMember` / `createGroup`, plus Undo.
  - Toast actions (Undo) in `lib/toasts.ts` and `ToastViewport`.
  - The Groups board itself: zones, Ungrouped tray, New group zone, multi-select, "Move to…" menu.

**UI4-02 Overview Arrange mode**
- Allowed: `web/src/components/overview/**`, `web/src/pages/DashboardPage.tsx`, `web/src/styles/pages-a.css`, `web/tests/ui/overview*.test.tsx`, `web/tests/unit/cluster*.test.ts`, `harness/e2e/web/overview-arrange.spec.ts`, `harness/e2e/web/overview-stage.spec.ts`, `harness/e2e/web/overview-groups.spec.ts`
- Scope: §19.4, using UI4-01's `components/dnd/**` and `useMembershipMoves` (read-only).

**AND-006 Android drag-and-drop membership**
- Allowed: `android/core/**`, `android/app/**`
- Scope: §19.5.
  - `ApiClient.addGroupMembers` / `removeGroupMember` (the DTOs come from BE-011).
  - The Groups screen: long-press drag of member chips between group sections, Ungrouped and New group (name dialog), with an Undo Snackbar.
  - Accessibility actions on each chip: "Move to …", "Remove from group" and "Move to new group…".
  - Tests: MockWebServer, Robolectric (drop handling, Undo, accessibility actions), and `:core:integrationTest` against a real hub.

**Wave 5D status (2026-12-26):** BE-011, UI4-01, AND-006 and UI4-02 merged into `integration/wave-5d`. Coordinator fixes: Undo of a "New group" drop deletes the created group (`eb20bb1`); `useDndController` exported (`d208af7`); dialogs return focus to a disabled opener (`688b454`, an intermittent UI2-09 failure that also occurs on w5c-green); empty-group wording (`f5705ad`). Full gate green (`reports/verify-20261226T034029Z.json`). Browser QA on a seeded hub: mouse drag between zones, Undo, an Arrange-mode drag, and a keyboard move with announcements. Tagged `w5d-green`. Follow-ups:
- drag feel and touch long-press are untested on a phone or touch device;
- Android exposes about 32 accessibility actions per chip;
- the Stage has no landing-spot preview.

### Wave 5E — Landing preview and effects pass (owner request)

Design: `docs/design/AIROID_DESIGN.md` §20; upstream sources: `docs/design/references/magic-ui-effects.md`. Base: `integration/wave-5e`. Wave 5C/5D shared rules apply. In particular:
- no package changes, so no Tailwind, shadcn, lucide or clsx;
- the CSP of ADR-0006;
- reduced motion and Calm field respected;
- only real data;
- one animation owner per element.

**UI5-01 Landing-spot preview on the Overview Stage**
- Allowed: `web/src/components/overview/**`, `web/tests/ui/overview*.test.tsx`, `web/tests/unit/cluster*.test.ts`, `harness/e2e/web/overview-arrange.spec.ts`
- Scope: §20.1.

**UI5-02 Effects primitives and their use across the app**
- Allowed: `web/src/components/ui/**`, `web/src/styles/**`, `web/src/styles.css`, `web/src/pages/**`, `web/src/components/**`, `web/src/app/**`, `web/src/lib/**`, `web/tests/**`, `harness/e2e/web/**`
- Scope: §20.2–§20.6.
  - First, the primitives in `components/ui/` with `/design` gallery sections and unit/UI tests, committed on their own.
  - Then they are applied across the app: NavButton for navigation, RippleLink and the global link style, Warp on load and fresh activity, Border Beam for drop targets, running group actions and pending commands, Ripple rings for waiting and empty states.
  - **`components/overview/**` is owned by UI5-01 until the coordinator says it has landed.** Then merge the integration branch and do the Overview parts: the Stage warp is the page-load warp, which is app-level, so only the clusters' Border Beam and the empty-state rings remain.

**Wave 5E status (2026-12-26):** UI5-01 (landing-spot preview) and UI5-02 (effects primitives in `web/src/components/ui/` and their use across the app) are merged into `integration/wave-5e`. Full gate green (`reports/verify-20261226T045354Z.json`).

Browser QA on a seeded hub covered:
- rings on sign-in;
- the page-load warp, which unmounts after its burst;
- a contained journey warp and the cluster Border Beam during a group action;
- the NavButton hover;
- no blue links on the Groups board.

Tagged `w5e-green`.

Follow-ups:
- lazy route chunks have no error boundary, so a chunk failing to load while the hub is down blanks the app (found by UI5-02);
- warp frame cost is not measured by the perf spec.

### Wave 5F — Sliders and lazy-chunk resilience (owner request)

Design: `docs/design/AIROID_DESIGN.md` §21. Base: `integration/wave-5f`. Shared rules from Waves 5C–5E apply:
- no package changes;
- the CSP of ADR-0006;
- reduced motion respected;
- one animation owner per element;
- only real data.

**UI6-01 Slide-to-confirm and value sliders**
- Allowed: `web/src/components/ui/**`, `web/src/components/widgets/**`, `web/src/components/CapabilityControl.tsx`, `web/src/components/ConfirmDialog.tsx`, `web/src/components/groups/**`, `web/src/pages/**`, `web/src/styles/**`, `web/src/styles.css`, `web/tests/**`, `harness/e2e/web/**`
- Scope: §21.1–§21.3.

**UI6-02 Error boundaries for lazy chunks**
- Allowed: `web/src/app/**`, `web/src/components/states/**`, `web/src/components/ErrorBoundary*.tsx`, `web/src/lib/lazy*.ts`, `web/src/components/charts/EChart*.tsx`, `web/tests/ui/lazy*.test.tsx`, `web/tests/ui/errorBoundary*.test.tsx`, `web/tests/unit/lazy*.test.ts`, `harness/e2e/web/lazy*.spec.ts`
- Scope: an app-level and a route-level error boundary for every `lazy()` / dynamic `import()`.
  - A failed load shows an inline error in the design system, with a "Try again" that retries the import, and keeps the shell (rail, status capsule) usable.
  - It retries automatically once when the hub connection comes back.
  - Tests: a UI test where the import rejects and then succeeds; e2e: stop the hub, navigate to a lazy route, see the inline error, restart the hub, and the route recovers.

### Wave 5G — Device management UX (owner request 2026-12-26)

Base: `integration/wave-5f`. Three cards run in parallel. Shared rules from Waves 5C–5F apply:
- no package changes;
- the CSP of ADR-0006;
- reduced motion respected;
- one animation owner per element;
- every control works by keyboard and is announced to screen readers.

`DeviceCard.tsx`, `overview/StageSlot.tsx` and `groups/MemberChip.tsx` are **shared** by UI7-01 and UI7-03. Keep edits to them small and local (a slot or prop for the toggle; data attributes or a wrapper hook for selection); the coordinator resolves overlaps at merge. UI6-01 (sliders, slide-to-confirm in `ConfirmDialog`) is still being merged, so use `ConfirmDialog` as it is.

**UI7-01 Rename, add devices to a group, keyboard selection and Delete**
- Allowed: `web/src/components/overview/**` except `ExplorerFilters.tsx` and `explorerFilter.ts`, `web/src/components/groups/**`, `web/src/components/DeviceCard.tsx`, `web/src/pages/DeviceDetailPage.tsx`, `web/src/pages/GroupsPage.tsx`, `web/src/app/**`, `web/src/lib/**`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`
- Scope:
  - **Rename anywhere.** Inline rename (click the name or press F2: an input in place; Enter saves via `PATCH /devices/:id`; Escape cancels; validation as the contract requires) on the device page header, the Focus sheet, Groups board chips (also in the chip's "…" menu as "Rename") and Overview Objects (in their Focus sheet).
  - **"Add devices" inside a group.** A button in each group zone header (Groups board) and in the group Focus sheet opens a picker: search, a checkbox list of every other device with its current group ("in Kitchen"), and "Add N devices", which calls `addGroupMembers`. Undo comes from the existing toast; moves out of other groups are allowed, as with Move to….
  - **Keyboard selection and Delete.** Click, Shift-click, Cmd/Ctrl-click and arrow keys select devices on the Groups board, the explorer device grid and the Overview Stage in Arrange mode. Shortcuts:
    - Delete or Backspace: a confirm dialog "Delete N devices?" (`deleteDevice` for each, with per-device results);
    - F2: rename (one device);
    - Escape: clear the selection;
    - Cmd/Ctrl+A: select all in the current zone;
    - Enter: open the device.

    The selection is visible: focus ring plus a check. A polite live region announces "3 devices selected". Shortcuts never fire while typing in a field. A `?` overlay lists the shortcuts.

**UI7-02 Device-type dropdown and "Unknown device" with your own features**
- Allowed: `web/src/pages/AddDevicePage.tsx`, `web/src/pages/DashboardPage.tsx`, `web/src/components/overview/ExplorerFilters.tsx`, `web/src/components/overview/explorerFilter.ts`, `web/src/lib/profiles.ts`, `web/src/lib/format.ts`, `web/src/components/capabilities/**`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`, plus `backend/src/adapters/simulator/**` and `backend/tests/**` only if the simulator cannot already run arbitrary capabilities
- Scope:
  - **Explorer dropdown.** A "Show" dropdown (a custom listbox in the design system, keyboard accessible) grouping devices by category, with counts: All, Lights, Plugs and switches, Sensors, Thermostats, Speakers, Unknown devices (type `generic` or unknown). It filters and groups the explorer, and is remembered in the URL (`?show=sensors`).
  - **Add device by type.** The type picker becomes the same grouped dropdown, with "Unknown device" last.
  - **Unknown device features.** Choosing "Unknown device" opens an **Add features** builder. Each row has:
    - a name;
    - a kind: on/off (boolean), number (min, max, step, unit), choice (options) or text;
    - read-only or controllable.

    Add, remove and reorder rows; validate against the contract's `Capability` schema; live preview of the resulting Object.
  - The device registers with `type: 'generic'` and those capabilities on the simulator connection (check that the simulator can serve arbitrary capabilities; extend it minimally if not).

**UI7-03 Per-device power switch**
- Allowed: `web/src/components/ui/**`, `web/src/components/DeviceCard.tsx`, `web/src/components/overview/StageSlot.tsx`, `web/src/components/overview/Stage.tsx`, `web/src/components/overview/FocusSheet.tsx`, `web/src/components/overview/GroupFocus.tsx`, `web/src/components/groups/MemberChip.tsx`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`
- Scope:
  - **What it looks like.** `ui/PowerToggle.tsx`: a small round switch (28 px, a 36 px hit area) for every device with a writable `power` capability. When on it is solid `--phosphor` (green) with a soft glow; when off it is faded (`--fog` at 40 %, outline only). A pending command shows a pulsing ring. An error flashes once and keeps the old state.
  - **Behaviour.** Click or Space/Enter sends a `set power` command through the existing command path (the same Pulse and pending ghost as the Objects). It has `role="switch"` with `aria-checked` and the label "Power, Hall light".
  - **Where.**
    - under each Object on the Overview Stage, beside the name (not in Arrange mode);
    - on explorer device cards;
    - on Groups board chips;
    - in the device and group Focus sheets;
    - devices without `power` show nothing.
  - With reduced motion, no glow animation.
### Wave 6 — Real devices over UDP plus relay, admin-created accounts with email and Google, user groups (owner decisions 2026-12-26)

Decisions: ADR-0013 (NXU/1 protocol and NXR/1 relay), ADR-0014 (accounts, SMTP, Google OIDC), ADR-0015 (user groups and access). Proposal and discussion: `docs/plans/WAVE6_PROPOSAL.md`. Base: `integration/wave-6`.

Owner-approved new packages:
- `nodemailer`;
- `jose`;
- Android `androidx.credentials` + `com.google.android.libraries.identity.googleid`.

No other new packages.

Every card follows the shared rules:
- contracts first (ADR-0002);
- security tests for every new route;
- secrets only in env, never logged;
- never port 3000 or the repo's `data/`.

Contract versions:
- 1.5.0 is additive: new account, Google, UDP and user-group routes; invite codes still work.
- 2.0.0 removes invite codes (card AUTH-RM), once web and Android no longer use them.

Phases:
- **1:** PROTO-001, BE-013.
- **2:** BE-012, RELAY-001 and SDK-001 (after PROTO-001); WEB-008, AND-007 and BE-014 (after BE-013).
- **3:** WEB-009, AND-008, AUTH-RM, QA-002.

**PROTO-001 Shared UDP protocol package**
- Allowed: `packages/udp-protocol/**`, `pnpm-workspace.yaml`, `scripts/verify.sh`, `tsconfig*.json`, `package.json`, `pnpm-lock.yaml` (workspace entry only)
- Scope:
  - `@nexus/udp-protocol` implements ADR-0013 exactly: codec, cookie, handshake state machines (device and hub side), HKDF key schedule, AEAD seal/open, replay window, the NXR/1 envelope, message schemas, and size limits.
  - It exports `test-vectors.json`, generated by a script and checked in CI.
  - 100 % branch coverage on the crypto and parser paths, and fuzzing of the parser.
  - Wired into `verify.sh`.

**BE-013 Accounts: email invitations, account states, SMTP, Google OIDC (contract 1.5.0, additive)**
- Allowed: `contracts/**`, `backend/**`, `harness/src/**`, `harness/tests/**`, `web/src/api/client.ts`, `web/tests/mocks/**`, `web/tests/unit/apiClient.test.ts`, `android/core/src/main/java/com/nexus/core/dto/**`, `android/core/src/test/java/com/nexus/core/ContractFixturesTest.java`, `docs/API_SPECIFICATION.md`, `backend/package.json`, `pnpm-lock.yaml`
- Scope: ADR-0014.
  - Account states, invitations and join, plus disable/enable and the emailed password reset.
  - Mail transports `smtp`, `file` and `none`, using `nodemailer`.
  - Google: ID-token verification with `jose`, the web redirect flow with PKCE, and the Android token route, with the test issuer allowed only in test mode.
  - Migration 0004.
  - Keep invite codes working.
  - Tests: unit + integration with the file transport and the local OIDC issuer, the security sweep, and checks that secrets are never logged.

**BE-012 UDP adapter, provisioning, relay client (contract 1.5.0 part)**
- Allowed: `contracts/**`, `backend/**`, `harness/src/**`, `harness/tests/**`, `web/src/api/client.ts`, `web/tests/mocks/**`, `web/tests/unit/apiClient.test.ts`, `android/core/src/main/java/com/nexus/core/dto/**`, `android/core/src/test/java/com/nexus/core/ContractFixturesTest.java`, `docs/API_SPECIFICATION.md`
- Scope: ADR-0013 "Provisioning and hub integration".
  - A `udp` adapter on `@nexus/udp-protocol` with a direct listener and a relay client.
  - Keys encrypted at rest.
  - Provision, rotate and revoke routes.
  - Discovery hookup, and command retransmits that keep ADR-0005 semantics.
  - Tests: integration with the Node reference device from SDK-001, or an in-test device built on the package, both directly and through a local relay; chaos with 20 % packet loss; datagram fuzzing.

**RELAY-001 Relay service**
- Allowed: `relay/**`, `pnpm-workspace.yaml`, `scripts/verify.sh`, `pnpm-lock.yaml` (workspace entry only)
- Scope:
  - The NXR/1 relay from ADR-0013, with hub registration by HMAC, forwarding, rate limits and size limits.
  - A Dockerfile and a README for deploying to a small VPS (systemd example too).
  - Tests: forwarding and isolation between hubs, replayed and stale registrations, malformed input, and a load smoke test.

**SDK-001 Reference device clients**
- Allowed: `devices/**`, `pnpm-workspace.yaml`, `scripts/verify.sh`, `pnpm-lock.yaml` (workspace entry only)
- Scope:
  - `devices/node`: a CLI reference device built on `@nexus/udp-protocol`, emulating a light, plug or sensor from flags or a JSON profile, direct or through a relay. Also used by the tests.
  - `devices/python`: a pure-Python client (stdlib + `cryptography` documented as its only dependency) that passes `test-vectors.json`.
  - `devices/esp32`: an Arduino / ESP-IDF sample using mbedTLS (compile-only; documented).

**BE-014 User groups and access control (contract 1.5.0 part)**
- Allowed: `contracts/**`, `backend/**`, `harness/src/**`, `harness/tests/**`, `web/src/api/client.ts`, `web/tests/mocks/**`, `web/tests/unit/apiClient.test.ts`, `android/core/src/main/java/com/nexus/core/dto/**`, `android/core/src/test/java/com/nexus/core/ContractFixturesTest.java`, `docs/API_SPECIFICATION.md`
- Scope: ADR-0015.
  - The model, the "Everyone" migration, and server-side enforcement across every route and realtime, including `access.changed`.
  - Management routes become admin-only.
  - Tests: the access matrix, realtime filtering, and the member security sweep.

**WEB-008 Web accounts UI**
- Allowed: `web/**`, `harness/e2e/web/**`
- Scope:
  - The join page: set a password, or Google when the origin is localhost.
  - The admin Users page: invite by email, see account states, resend or revoke, disable or enable, and the emailed reset.
  - Sign-in with a Google button (localhost only, when configured), and linking Google in Account settings.
  - Mail-not-configured handling: a banner, plus a one-time "share this link" display.
  - Stop using invite codes in the UI.
  - e2e with the file mail transport and the test OIDC issuer.

**AND-007 Android accounts**
- Allowed: `android/**`
- Scope:
  - Credential Manager Google sign-in, through `POST /auth/google/token`.
  - The join deep link (`nexus://join?token=…` plus the web link), with a set-password option.
  - Admin invite, resend and disable.
  - Stop using invite codes.
  - Tests: Robolectric, MockWebServer, and `:core:integrationTest` against a real hub with the test issuer.

**WEB-009 Web user groups and UDP device provisioning**
- Allowed: `web/**`, `harness/e2e/web/**`
- Scope:
  - Admin user-groups management: members and device-group grants.
  - Clients hide what the session cannot use, and handle `access.changed`.
  - UDP device provisioning: a "Add a real device" flow showing the key, QR code and connection details once, plus rotate and revoke.
  - Connection details for direct versus relay.

**AND-008 Android user groups and provisioning**
- Allowed: `android/**`
- Scope: Android parity with WEB-009, for access-aware UI and the provisioning view.

**AUTH-RM Remove invite codes (contract 2.0.0)**
- Allowed: `contracts/**`, `backend/**`, `harness/**`, `web/**`, `android/**`, `docs/**`
- Scope: delete `register`, `createInvite`, `listInvites` and `revokeInvite` across all layers, plus the migration and docs.

**QA-002 Wave 6 end-to-end and security review**
- Allowed: `harness/**`, `docs/**`
- Scope:
  - A cross-client run: a Node device over UDP, both direct and through the relay, controlled from web and Android.
  - An invite-by-email to join to sign-in flow.
  - Access matrix checks.
  - A written threat-model review for ADR-0013 to ADR-0015.

**Wave 5F/5G status (2026-12-26):** UI6-01 (slide-to-confirm, value sliders), UI6-02 (lazy-chunk error boundaries), UI7-01 (rename anywhere, Add devices in groups, keyboard selection/Delete), UI7-02 (type dropdown, unknown devices with custom features) and UI7-03 (power switch) are merged into `integration/wave-5f`, which was carried into `integration/wave-6`.

**Wave 6 status (2026-12-27):** all cards are merged into `integration/wave-6`:
- PROTO-001, RELAY-001, SDK-001 and BE-012 (UDP, with ADR-0013 addenda 1–2);
- BE-013, WEB-008, AND-007 and AUTH-RM (accounts, email, Google; contract 2.0.0);
- BE-014, WEB-009a/b and AND-008 (user groups and access; real-device provisioning UI; initial JS diet to about 243 KB);
- QA-002 (cross-client UDP/accounts/access e2e; `docs/security/WAVE6_THREAT_MODEL.md`).

The coordinator fixed GAP-1 (`2a2c20c`) and made the relay and udp-protocol fuzz tests deterministic. Full gate green (`reports/verify-20261226T192711Z.json`; G4py skipped: no Python 3.10 with `cryptography` here; G12 needs an emulator).

Browser QA on a fresh hub:
- invite by email, with the `.eml` written to the outbox;
- real-device provisioning credentials, after which the Node reference device connected over real UDP;
- the Overview power switch, with the command acknowledged by the device.

Tagged `w6-green`.

Open:
- ~~owner decisions R-1 and R-2~~: both fixed by **SEC-R12** (below);
- ESP32 sample uncompiled; Python client not run with the real `cryptography`;
- Google, SMTP and relay Docker untested against real services;
- no phone validation yet.

#### SEC-R12 — Google linking hardening (owner decision 2026-12-27) — done

Threat-model risks R-1 and R-2, ADR-0014 addendum 1, contract **2.1.0** (additive).
- `POST /auth/google/link` needs `currentPassword` when the account has one (400 missing, 403 wrong; checked before the web redirect). Google-only accounts send none.
- An admin's email change removes the account's Google identity (`google.unlinked`).
- `/auth/me` `google` adds `email` and `hasPassword`; web and Android ask for the password and show the linked address.
- Allowed: `contracts/**`, `backend/src/modules/auth/**`, `backend/tests/**`, `web/src/components/accounts/**`, `web/tests/**`, `android/**`, `harness/tests/security/**`, `docs/**`.

### Wave 7 — Motion, open sign-up, and networks with access codes (owner request 2026-12-28; ADR-0016, ADR-0017)

Plan: `docs/plans/WAVE7_PLAN.md`. The section numbers below are that file's. Its §6 limits and §8 test lists are acceptance criteria for every card. Integration branch: `integration/wave-7`, from `sec-r12-green`.

**Exit gate (2026-12-29):** `verify.sh --level full --scope all` passed twice in a row on `3a977e3` (764 s and 762 s; web e2e 113 passed and 3 opt-in skipped, cross-client 15 passed). Skipped by the script: Python device vectors (G4py) and Android UI (G12, no emulator). Not tested: a physical phone, Safari, Firefox, the upgrade of the owner's real database.

**FND-001 Foundation** — §1, §2, §6, §8
- Allowed: `package.json`, `web/package.json`, `pnpm-lock.yaml`, `eslint.config.*`, `scripts/bundle-budget.mjs`, `docs/**`

**UI8-01 Smooth scroll and page turning** — §3.1–§3.3
- Allowed: `eslint.config.js`, `web/src/lib/**`, `web/src/App.tsx`, `web/src/components/shell/**`, `web/src/components/overview/{StageDock,SheetShell}.tsx`, `web/src/components/overview/useFocusSheet.ts`, `web/src/components/ConfirmDialog.tsx`, `web/src/components/dnd/controller.ts`, `web/src/pages/{DashboardPage,DeviceDetailPage}.tsx`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`
- Exclusions: no change to Stage to Dock timing, drag rules or focus handling.

**UI8-02 Auth scene and fog** — §4.1–§4.3
- Allowed: `web/src/components/auth/**`, `web/src/components/ambient/**`, `web/src/components/AuthFrame.tsx`, `web/src/lib/gsap/**`, `web/src/types/**`, `web/src/app/AppRoutes.tsx`, `web/src/pages/{LoginPage,SetupPage,AccountLinkPages}.tsx`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`
- Exclusions: no sign-up; no change to what the auth forms send.
- The lint rule lets only `ambient/FogBackdrop.tsx` and `ambient/fog*.ts` import `vanta` and `three`: name the helper to match.

**UI8-03 GSAP on Overview** — §4.4
- Allowed: `web/src/lib/**`, `web/src/pages/DashboardPage.tsx`, `web/src/components/overview/**`, `web/src/components/OverviewPanels.tsx`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`

**UI8-04 Rooms** — §3.4
- Allowed: `web/src/components/rooms/**`, `web/src/components/overview/**`, `web/src/pages/DashboardPage.tsx`, `web/src/styles/**`, `web/tests/**`, `harness/e2e/web/**`
- Exclusions: no new command code, no backend change.

**BE-015 Networks: data, contract, enforcement** — §5.2, §5.3, §5.5, §5.6; risks N1, N3, N4, N7, N9
- Allowed: `contracts/**`, `backend/**`, `harness/**`, `web/tests/mocks/**`, `web/src/api/client.ts`, `web/tests/unit/apiClient.test.ts`, `android/core/src/test/**`, `docs/{API_SPECIFICATION,CONTRACT_SUMMARY,DATABASE_SCHEMA,API_GUIDE}.md`
- Exclusions: no sign-up and no codes; an upgraded hub behaves exactly as before.
- Stop and report if an existing access test would need a weaker assertion.

**BE-016 Sign-up and access codes** — §5.4, §5.5, §5.7; risks N1, N2, N5, N6, N8, N10
- Allowed: `contracts/**`, `backend/**`, `harness/**`, `web/tests/mocks/**`, `web/src/api/client.ts`, `web/tests/unit/apiClient.test.ts`, `android/core/src/test/**`, `.env.example`, `docs/{API_SPECIFICATION,CONTRACT_SUMMARY,DATABASE_SCHEMA,API_GUIDE,HANDBOOK}.md`

**WEB-010 Sign-up, welcome and networks** — §4.2, §5.1, §5.2, §8
- Allowed: `web/src/**`, `web/tests/**`, `harness/e2e/web/**`, `docs/FRONTEND_ARCHITECTURE.md`

**AND-009 Android sign-up and networks** — §5.1, §5.2, §5.5, §8
- Allowed: `android/**`

**QA-003 End to end and security review** — §5.7, §6, §8
- Allowed: `harness/**`, `scripts/trace-evidence.json`, `docs/**`
- Defects found go back to the owning card; this card does not change product code.


### Wave 8 — A real online service (owner request 2026-12-29; ADR-0018, ADR-0019, ADR-0020)

Plan: `docs/plans/WAVE8_PLAN.md`. Phase 1 only; the later cards are added when their phase is approved.

**Phase 1 is built (2026-12-29).** The full gate passed on `f12d50f`; G4py and G12 were skipped. The run before it, on `14ef52e`, failed G4 and G10: the load test opened 20 sockets from one account, over the new limit, and one test ran out of time. Both were test changes. Left before going live: the push, and the checks that need the real Railway, Google and Brevo.

**FND-002 Foundation** — §1, §7
- Allowed: `contracts/**`, `backend/**`, `harness/**`, `web/tests/mocks/**`, `web/src/api/client.ts`, `web/tests/unit/apiClient.test.ts`, `android/core/src/test/**`, `docs/decisions/**`, `docs/{API_SPECIFICATION,CONTRACT_SUMMARY,DATABASE_SCHEMA}.md`, `web/src/components/accounts/AccountActivity.tsx` (CCR-FND-002-1)

**BE-017 Passwords, email, recovery** — §4.3, §5.1 to §5.3, §5.5
- Allowed: `backend/**`, `harness/**`, `web/tests/mocks/**`, `.env.example`, `.dependency-cruiser.cjs`, `docs/{API_GUIDE,DATABASE_SCHEMA}.md`

**BE-018 Sign-up with Google** — §5.4
- Allowed: `backend/**`, `harness/**`, `web/tests/mocks/**`, `.env.example`, `docs/API_GUIDE.md`

**BE-020 Hosted mode** — §4.1, §4.2, §4.3
- Allowed: `backend/**`, `harness/**`, `.env.example`, `docs/{API_GUIDE,HANDBOOK,DEPLOY}.md`, `scripts/smoke-image.sh`, `Dockerfile`
- Also here: the daily database copy, newest three kept (§4.6)

**WEB-011 Account pages** — §5.3 to §5.5
- Allowed: `web/src/**`, `web/tests/**`, `harness/e2e/web/**`, `docs/FRONTEND_ARCHITECTURE.md`

**OPS-001 Docker, CI, Railway** — §4.4, §4.6
- Allowed: `Dockerfile`, `.dockerignore`, `.github/**`, `scripts/smoke-image.sh`, `docs/{DEPLOY,HANDBOOK}.md`

**QA-004 Security check before going live** — §4, §5, §8
- Allowed: `harness/**`, `backend/tests/**`, `docs/security/**`

**SEC-W8 Fix the QA-004 findings** — `docs/security/WAVE8_THREAT_MODEL.md`
- Allowed: `backend/**`, `harness/**`, `docs/security/**`, `docs/{API_GUIDE,HANDBOOK,DEPLOY}.md`, `web/tests/mocks/**`

Phase 2 (approved by the owner on 2026-12-30)

**BE-019 Who can see activity, and who did it** — §6.1, §7, D7, D8, ADR-0020
- Allowed: `backend/**`, `web/tests/mocks/**`, `harness/tests/**`, `docs/{API_GUIDE,HANDBOOK,DEPLOY}.md`, `.env.example`
- Also here: `/.well-known/assetlinks.json`, so links to the online hub can open the Android app

**WEB-012 Activity page** — §6 and the approved mock-up
- Allowed: `web/src/**`, `web/tests/**`, `harness/e2e/**`, `contracts/fixtures/**`, `contracts/CONTRACT.lock`, `docs/FRONTEND_ARCHITECTURE.md`
- Also here: the table of sentences that web and Android share
- Mock-up: `docs/design/mockups/activity.html`

**AND-010 Android accounts on the online hub** — §5, and the first paragraph of §4.5
- Allowed: `android/**`, `harness/**`, `docs/HANDBOOK.md`

**AND-011 Android Activity** — §6
- Allowed: `android/**`, `harness/**`

### Wave 5 — Network validation (needs the owner's phone)

- **NET-001 Shared Wi-Fi:** `NEXUS_LAN=1`; `scripts/net-check.sh` (LAN IPs, port reachable, firewall state); phone and browser connected at the same time; command sync in both directions; toggle the phone's Wi-Fi off and on; server restart.
  - From Wave 3 (AND-003, unverifiable without a device): whether targetSdk 37 enforces `ACCESS_LOCAL_NETWORK` for LAN HTTP and NSD (if so, add the runtime request); real NSD "Find hubs" + multicast lock; scanning the terminal/web QR opens the app via `nexus://connect`; Keystore token storage; the hotspot reconnect fix on hardware.
- **NET-002 Hotspot:** (a) phone as hotspot, Mac joins it; (b) Mac Internet Sharing, if available. Covers IP changes (the app shows the new `server/info` URL; manual re-entry), client isolation, mDNS discovery (stretch).
- **NET-003 Report:** `docs/NETWORK_VALIDATION_REPORT.md`, with each scenario, result, evidence (logs and screenshots) and known limitations → **M6**.

### Wave 6 — Release

- **REL-001:** fresh clone into a temp dir → `doctor` → `verify --level full` green.
- **REL-002:** `pnpm build` produces a single `node backend/dist/index.js` that serves the SPA; Android `assembleRelease` signed with an owner-provided keystore kept outside the repo, or a debug-signed APK for the MVP.
- **REL-003:** CHANGELOG, tag `v0.1.0-mvp` on `main` after H4 → **M7**.
