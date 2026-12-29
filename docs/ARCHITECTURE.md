# Nexus — Architecture

Status: baseline at `contracts-v1` (Wave 1), updated for Wave 3 at `w3-docs-base` (WebSocket hub, event log and network module merged; contract 1.1.0). Requirements: [SRS.md](SRS.md). Decisions: [decisions/](decisions/). REST and realtime reference: [API_SPECIFICATION.md](API_SPECIFICATION.md) (generated); practical guide: [API_GUIDE.md](API_GUIDE.md). Database: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md). Adapters: [ADAPTER_GUIDE.md](ADAPTER_GUIDE.md).

The current web route map, design tokens, component rules, offline limits, and client-state boundaries are documented in [FRONTEND_ARCHITECTURE.md](FRONTEND_ARCHITECTURE.md) (ADR-0009).

## 1. Shape of the system

```mermaid
flowchart LR
  subgraph Clients
    W["Web (React)"]
    A["Android (Java)<br/>:app UI → :core client"]
  end
  subgraph Hub["Nexus hub — one Node.js process on the Mac"]
    H["HTTP /api/v1 (Fastify)"]
    WS["WebSocket /api/v1/ws"]
    M["Modules<br/>auth · devices · groups · state · commands<br/>protocol · discovery · events · network"]
    B(("Event bus"))
    P["Ports (backend/src/core)"]
    R[("SQLite (WAL)")]
    AD["Adapters<br/>simulator (MVP) · mqtt/http/bluetooth (later)"]
    S["Static web build"]
  end
  W -- REST + WS --> H
  W -- WS --> WS
  A -- REST + WS --> H
  A -- WS --> WS
  H --> M --> P
  P --> R
  M --> B --> WS
  B --> M
  M -- DeviceAdapter --> AD
  AD -- AdapterContext --> M
  H --> S
```

- **One process, clear modules** (SRS §3.1). Modules talk through their `index.ts` and the in-process event bus. dependency-cruiser enforces the boundaries in gate G2.
- **Clients are thin.** They render state and send commands. Every rule lives in the hub: capability validation, versioning, the command lifecycle.
- **The contract is code.** `contracts/` (zod) is the single source of truth. OpenAPI, JSON Schema, the API doc and fixtures are generated from it or checked against it (ADR-0002).

## 2. Packages

| Package | Role | Depends on |
|---|---|---|
| `contracts/` | zod schemas, route table, error codes, WS protocol; generator; golden fixtures; `CONTRACT.lock` | zod |
| `backend/` | the hub | contracts |
| `web/` | React dashboard (served by the hub in production) | contracts (types and parsing only) |
| `android/core` | pure-Java client: REST (Retrofit), realtime (OkHttp WS), store, reconnect, DTOs | — |
| `android/app` | Android UI (MVVM) | `:core` |
| `harness/` | smoke, E2E, cross-client, chaos, load | contracts, built backend |

## 3. Backend layout

| Path | Contents | Owner |
|---|---|---|
| `src/core/` | **Ports**: `Repositories` (sync, transactional), `DeviceAdapter` + `AdapterContext`, `EventBus` + `DomainEvent`, `Clock`/`FakeClock`, `IdGen`, `Rng`, `Logger`, `NexusError`; in-memory repositories (`core/memory`) | coordinator |
| `src/database/` | Drizzle `schema.ts`, `connection.ts` (open + migrate); `repositories/` = SQLite implementation of the ports (BE-001) | coordinator / BE-001 |
| `migrations/` | numbered SQL migrations (drizzle-kit): `0000_initial`, `0001_command_idempotency` | coordinator |
| `src/modules/<name>/` | one folder per module, public surface in `index.ts` | Wave 2–3 workers |
| `src/adapters/<type>/` | device adapters; may import only `core` | BE-004+ |
| `src/websocket/` | `index.ts`: upgrade auth, connections, subscriptions, fan-out, heartbeat, limits, shutdown; `mapping.ts`: bus event → WS message and the `VersionGuard` (BE-008) | BE-008 |
| `src/server/` | `config.ts`, `app.ts` (composition root: wires ports → modules → routes), `http.ts` (Fastify, error envelope, `route()`), `deps.ts` (module conventions) | coordinator |
| `src/index.ts` | entry point: builds the app, listens, prints the startup banner, handles SIGINT/SIGTERM | coordinator / BE-010 |
| `src/cli/` | `user:create`, `user:reset-password`, `db:migrate` | BE-002 |

### Module responsibilities (SRS §3.3 mapping)

