# Nexus

> **New here? Start with [docs/HANDBOOK.md](docs/HANDBOOK.md)**: build, run, accounts and invites, CLI and curl recipes, the Android app, and how to test everything yourself.


Nexus is a local-first device hub. One Node.js process on a Mac keeps a registry of devices, their state and command history in SQLite, and serves a REST API, a WebSocket for live updates and a web dashboard. A native Android app controls the same devices over the local network. It needs no internet and no cloud account. The MVP ships with simulated devices (lights, plugs, thermostats, sensors, speakers); real protocols plug in as adapters later.

## Quick start

Needs Node 26, pnpm and the Xcode command line tools. Details: [docs/SETUP_MAC.md](docs/SETUP_MAC.md).

```bash
pnpm install --frozen-lockfile
pnpm build                                        # contracts, backend, web
pnpm nexus user:create --username admin           # first admin; asks for a password (10+ characters)
pnpm start                                        # local only, on 127.0.0.1:3000
```

Open <http://127.0.0.1:3000> and sign in.

For phones on the same Wi-Fi or hotspot, start in LAN mode. The hub prints its LAN URLs and a QR code for each (the URL only, never a token):

```bash
NEXUS_LAN=1 pnpm start
```

Then install the Android app: [docs/SETUP_ANDROID.md](docs/SETUP_ANDROID.md).

## Guides

| Guide | For |
|---|---|
| [SETUP_MAC.md](docs/SETUP_MAC.md) | Install, first admin, start, LAN mode, configuration, data and backups, logs, upgrades |
| [SETUP_WEB.md](docs/SETUP_WEB.md) | Using the dashboard, sign-in and cookies, the dev server |
| [SETUP_ANDROID.md](docs/SETUP_ANDROID.md) | Building and installing the app, connecting it to the hub, cleartext HTTP |
| [TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Firewall, hotspots and client isolation, IP changes, `adb reverse`, 403/4001, passwords, SQLite locks |
| [API_GUIDE.md](docs/API_GUIDE.md) | Using the REST API and the WebSocket |
| [ADAPTER_GUIDE.md](docs/ADAPTER_GUIDE.md) | Writing a device adapter |

## Reference

- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Frontend architecture and design system: [docs/FRONTEND_ARCHITECTURE.md](docs/FRONTEND_ARCHITECTURE.md)
- API reference (generated from the contracts): [docs/API_SPECIFICATION.md](docs/API_SPECIFICATION.md) · contract summary: [docs/CONTRACT_SUMMARY.md](docs/CONTRACT_SUMMARY.md)
- Database: [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
- Decisions: [docs/decisions/](docs/decisions/) (ADR-0001 onward)
- Requirements: [docs/SRS.md](docs/SRS.md)
- How it is being built: [docs/EXECUTION_PLAN.md](docs/EXECUTION_PLAN.md) · tasks: [docs/TASK_LEDGER.md](docs/TASK_LEDGER.md) · agent rules: [docs/AGENT_GUIDELINES.md](docs/AGENT_GUIDELINES.md)
- Toolchain versions: [docs/TOOLCHAIN.md](docs/TOOLCHAIN.md) · gate history: [docs/STABILITY_LOG.md](docs/STABILITY_LOG.md)

## Project layout

| Path | Contents |
|---|---|
| `contracts/` | zod schemas: the single source of truth for REST bodies, WebSocket messages, errors and ids. Generates OpenAPI, JSON Schema and `docs/API_SPECIFICATION.md`; golden fixtures |
| `backend/` | The hub: Fastify + SQLite. `src/modules/` (auth, devices, groups, state, commands, protocol, discovery, events, network), `src/websocket/`, `src/adapters/simulator/`, `src/cli/`, `migrations/` |
| `web/` | React dashboard, served by the hub from `web/dist/` |
| `android/` | Java app: `:core` (REST, WebSocket, store, reconnect) and `:app` (UI) |
| `harness/` | Smoke (G7), web E2E and offline scan (G8), cross-client (G9); chaos and load later |
| `scripts/` | `doctor.sh`, `verify.sh` (gates), `check-scope.mjs`, `contract-lock.sh` |
| `docs/` | Guides, reference, ADRs, plan and ledger |

## Commands

| Command | Does |
|---|---|
| `pnpm build` | Build contracts, backend and web |
| `pnpm start` | Run the built hub (`node backend/dist/index.js`) |
| `pnpm dev` | Run the hub from source with reload (same `data/` as `pnpm start`) |
| `pnpm --filter @nexus/web dev` | Dashboard dev server on <http://localhost:5173>, proxied to the hub |
| `pnpm nexus <command>` | Admin CLI: `user:create`, `user:reset-password`, `db:migrate` |
| `pnpm test` | Unit tests of every package |
| `scripts/doctor.sh` | Check what the hub needs (`--dev`: the full contributor toolchain) |

## Gates

Every change is checked by `scripts/verify.sh`. It writes a JSON report to `reports/`.

```bash
scripts/verify.sh --level fast     # pre-commit: doctor, static checks, unit tests, contract
scripts/verify.sh --level merge    # merge gate: + frozen install, build, Android, integration, smoke
scripts/verify.sh --level full     # milestone gate: + G8 web E2E and offline scan, G9 cross-client
```

Limit a run with `--scope contracts|backend|web|harness|android`. G8 runs for scopes `all`, `web` and `harness`; G9 only for `all`. G10–G12 (chaos/load, requirement trace, Android UI) arrive in Wave 4 and are skipped for now. The gates are described in [docs/EXECUTION_PLAN.md](docs/EXECUTION_PLAN.md) §7.

The suites behind G7–G9 can be run on their own, after `pnpm build`. Each starts its own hub on a free port with a temporary data directory, and Playwright uses the installed Google Chrome (no browser download):

```bash
pnpm --filter @nexus/harness smoke          # G7: REST + WebSocket smoke on the production build
pnpm --filter @nexus/harness e2e            # G8: Playwright E2E of the dashboard
pnpm --filter @nexus/harness offline-scan   # G8: every page loads with all non-loopback requests blocked
pnpm --filter @nexus/harness cross          # G9: web (Playwright) and Android :core (Gradle) against one hub
```

`cross` needs JDK 17 and the Android SDK (it runs `./gradlew :core:integrationTest`). To run the Android client tests against a hub you started yourself, see [docs/SETUP_ANDROID.md](docs/SETUP_ANDROID.md#integration-tests-against-a-real-hub).
# AIROID
