# Nexus — Multi-Agent Execution Plan

**Status:** Draft v1, waiting for owner approval (checkpoint H1)
**Inputs:** [`SRS.md`](SRS.md) (source requirements), [`decisions/`](decisions/) (ADRs that refine it)
**Companion files:** [`TASK_LEDGER.md`](TASK_LEDGER.md) (task cards and status), [`AGENT_GUIDELINES.md`](AGENT_GUIDELINES.md) (worker rules and prompt template), `STABILITY_LOG.md` (created in Wave 0, appended by every gate run)

This plan turns the SRS into an exact build method. It has three parts:

- **How we split the work** so several coding agents can run at once without stepping on each other.
- **How every change is checked** so the project keeps compiling and passing tests after each merge.
- **What the SRS leaves open**, decided here and recorded as ADRs.

---

## 1. Ground rules for the build

1. **Contracts first, then parallel work.** Nothing parallel starts until the API, WebSocket, database and adapter contracts are frozen and tagged `contracts-v1` (Wave 1). After that, backend, web and Android are built at the same time against the same frozen contract.
2. **One source of truth for the contract.** A TypeScript package `contracts/` holds zod schemas. Everything else is generated from it or checked against it: the OpenAPI document, JSON Schemas, TypeScript types, golden JSON fixtures, and the Android DTO round-trip tests. A contract can't drift silently, because a generated-file diff fails the gate.
3. **Every package compiles from day one.** Wave 0 ships a skeleton where backend, web, contracts, harness and both Android modules all build and pass trivial tests. From then on, nothing is merged that breaks the build.
4. **Thin clients.** Business rules (validation, capability checks, state versioning, command lifecycle) live only in the backend. The web and Android clients render state and send commands. They share a contract, not logic (SRS §15.6).
5. **Each agent owns a directory.** Every task card lists allowed paths. A scope check rejects a branch that touches anything else. Shared files have a single owner, the coordinator (§5.3).
6. **No test retries in the merge gate.** A test that only passes on retry is a defect, logged as flaky and fixed. It is not hidden.
7. **Requirement IDs appear in test names**, e.g. `[FR-CMD-03] rejects unsupported command`. A trace script maps tests to requirements, and from M5 every MVP requirement must have at least one test.

---

## 2. Technology baseline

Exact versions are pinned in Wave 0 (latest stable at that moment), recorded in `docs/TOOLCHAIN.md`, and locked in `pnpm-lock.yaml` and the Gradle version catalog.

| Area | Choice | Notes |
|---|---|---|
| Runtime | Node.js 26 (installed, LTS line) | Single process, modular monolith |
| Package manager | pnpm workspaces | Lockfile owned by the coordinator |
| Language | TypeScript (strict) | `tsconfig.base.json` shared |
| HTTP | Fastify 5, `@fastify/static`, `@fastify/cookie`, `@fastify/rate-limit`, `@fastify/websocket` | Same server hosts API, WS and the built React app (SRS §6.4) |
| Validation | zod plus a Fastify zod type provider | Schemas imported from `contracts/` |
| Database | SQLite (WAL mode) via `better-sqlite3`, Drizzle ORM and drizzle-kit migrations | Native module build is verified in Wave 0 on Node 26. Fallback is Node's built-in `node:sqlite` driver (ADR-0001). |
| Passwords | argon2id (`@node-rs/argon2`) | NFR-SEC-02 |
| IDs | Prefixed ULIDs (`dev_…`, `cmd_…`, `evt_…`, `grp_…`) | Sortable, unique (FR-DEV-02) |
| mDNS | `bonjour-service` (behind a flag) | FR-DISC-03, §8.3 |
| Web | React 19, Vite, React Router, TanStack Query | Dev proxy to the backend; production served by the backend |
| Web tests | Vitest + Testing Library, MSW (mocks from fixtures), Playwright (E2E) | |
| Android | Java 17 source, JDK 17 toolchain, Gradle wrapper with Android Gradle Plugin, compileSdk = latest stable, **minSdk 26** | Two modules: `:core` (pure Java) and `:app` (UI) (ADR-0001) |
| Android libraries | Retrofit + Gson, OkHttp (REST + WebSocket), AndroidX Lifecycle (ViewModel/LiveData), Material Components, RecyclerView | Standard SDK APIs only (NFR-PORT-04) |
| Android tests | JUnit, OkHttp MockWebServer (`:core`), Robolectric/Espresso (`:app`) | `:core` also runs against the real server on the JVM, so no emulator is needed for cross-client tests |
| Static checks | ESLint (flat config), Prettier, dependency-cruiser (architecture rules), Android Lint, gitleaks (secret scan) | |
| Load and chaos | autocannon; a harness TCP proxy that drops and stalls connections | NFR-PERF, NFR-REL |