| SRS module | Folder | Publishes on bus | Routes |
|---|---|---|---|
| Authentication | `modules/auth` | — | `/auth/*` |
| Device Registry | `modules/devices` | device.created/changed/deleted | `/devices`, `/devices/:id` |
| (grouping) | `modules/groups` | group.changed | `/groups/*` |
| Device Manager | `modules/state` | device.state, device.status | `/devices/:id/state` |
| Command Manager | `modules/commands` | command.completed (also for `rejected`) | `/devices/:id/commands`, `/commands/:id` |
| Protocol Manager | `modules/protocol` | connection.failure | — |
| Discovery | `modules/discovery` | discovery.approved | `/discovery/*` |
| Event Manager | `modules/events` | — (subscribes to the bus and persists loggable events; runs retention) | `/events` |
| Network Manager | `modules/network` | server.status | `/server/info` |
| Realtime | `websocket/` (BE-008) | — (subscribes to the bus and fans out to clients) | `/ws` |
| Automation Engine | `modules/automation` | — | — (stub, post-MVP) |
| Persistence | `database/` | — | — |
| Simulator controls | `adapters/simulator` + `modules/protocol` | — | `/simulator/*` |
| (composition root) | `server/app.ts` | server.started (after every module started) | `/health` |

### Module start and stop order

`app.ts` builds the modules, then starts them in this order. Shutdown stops them in reverse.

| # | Module | On start | Why here |
|---|---|---|---|
| 1 | `events` | runs the first retention pass (not awaited) and the retention timer | It subscribes to the bus when it is **created**, so it logs every event other modules publish while starting. Listed first so it **stops last** and still logs shutdown events |
| 2 | `auth` | creates the bootstrap admin from `NEXUS_BOOTSTRAP_*` if there are no users; starts the hourly expired-session sweep | |
| 3 | `commands` | marks every command left `pending` as `failed` (`INTERNAL`, "server restarted") | before any new command can run |
| 4 | `state` | — | |
| 5 | `devices` | — | |
| 6 | `groups` | — | |
| 7 | `discovery` | — | |
| 8 | `protocol` | connects every adapter, attaches every stored device, then follows `device.created` / `device.deleted` | device statuses are published here, after the log is listening |
| 9 | `websocket` | starts the heartbeat timer and subscribes to the bus | after the modules it fans out for |
| 10 | `network` | — (mDNS and the interface poll start on `listening()`, from the `onListen` hook) | **last, so it stops first**: `server:status shutting_down` goes out while everything else still runs |

After every module has started, `app.ts` publishes `server.started`. Shutdown on SIGINT/SIGTERM (`src/index.ts`):

1. `network.shuttingDown()` publishes `server.status shutting_down` once. The hub sends it to every client.
2. `app.close()`. In Fastify's `preClose` the WebSocket hub closes every socket with 1001 (1 s grace, then terminate). It sends its own `shutting_down` only if none was announced.
3. Fastify's `onClose` hook stops the modules in reverse order (`network` … `events`), then closes the database.

## 4. Key flows

### 4.1 Command (FR-CMD, ADR-0005)

```mermaid
sequenceDiagram
  participant C as Client
  participant H as HTTP
  participant CM as commands
  participant ST as state
  participant PR as protocol
  participant AD as adapter
  participant B as bus → WS + event log
  C->>H: POST /devices/:id/commands {set brightness 80}
  H->>CM: execute(deviceId, request)
  CM->>CM: validate vs capability (exists, writable, type, range)
  alt invalid
    CM-->>H: 422 CAPABILITY_* / VALUE_OUT_OF_RANGE (record: rejected)
  end
  CM->>ST: apply {desired: {brightness: 80}} (version+1)
  ST->>B: device.state
  CM->>PR: dispatch (per-device FIFO, 5 s timeout)
  PR->>AD: executeCommand
  AD-->>PR: ok {reported}
  CM->>ST: apply {reported, clearDesired} (version+1)
  ST->>B: device.state
  CM->>B: command.completed
  H-->>C: 200 CommandRecord {status: succeeded, resultVersion}
```

### 4.2 Realtime sync (FR-RT, ADR-0004)

1. The client connects to `/api/v1/ws`. Authentication happens during the upgrade (cookie or Bearer). A cookie upgrade must carry an `Origin` that matches `Host`; a Bearer upgrade may omit it, but a mismatched one is refused (403). The socket never opens on 401/403.
2. The server sends `server:hello` with its `bootId` and `heartbeatMs`. Before the first `client:subscribe`, a connection gets only `server:hello`, `server:status` and `pong`.
3. The client sends `client:subscribe`, **then** fetches `GET /devices?include=state`.
4. Every state message carries `state.version`. The client keeps only higher versions, so a stale or duplicate event can't overwrite newer state.
5. On disconnect, the client backs off (0.5 s up to 30 s, with jitter) and repeats steps 1–4. A new `bootId` or a `seq` gap means the client throws away its cache and resyncs.

The hub side (BE-008):