---

## 3. Repository layout

The repository root is this folder (`RA-AIROID/`). It follows SRS §17, with two additions, `contracts/` and `harness/`, justified in ADR-0002.

```text
RA-AIROID/
├── contracts/                 @nexus/contracts — single source of truth
│   ├── src/                   zod schemas: device, capability, state, command, event, ws, error, auth, group, discovery
│   ├── generated/             openapi.json, json-schema/*.json  (generated, committed)
│   ├── fixtures/              golden JSON examples, one per schema and WS event
│   └── CONTRACT.lock          sha256 of generated/ — changes only through a contract change request (CCR)
├── backend/                   @nexus/backend
│   ├── src/
│   │   ├── core/              ports: repositories, DeviceAdapter, AdapterContext, EventBus, Clock, IdGen; in-memory fakes
│   │   ├── modules/           auth, devices, groups, state, commands, protocol (adapter registry), events, discovery, network, automation (stub)
│   │   ├── adapters/          simulator/ (MVP), mqtt/ and bluetooth/ (README boundary only)
│   │   ├── database/          drizzle schema, migrations/, sqlite repositories
│   │   ├── websocket/         hub, subscriptions, heartbeat
│   │   ├── server/            app.ts (composition root), config, static hosting
│   │   ├── cli/               nexus user:create | user:reset-password | db:migrate
│   │   └── index.ts
│   └── tests/                 unit/ integration/ (real Fastify + temp SQLite + real WS)
├── web/                       @nexus/web — React app (src/ as SRS §17), tests/
├── android/                   Gradle project
│   ├── core/                  pure-Java: ApiClient (Retrofit), RealtimeClient (OkHttp WS), DeviceStore, ReconnectPolicy, DTOs
│   └── app/                   Activities/Fragments, ViewModels, res/, network_security_config
├── harness/                   @nexus/harness — smoke, cross-client, chaos, load, offline-asset check, Playwright E2E
├── scripts/                   doctor.sh, verify.sh, check-scope.sh, trace.ts, net-check.sh, contract-lock.sh
├── docs/                      SRS, plan, ledger, guidelines, ARCHITECTURE, API_SPECIFICATION (generated), DATABASE_SCHEMA, decisions/, ledger-notes/
├── .githooks/                 pre-commit (fast gate + gitleaks), pre-push (verify)
├── .env.example  .gitignore  .editorconfig  README.md
```

---

## 4. Architecture decisions that fill SRS gaps

Full reasoning is in the ADRs. This is the summary that every agent must know.

### 4.1 Backend: modular monolith, ports and adapters

```mermaid
flowchart LR
  subgraph Clients
    W[Web React] ---|REST + WS| S
    A[Android Java] ---|REST + WS| S
  end
  subgraph S[Nexus server - one Node process]
    R[HTTP routes /api/v1] --> AU[auth]
    R --> DV[devices / groups]
    R --> CM[commands]
    R --> DI[discovery]
    R --> EV[events]
    WS[WebSocket hub /api/v1/ws] --- BUS
    CM --> ST[state]
    CM --> AR[adapter registry]
    AR --> SIM[simulator adapter]
    AR -.future.-> MQ[mqtt / bluetooth / http]
    SIM -- AdapterContext.report* --> ST
    ST --> BUS((event bus))
    DV --> BUS
    BUS --> EV
    EV --> DB[(SQLite)]
    DV --> DB
    ST --> DB
  end
```