- **Fan-out.** The hub subscribes to the bus and maps each domain event to one WS message (`websocket/mapping.ts`; table in [API_GUIDE.md](API_GUIDE.md#messages)). The bus is synchronous, so every connection sees the same order.
- **Ordering guard.** A hub-wide `VersionGuard` drops any state, status or metadata message whose version is not greater than the last one sent for that device (three separate groups, as in the client rule), and everything for a device after `device:deleted`. `command:result` is not guarded.
- **`seq`** is per connection, starting at 1, +1 per message actually sent (filtered messages use no number).
- **Heartbeat.** One timer on the injected Clock every `wsHeartbeatMs` (15 s): a protocol ping to each connection; a connection with no traffic for 2 ticks is terminated; the session is re-checked read-only and a dead session closes with 4001; a send buffer over 1 MiB closes with 4008.
- **Limits.** Incoming frames over `wsMaxPayloadBytes` (64 KiB) close with 1009; malformed client messages close with 4002; unknown client message types are ignored.

### 4.3 Device-originated change (FR-SIM-04/05)

1. The simulator calls `AdapterContext.reportState` or `reportStatus`.
2. The protocol module applies the change through the state module (version+1).
3. The bus carries `device.state` or `device.status`, which goes out over WS and into the event log.

### 4.4 Event log and retention (BE-009)

- The events module maps domain events to `EventRecord`s (`modules/events/mapping.ts`) and appends them as they are published. An append failure is logged, never thrown into the bus.
- Not logged: `group.changed`, `server.status`, desired-only state changes and read-only telemetry drift (a `device.state` is logged only when a writable capability's reported value changed). Payload keys per type: `modules/events/README.md` and [API_GUIDE.md](API_GUIDE.md#events).
- **Retention** runs once at startup (not awaited) and then every `retentionIntervalMs` (1 h) on the injected Clock, never on a write path. It deletes events older than `eventRetentionDays` (30) or beyond the newest `eventRetentionMaxRows` (10 000), finished commands older than 30 days (never `pending`), and expired or revoked sessions. Events and commands go in batches of 500 with a `setImmediate` yield between batches; one pass at a time.

### 4.5 Network (BE-010, ADR-0006)

- Loopback by default: `urls` is the loopback URL, no mDNS, no polling.
- `NEXUS_LAN=1` binds `0.0.0.0`. `urls` = private IPv4 addresses (RFC 1918) on real interfaces, `en*` first; loopback, link-local, CGNAT and virtual/VPN interfaces (`utun`, `awdl`, `llw`, `anpi`, `bridge`, `vmnet`, `docker`, `tailscale`, …) are excluded (`modules/network/interfaces.ts`).
- On listen in LAN mode: advertise `_nexus._tcp` (TXT `version`, `protocol`, `api`; no secrets) and poll the interfaces every 10 s; a changed URL list publishes `server.status` (`ok`, or `degraded` when empty).
- The startup banner (`modules/network/banner.ts`, printed by `src/index.ts`) shows each LAN URL with a terminal QR code of `nexus://connect?url=<url>`. URL only, never a token. The QR is drawn offline (`uqr`).

## 5. Cross-cutting rules

| Topic | Rule |
|---|---|
| Time and randomness | Injected `Clock` and `Rng` only. ESLint bans `Date.now`/`Math.random` in modules, adapters and the WS hub |
| Ids | Prefixed ULIDs (`dev_…`). Monotonic, so the id doubles as the paging cursor |
| Errors | Modules throw `NexusError(code)`; one Fastify error handler maps it to `{error: ErrorBody}` + `ERROR_HTTP_STATUS[code]` |
| Validation | Request bodies use the strict zod schemas from contracts (unknown keys → 400). Responses are validated against contract schemas in tests |
| Transactions | `Repositories.transaction()` wraps every multi-row change; the version bump sits in the same transaction |
| Security | Every route needs auth except `/health` and `/auth/login`. The route-conformance test compares the server's routes with `ROUTES`. Cookie writes and cookie WS upgrades need a matching `Origin` (ADR-0003, BE-008) |
| Network | Loopback by default; LAN only with `NEXUS_LAN=1` (ADR-0006) |

## 6. Extending

- **New adapter (MQTT, HTTP, BLE):** see [ADAPTER_GUIDE.md](ADAPTER_GUIDE.md).
  1. Implement `DeviceAdapter` in `src/adapters/<type>/`.
  2. Register its factory in `app.ts`.
  3. Clients and contracts stay as they are: `AdapterType` already lists `mqtt`, `http` and `bluetooth`.
- **New endpoint or field:** file a CCR. The coordinator edits `contracts/` and regenerates (`scripts/contract-lock.sh --update`). Fixtures and DTOs fail until they're updated.
- **Schema change:** file a CCR. Edit `schema.ts`, then run `pnpm --filter @nexus/backend db:generate` for a new numbered migration. G5 fails if the migration is missing.