- Modules talk only through each module's `index.ts` and the in-process typed **event bus**. dependency-cruiser enforces this: no module imports another module's internals, adapters never import modules, and web imports only `contracts`.
- **Adapter interface.** The SRS interface is kept. One addition: adapters receive an `AdapterContext` (`reportState`, `reportStatus`, `log`, `clock`), so a device can push changes it originated itself, such as sensor drift or going offline (FR-SIM-04/05). See ADR-0005.

### 4.2 State model (NFR-REL-04, FR-RT-05)

- `DeviceState = { deviceId, version, reported, desired, updatedAt }`.
  - `reported` is the state the device has confirmed.
  - `desired` is the state a command asked for that the device hasn't confirmed yet.
- `version` is a per-device integer. It goes up by exactly one with every change to reported state or status, inside the same SQLite transaction as the change.
- Device metadata has its own `rev` counter.
- **Client rule:** apply an incoming state only if its `version` is greater than the one held. Each server boot gets a new `bootId`; when it changes, the client resyncs fully.

### 4.3 Command lifecycle (FR-CMD-01…07)

```text
POST /devices/:id/commands {type:"set", capability, value}
  → validate against capability (exists, writable, type, range/enum) — reject 422 with code
  → persist command{status:pending}, set desired
  → per-device FIFO queue → adapter.executeCommand (timeout 5 s, configurable)
  → success: apply reported patch, version+1, clear desired → status:succeeded
    failure: status:failed|timed_out with error{code,message}, desired cleared
  → emit device:updated + command:result on the bus (→ WS + event log)
  → HTTP 200 with the final CommandRecord; HTTP 202 {status:pending} only if the wait limit is exceeded
```

Command types: `set` (any writable capability) and `toggle` (boolean). Error codes are fixed in `contracts/src/error.ts`: `VALIDATION_FAILED, UNAUTHENTICATED, FORBIDDEN, NOT_FOUND, CONFLICT, CAPABILITY_UNSUPPORTED, CAPABILITY_READ_ONLY, VALUE_OUT_OF_RANGE, DEVICE_OFFLINE, ADAPTER_TIMEOUT, ADAPTER_ERROR, RATE_LIMITED, INTERNAL`.

### 4.4 Real-time protocol (FR-RT-01…05)

- **Endpoint:** `GET /api/v1/ws`. It authenticates during the upgrade, by cookie for web and by `Authorization: Bearer` header for Android.
- **Envelope:** `{ type, id, ts, seq, bootId, data }`. `seq` counts up per connection; a gap means the client resyncs.
- **Server → client:** `server:hello`, `server:status`, `device:updated`, `device:status`, `device:created`, `device:changed` (metadata), `device:deleted`, `group:changed`, `command:result`, `pong`.
  - Only `device:updated`, `device:status`, `command:result` and `server:status` are named in the SRS; the rest are additions so device lists stay in sync across clients.
- **Client → server:** `client:subscribe {scope:"all" | deviceIds[]}`, `client:ping`.
- **Forward compatibility:** clients must ignore event types they don't know.
- **Heartbeat:** the server pings every 15 s and drops a client after 2 missed pongs. A slow consumer whose buffer goes over its limit is disconnected; it reconnects and resyncs.
- **Reconnection (both clients, same algorithm, specified in ADR-0004):**
  1. Back off exponentially from 0.5 s up to 30 s, with jitter.
  2. On open, wait for `hello`.
  3. Send `subscribe`.
  4. Fetch a snapshot with `GET /devices?include=state`.
  5. Merge the snapshot using the version rule.
  6. If `bootId` changed, drop the local cache first.

  Subscribing before taking the snapshot means no event can fall into a gap between the two.

### 4.5 Authentication (FR-AUTH, NFR-SEC)

- **Bootstrap:** the first admin is created with the CLI `pnpm nexus user:create`. Tests use env-only bootstrap variables. There is no unauthenticated setup endpoint (NFR-SEC-05).
- **Sessions:** 32 random bytes, base64url. Only a sha256 hash is stored, in a new `sessions` table (ADR-0003). 30-day sliding expiry; logout revokes the session (FR-AUTH-04).
- **Web:** `HttpOnly; SameSite=Strict` cookie, plus an Origin check on state-changing requests.
- **Android:** a Bearer token, kept in EncryptedSharedPreferences or a Keystore-backed store.
- **Login** is rate-limited to 10 per minute per IP.
- **Roles:** one role (`admin`) in the MVP. The `role` column is reserved for later.

### 4.6 Additional endpoints (beyond SRS §6.2)

`GET /auth/me`; groups CRUD plus `PUT /groups/:id/members` (FR-DEV-07); `GET /devices/:id/commands` and `GET /commands/:id` (WBS 2.8.2); discovery `POST /discovery/scan`, `GET /discovery/candidates`, `POST /discovery/candidates/:id/approve|reject` (FR-DISC-05); simulator controls `POST /simulator/devices/:id/connectivity` (FR-SIM-05, auth required); `GET /server/info` (version, bootId, LAN URLs, used by FR-UI-07 and network setup). All of these are versioned under `/api/v1`.

### 4.7 Network and security defaults (NFR-SEC-07, §8)

- **Binding:** `127.0.0.1:3000` by default. `NEXUS_LAN=1` binds `0.0.0.0` and prints every LAN URL. mDNS `_nexus._tcp` is advertised only when LAN mode is on.
- **Android:** cleartext HTTP is permitted, because servers live on arbitrary LAN IPs. TLS with a self-signed certificate and pinning is deferred to post-MVP (ADR-0006, accepted risk: on shared hotspots the traffic can be sniffed).
- **Offline:** the web build has no CDN and no external fonts. A harness check scans `web/dist` for external URLs (AC10).

### 4.8 Simulator (FR-SIM-01…06)

- **Profiles:**
  - `light`: power, brightness, color_temp
  - `plug`: power, read-only power_w
  - `thermostat`: target_c, read-only current_c that drifts toward the target
  - `sensor`: read-only temperature_c and humidity_pct, random walk
  - `speaker`: power, volume, muted
- **Per-device settings:** latency (ms), failure rate, tick interval, online/offline.
- **Deterministic mode** for tests: an injected fake clock and a seeded random number generator (`NEXUS_SIM_SEED`).
- **Simulated discovery:** a discovery provider "finds" virtual devices, which stay candidates until approved (FR-DISC-02/05).

### 4.9 Android structure

- **`:core`** is a plain Java library: API client, realtime client, `DeviceStore` (version guard), `ReconnectPolicy`, `ServerConfig`, DTOs. It has no Android dependency, so it can be unit-tested on the JVM and integration-tested against the real server.
- **`:app`** holds the UI only: MVVM with ViewModel and LiveData. Screens:
  - server setup (manual IP:port, with a connectivity test)
  - login
  - device list (by category or group)
  - device detail with controls generated from capabilities
  - add/edit/remove device
  - groups
  - events
  - a global connection banner
  - network-change detection with `ConnectivityManager.NetworkCallback` (FR-UI-07, §8.2)

---

## 5. Agent orchestration method

### 5.1 Roles, mapped to how this setup works

| SRS role | Who performs it | How |
|---|---|---|
| Coordinator / Technical lead | This main coordinator session | Owns the ledger, shared files, contract changes, merges, and the gate runs on the merged result |
| Architect | The coordinator in Wave 1 (serial, it can't be parallelised) | Writes `contracts/`, ports, the DB schema and the ADRs |
| Backend agents ×2 | Subagents in their own git worktree (`isolation: "worktree"`) | Split by directory: Core (auth/devices/groups/persistence) and Device Layer (adapters/commands/state/discovery) |
| Web agent | Worktree subagent | `web/**` only |
| Android agent | Worktree subagent | `android/**` only |
| Testing agent | Worktree subagent | `harness/**` and `backend/tests/integration/**` (from Wave 3) |
| Documentation agent | Worktree subagent, Waves 3–6 | `docs/**`, except SRS, plan and ADRs |

**Concurrency cap: 4 workers at once.** The Mac has 16 GB of RAM, and Gradle, Vite and test runners each use a lot of it. Only one worker runs Gradle at a time, with `org.gradle.jvmargs=-Xmx2g` and a shared Gradle home.

### 5.2 Worker lifecycle (every task card)

1. The coordinator tags the base (for example `w2-base`) and launches the worker with the prompt template in `AGENT_GUIDELINES.md`. The prompt contains: the task card, the files to read first, the allowed paths, and the gate command to run.
2. The worker implements in its worktree on `feature/<TASK-ID>`, making small commits.
3. The worker runs `scripts/verify.sh --scope <pkg>` until it is green, then writes `docs/ledger-notes/<TASK-ID>.md` with what was done, assumptions, open questions, and the gate output summary.
4. If the worker needs a contract, schema, dependency or shared-file change, it stops and files a **CCR** in its notes, then reports back. It never edits the contract itself.
5. The worker reports. The coordinator then runs the merge protocol (§5.4).

### 5.3 Shared files: coordinator-only

`contracts/**`, `backend/src/core/**` (ports), `backend/src/database/schema.ts` and `migrations/**`, `backend/src/server/app.ts` (composition root), the root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`, the ESLint, Prettier and dependency-cruiser configs, `android/gradle/libs.versions.toml`, `android/settings.gradle`, `scripts/**`, `docs/SRS.md`, `docs/EXECUTION_PLAN.md`, `docs/decisions/**`.

**Dependency freeze:** Wave 0 installs every dependency on the approved list for every package. Workers may not add dependencies; they file a CCR instead. This keeps `pnpm-lock.yaml` and the Gradle catalog out of merge conflicts.

### 5B. Frontend modernization (UI-001)

UI-001 is a presentation-only modernization of the shipped web routes. The accepted screen map and constraints are in [`FRONTEND_ARCHITECTURE.md`](FRONTEND_ARCHITECTURE.md) and [ADR-0009](decisions/ADR-0009-frontend-design-system.md); [`plans/FRONTEND_OVERHAUL.md`](plans/FRONTEND_OVERHAUL.md) records the migration sequence and PlaySync adaptation provenance. The shipped change is recorded in the UI-001 task card and `ui-green` gate.

- Preserve contracts, server business rules, Android, realtime version guards, command idempotency, route behavior, and offline operation.
- Keep the current locked stack and plain CSS. No shadcn/ui, Tailwind, primitive base, icon, chart, table, or form package without a coordinator-approved CCR. Do not add charts without API-backed history.
- Audit the current route, component, tests, and real API fields before each follow-up UI task. Add only screens supported by current contracts and endpoints.
- Run the web merge/full gate for web UI work; preserve Playwright and offline scan assertions. Follow the acceptance criteria and allowed-path discipline in `docs/TASK_LEDGER.md`.

### 5.4 Merge protocol (coordinator)

```text
for each finished worker branch, in the ledger's merge order:
  1. scripts/check-scope.sh <TASK-ID>      # changed files ⊆ allowed paths, else reject
  2. review the diff (/code-review medium) # correctness + rule violations
  3. merge --no-ff into integration/wave-N
  4. scripts/verify.sh                      # full merge gate on the MERGED tree, not the branch
  5. green → fast-forward develop, tag wN.k-green, update ledger + STABILITY_LOG
     red   → revert that merge, send the failure log to the worker (same agent, kept context), retry
```

Merging one branch at a time, with a gate after each, means a red result always points at the last merge. There is no guessing which of several merges broke the build.

### 5.5 Contract change requests (CCR)

A CCR is a short note: the change, the reason, and the affected consumers. The coordinator either rejects it or applies it on `develop`:

1. Edit the schema.
2. Regenerate.
3. Update the fixtures.
4. Update `CONTRACT.lock`.
5. Add an ADR addendum.
6. Bump `contracts` minor.
7. Run the gate.
8. Tag `contracts-v1.N`.

Running workers then rebase. Breaking changes need owner approval after M1.

---

## 6. Waves (schedule by dependency, not by date)

```mermaid
flowchart TD
  W0[Wave 0 Foundation<br/>coordinator] --> W1[Wave 1 Contracts freeze<br/>coordinator as architect]
  W1 -->|H2 owner approves contracts = M1| W2
  subgraph W2[Wave 2 parallel build]
    BA[Backend Core]
    BB[Backend Device Layer]
    WC[Web vs mocks]
    AD[Android vs mocks]
    HT[Harness smoke]
  end
  W2 --> W3
  subgraph W3[Wave 3 realtime + real integration]
    RT[Backend realtime + events + network]
    WI[Web on real server + Playwright]
    AI[Android core on real server]
    DOC[Docs agent]
  end
  W3 --> W4[Wave 4 integration and hardening<br/>M2-M5]
  W4 -->|H3 owner phone + hotspot| W5[Wave 5 network validation M6]
  W5 --> W6[Wave 6 release M7<br/>H4 sign-off]
```

| Wave | Parallel workers | Tasks (see ledger) | Exit gate | Milestone |
|---|---|---|---|---|
| 0 Foundation | 0 (coordinator) | F-001…F-006 | `verify` green on skeleton: all packages build, Android `assembleDebug` OK, trivial tests | tag `w0-green` |
| 1 Contracts | 0 (coordinator) | A-001…A-006 | Contract gate (G5) green, fixtures round-trip in TS and Java, ports compile with in-memory fakes, docs generated | **M1** after **H2** approval, tag `contracts-v1` |
| 2 Parallel build | 4 (+1 when a slot frees) | BE-001…BE-007, WEB-001…005, AND-001…002, HAR-001 | `verify` green on merged tree; REST integration suite; smoke golden path (REST) | partial M2 |
| 3 Realtime + integration | 3–4 | BE-008…BE-010, WEB-006, AND-003, HAR-002, DOC-001 | `verify:full` green: smoke with WS, Playwright E2E, JVM cross-client | **M2, M3, M4** |
| 4 Hardening | 2 | TST-001…TST-004, fixes | `verify:full` + chaos + load + security sweep + requirement trace 100% for MVP FRs | **M5** |
| 5 Network | 0 + owner | NET-001…NET-003 | Network test report signed off, every scenario recorded | **M6** |
| 6 Release | 1 (docs) + coordinator | REL-001…REL-003 | Final `verify:full` on a clean clone, release builds, tag `v0.1.0-mvp` | **M7** after **H4** |

**Merge order inside Wave 2:**
1. BE-001 to BE-003 (Backend Core) merge first.
2. BE-004 to BE-007 (Device Layer) rebase onto them, and the coordinator swaps the in-memory fakes for the SQLite repositories in `app.ts`.
3. Web, Android and Harness merge at any point, since they work in separate directories.

**Why Device Layer doesn't wait for Backend Core:** Wave 1 ships in-memory fakes of every repository port, so it codes against those.

---

## 7. Stability checks and testing

### 7.1 Gates

`scripts/verify.sh [--scope pkg] [--level fast|merge|full]` is the single entry point. Each run writes `reports/verify-<ts>.json` and appends one row to `docs/STABILITY_LOG.md` (sha, level, each gate's pass/fail and duration).

| Gate | What runs | fast | merge | full |
|---|---|:-:|:-:|:-:|
| G0 Doctor | `scripts/doctor.sh`: Node/pnpm/JDK 17/Android SDK versions, `ANDROID_HOME`, port free, disk space | ✓ | ✓ | ✓ |
| G1 Reproducible install | `pnpm install --frozen-lockfile`; Gradle dependency resolution from the catalog | | ✓ | ✓ |
| G2 Static | `tsc --noEmit` (all TS packages), ESLint, Prettier check, **dependency-cruiser architecture rules**, Android Lint (baseline, no new warnings), gitleaks | ✓ | ✓ | ✓ |
| G3 Compile/build | `pnpm -r build` (backend tsc emit, Vite production build, contracts), `./gradlew :core:build :app:assembleDebug` | | ✓ | ✓ |
| G4 Unit | Vitest per package with coverage floors (contracts 90%, backend modules 80% lines, web 60%); `./gradlew :core:test :app:testDebugUnitTest` | scoped | ✓ | ✓ |
| G5 Contract | Regenerate OpenAPI/JSON Schema, **git diff must be empty**; `CONTRACT.lock` matches; every fixture validates (TS) and **round-trips through the Java DTOs** (`:core:test` reads `contracts/fixtures`); backend route responses validated against schemas | ✓ | ✓ | ✓ |
| G6 Integration | Backend: real Fastify on an ephemeral port, temp SQLite file, real `ws` clients. Covers auth, CRUD, commands, reconnect, stale-event rejection, restart persistence. Includes the **unauthenticated route sweep** (every registered route except an allowlist must return 401) | | ✓ | ✓ |
| G7 Smoke | Production build started as `node backend/dist/index.js` with a temp data dir. Golden path: health → bootstrap → login → create sim light → WS subscribe → command → `device:updated` < 1 s → `GET /` serves the SPA → restart process → device still there. p95 latency over 50 requests < 500 ms | | ✓ | ✓ |
| G8 E2E web | Playwright on the production build: login, add/edit/remove device, control, two browser contexts in sync, server restart and reconnect | | | ✓ |
| G9 Cross-client | Harness starts the server. Java `:core` integration test plus a Playwright context: a command from Java shows up in the browser, and a command from the browser shows up in the Java `DeviceStore` (AC7) | | | ✓ |
| G10 Chaos/Load | Harness proxy drops or stalls WS and HTTP; server killed mid-command; 20 concurrent WS clients + autocannon on REST (NFR-PERF-01/02/03, NFR-REL-02) | | | ✓ (Wave 4+) |
| G11 Trace | `scripts/trace.ts` collects requirement IDs from test titles (TS and JUnit). From M5, every MVP FR/NFR and AC1–15 needs at least one test, except the manual network items, which are covered in the report | | | ✓ |
| G12 Android UI | Espresso on an emulator against a harness-started server reached at `10.0.2.2` | | | optional (needs emulator image) |

**When each level runs**

| Level | When |
|---|---|
| `fast` | Pre-commit hook; workers run it while iterating |
| `merge` | Every merge in §5.4; the pre-push hook |
| `full` | Wave exits and milestones, and nightly while the plan runs |

The merge gate uses **zero retries**. Its target is under 6 minutes; Android is the slowest step, so the Gradle build cache and configuration cache stay on.

### 7.2 Test design rules

- **Deterministic time.** The backend uses an injected `Clock`, and the simulator uses a fake clock plus a seed. The only real time comes from the timing assertions in G7 and G10.
- **Every test gets a fresh SQLite file** in a temp directory. Migrations run through the same code path production uses.
- **Property tests** (fast-check) on capability validation and on the version-merge rule: for any interleaving of events and snapshots, the store ends at the maximum version.
- **The web uses MSW handlers built from the contract fixtures, and Android uses MockWebServer responses built from the same fixtures**, so both mock what the backend really returns.
- **Restart and persistence tests** actually close and reopen the process or database. In-memory shortcuts don't count.

### 7.3 MVP acceptance traceability

| AC | Proven by |
|---|---|
| 1 Backend starts on macOS | G7 smoke start + G0 |
| 2 Dashboard served by backend | G7 `GET /` + G8 runs on the production build |
| 3 Android connects to Mac | G9 (JVM core) + G12/manual + NET-001 |
| 4 Auth on both clients | G6 auth suite, G8 login, G9 Bearer login |
| 5 Register/remove sim devices | G6, G8, AND-002 Robolectric tests |
| 6 Control sim devices | G6 commands, G7, G8 |
| 7 Web ↔ Android sync | **G9 cross-client** + NET-001 manual |
| 8 Real-time via WebSocket | G6 WS suite, G7 < 1 s assertion |
| 9 Persistence after restart | G6 restart test, G7 restart step |
| 10 Works offline | Offline-asset scan (HAR-002), no outbound calls (dependency-cruiser + test that blocks `net.connect` to non-loopback hosts during the suite), manual Wi-Fi-off run on localhost |
| 11 Common Wi-Fi | NET-001 report |
| 12 Mobile hotspot | NET-002 report |
| 13 Reconnection | G6 reconnect, G8 restart, G10 chaos, NET-001/002 Wi-Fi toggling |
| 14 Automated tests pass | `verify:full` green on a clean clone (REL-001) |
| 15 No hardware needed | Simulator-only composition root; G7–G9 run with no devices |

---

## 8. Human checkpoints and approvals

| ID | When | What the owner does |
|---|---|---|
| H1 | Now | Approve this plan (and let the coordinator create the git repo and commit to it) |
| H2 | End of Wave 1 | Review the contract summary (endpoints, events, schemas) → **M1** |
| H3 | Wave 5 | Provide an Android phone (USB debugging on), and run the Mac + phone on shared Wi-Fi, then on a phone hotspot |
| H4 | Wave 6 | Release sign-off |
| — | Wave 0 | Approve accepting the **Android SDK licences** (needed for `sdkmanager`) |
| — | Wave 3 (optional) | Approve downloading an Android emulator system image (several GB) for G12 |

---

## 9. Risks and mitigations

| Risk | Mitigation |
|---|---|
| `better-sqlite3` native build missing for Node 26 | Verified in Wave 0 (F-004). Fallback is the `node:sqlite` driver behind the same repository ports |
| Android Gradle Plugin fails on JDK 25 | Gradle toolchain pinned to JDK 17 (installed by Homebrew); `org.gradle.java.home` set in `gradle.properties` (local, gitignored path via doctor) |
| Lockfile and merge conflicts between agents | Dependency freeze, coordinator-owned shared files, scope check, one merge at a time |
| Contract drift between clients | Generated artifacts + diff gate + fixture round-trip in both client test suites |
| Flaky realtime tests | Fake clocks, awaited events with explicit timeouts, zero-retry policy, flaky log |
| macOS firewall blocks LAN clients | Currently **off** on this Mac; `net-check.sh` reports firewall state and gives the allow-rule command if it's turned on |
| Hotspot client isolation (phone can't reach Mac) | Test with the **phone as hotspot, Mac as client** (the phone talks to the Mac over the hotspot interface) and the reverse; document which works; manual-IP fallback |
| Cleartext token on shared networks | Accepted for MVP, recorded in ADR-0006; TLS + certificate pinning is the first post-MVP item |
| RAM pressure with parallel agents | Cap of 4 workers, one Gradle user at a time, Gradle daemon heap capped |
| Agents widening scope | Scope check, explicit exclusions on every card, review before merge |

---

## 10. After the MVP: how future scope fits in

- **Hardware adapters** (MQTT/ESP32, HTTP, Bluetooth) implement `DeviceAdapter` + `AdapterContext`. Clients don't change (NFR-PORT-02).
- **Edge agents.** Some devices can only be reached from another machine: for example, AirPods battery is only visible to a phone or Mac over BLE. The planned pattern is an *agent adapter*: a small authenticated client (the Android app, or a macOS agent) that reports state for devices it can reach, through the same command and state contract. This is where the AndroPods-style battery feature from the earlier discussion would land, in Release 1.3.
- **Raspberry Pi.** The server is plain Node + SQLite with no macOS-specific APIs. Only the mDNS and network modules touch OS details, and they sit behind the network module.
- **Cloud.** A hub-initiated outbound relay connection, so no inbound ports are opened (SRS §9). Auth stays local-first.
