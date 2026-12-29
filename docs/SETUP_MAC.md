# Set up the Nexus hub on a Mac

The hub is one Node.js process. It serves the REST API, the WebSocket and the web dashboard on one port, and keeps its data in one SQLite file. This guide covers install, first start, LAN mode for phones, configuration, logs, backups and upgrades.

Related guides: [SETUP_WEB.md](SETUP_WEB.md) (dashboard), [SETUP_ANDROID.md](SETUP_ANDROID.md) (phone app), [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## 1. Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| macOS | Apple silicon, tested on macOS 26.2 | everything |
| Node.js | 26 (`package.json` allows 22 or later) | the hub |
| pnpm | 12 (the repo was pinned with 12.30.1; `doctor.sh` accepts 9 or later) | install and build |
| Xcode command line tools | any | native modules (`better-sqlite3`, `@node-rs/argon2` ship prebuilt binaries, but `doctor.sh` checks for the tools) |
| JDK 17 | `openjdk@17` | **Android builds only** |
| Android SDK, `adb` | see [TOOLCHAIN.md](TOOLCHAIN.md) | **Android builds only** |
| gitleaks | 8.x | **contributors only** (commit hook and gate G2) |

Install with Homebrew:

```bash
brew install node pnpm
xcode-select --install          # skip if already installed
# Only if you build the Android app:
brew install openjdk@17
```

Check the toolchain:

```bash
scripts/doctor.sh
```

`doctor.sh` checks what running the hub needs (Node, pnpm, git, disk space). The Android SDK, JDK 17, `adb` and gitleaks are only reported as warnings. To require the full contributor toolchain, as the verify gates do, run `scripts/doctor.sh --dev`. It also reports whether port 3000 is free and the macOS firewall state.

## 2. Install and build

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` builds `contracts`, `backend` and `web` in order. The hub is `backend/dist/index.js`. The dashboard is `web/dist/`, and the hub serves it.

## 3. Create the first admin

Passwords must be 10 to 256 characters. Usernames are 1 to 64 characters: letters, digits, `.`, `_` and `-`. There is no open sign-up: the first account is created once, and every later account comes from an admin (ADR-0008).

### Option A: in the dashboard (first run)

Start the hub and open it. While no account exists, the dashboard shows **Create your admin account** instead of sign-in.

- **On this Mac** (`http://127.0.0.1:3000`), no code is needed.
- **From another device** (a phone or another computer, LAN mode), you also need the **setup code** the hub prints in its terminal at startup, under "First run". It works once, and it changes every time the hub starts until the account exists. It is never logged, served, or put in a QR code.

Once the admin exists, the setup page is gone for good.

### Adding more people

An admin opens **Admin › Users → Invite someone** and enters a username, email and role. The hub emails a single-use join link (48 hours); without a mail setup it shows the link for you to share. Admins can also disable, reset and remove users, and change roles. Members use what their user groups grant; only admins manage users. The last admin can't be demoted or removed.

### Option B: the CLI

All commands below use the default data directory `data/` at the repository root (see [section 7](#7-data-directory)). The CLI always creates an admin.

Hidden prompt, asked twice:

```bash
pnpm nexus user:create --username admin
```

Without a terminal, read the password from standard input:

```bash
printf '%s' 'change-me-please' | pnpm nexus user:create --username admin --password-stdin
```

Or from the environment:

```bash
NEXUS_ADMIN_PASSWORD='change-me-please' pnpm nexus user:create --username admin
```

The CLI checks for a password in this order: `--password-stdin`, then `NEXUS_ADMIN_PASSWORD`, then the hidden prompt. It prints `Created admin user "admin" (usr_…)`. Creating a name that already exists fails with exit code 1.

Other commands:

```bash
pnpm nexus --help
pnpm nexus db:migrate                                   # create or upgrade the database only
pnpm nexus user:reset-password --username admin         # see TROUBLESHOOTING.md
```

### Option C: bootstrap from the environment

When the hub starts and the database has **no users at all**, it creates one from these variables:

```bash
NEXUS_BOOTSTRAP_USER=admin NEXUS_BOOTSTRAP_PASSWORD='change-me-please' pnpm start
```

- If any user already exists, the variables are ignored.
- A password shorter than 10 characters stops the hub at startup with `NEXUS_BOOTSTRAP_PASSWORD rejected: …`.
- Remove the variables once the user exists. They are a secret in your shell history and environment.

## 4. Start the hub (local only)

```bash
pnpm start
```

Open <http://127.0.0.1:3000> and sign in.

By default the hub listens on `127.0.0.1:3000` only. Nothing else on the network can reach it (ADR-0006). The startup printout says so:

```text
Nexus 0.1.0 is running.
Local-only mode (NFR-SEC-07): reachable from this Mac only.
  http://127.0.0.1:3000
Set NEXUS_LAN=1 to let phones on your Wi-Fi or hotspot connect.
```

Stop the hub with Ctrl-C (SIGINT) or SIGTERM. Connected clients get a `server:status` message with `shutting_down`, then their WebSocket closes with code 1001. Commands still `pending` at shutdown are marked `failed` (`INTERNAL`, "server restarted") on the next start. Sessions are kept in the database, so signed-in clients stay signed in across restarts.

Check that the hub is up:

```bash
curl -s http://127.0.0.1:3000/api/v1/health
```

## 5. LAN mode for phones

Phones need the hub on the network:

```bash
NEXUS_LAN=1 pnpm start
```

In LAN mode the hub:

- binds `0.0.0.0` (this overrides `NEXUS_HOST`);
- lists one URL per private IPv4 address (10/8, 172.16/12, 192.168/16) on real interfaces, Wi-Fi and Ethernet (`en*`) first. It leaves out loopback, link-local, CGNAT and virtual or VPN interfaces (`utun`, `awdl`, `vmnet`, `docker` and others). A macOS `bridge*` address (Internet Sharing, when the phone joins the Mac's hotspot) is listed last; `bridge*` addresses in 192.168.64.0/24, Apple's virtual-machine network, are left out;
- advertises `_nexus._tcp` over mDNS (Bonjour) with TXT `version`, `protocol` and `api`;
- checks the interfaces every 10 s. When the URL list changes, it logs `hub URLs changed` and sends `server:status` to every client.

The startup printout shows each URL, its pairing link and a QR code of that link:

```text
Nexus 0.1.0 is running.
LAN mode: open one of these addresses on your phone, or scan its QR code in the Nexus app.
Also advertised on the network as _nexus._tcp (mDNS/Bonjour).

  http://192.168.1.20:3000
  nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000
  (QR code)

If the phone cannot connect, allow incoming connections for Node in the macOS firewall
and make sure the Wi-Fi/hotspot does not isolate clients.
```

The QR code and the link hold **only the hub URL**. They never contain a token, a username or a password, so a photo of the screen gives nobody access. You still sign in on the phone.

If the Mac has no private IPv4 address yet, the printout says `LAN mode is on, but this Mac has no private IPv4 address on Wi-Fi or Ethernet yet.` Join a network. The hub notices within 10 s and announces the new URL to connected clients. The terminal QR code is printed once at startup. After an IP change, use the dashboard's **Connect a phone** page (`/connect`), which shows the current addresses as QR codes and refreshes when they change ([SETUP_WEB.md](SETUP_WEB.md#connect-a-phone)), or read `GET /api/v1/server/info`.

LAN traffic is plain HTTP. On a shared or untrusted network, others on it can read the session token and the traffic (ADR-0006, accepted risk for the MVP). Use LAN mode on networks you trust, and turn it off when you don't need it.

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for the firewall, hotspots, client isolation and the USB fallback.

## 6. Configuration

The hub reads environment variables when it starts. An out-of-range integer stops the hub with a message such as `NEXUS_WS_HEARTBEAT_MS must be an integer 1000-120000, got "500"`.

| Variable | Default | Allowed | Meaning |
|---|---|---|---|
| `NEXUS_HOST` | `127.0.0.1` | `127.0.0.1`, `::1` or `localhost` | Bind address in local mode; empty means the default. Any other address is refused at startup: use `NEXUS_LAN=1` to put the hub on the network. Ignored when `NEXUS_LAN` is on |
| `NEXUS_PORT` | `3000` | 0–65535 | Port. `0` picks a free port |
| `NEXUS_LAN` | off | `1` or `true` turns it on | Bind `0.0.0.0`, print LAN URLs and QR codes, advertise mDNS |
| `NEXUS_DATA_DIR` | `<repo>/data` | a path | Directory of `nexus.db`. A relative path is resolved against the current directory |
| `NEXUS_LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | Log level |
| `NEXUS_WEB_DIST` | `web/dist` in the repo | a path | Directory of the built dashboard. If it has no `index.html`, the hub serves the API only |
| `NEXUS_SIM_SEED` | empty (random) | a number | Seed for simulated devices, for repeatable runs |
| `NEXUS_COMMAND_TIMEOUT_MS` | `5000` | 100–120000 | Time an adapter has to answer a command before it is `timed_out` |
| `NEXUS_COMMAND_WAIT_MS` | `8000` | 100–120000 | Time `POST /devices/:id/commands` waits before answering `202 pending` |
| `NEXUS_WS_HEARTBEAT_MS` | `15000` | 1000–120000 | WebSocket heartbeat interval |
| `NEXUS_WS_MAX_PAYLOAD_BYTES` | `65536` | 1024–1048576 | Largest incoming WebSocket frame. Bigger frames close the socket with 1009 |
| `NEXUS_EVENT_RETENTION_DAYS` | `30` | 1–3650 | Events and finished commands older than this are deleted |
| `NEXUS_EVENT_RETENTION_MAX_ROWS` | `10000` | 100–10000000 | Only the newest this-many events are kept |
| `NEXUS_RETENTION_INTERVAL_MS` | `3600000` | 1000–86400000 | How often retention runs (also once at startup) |
| `NEXUS_BOOTSTRAP_USER`, `NEXUS_BOOTSTRAP_PASSWORD` | unset | see [section 3](#option-c-bootstrap-from-the-environment) | First admin, created only when there are no users |
| `NEXUS_ADMIN_PASSWORD` | unset | 10–256 characters | Password for the `pnpm nexus user:*` commands |
| `NEXUS_DEV_BACKEND` | `http://127.0.0.1:3000` | a URL | Web dev server only: where Vite proxies `/api` ([SETUP_WEB.md](SETUP_WEB.md)) |

The fixed limits are not configurable: login is limited to 10 attempts per minute per IP, request bodies to 256 KiB, sessions last 30 days and slide while in use.

### Using a `.env` file

`.env.example` lists every variable. The hub (`pnpm start`, `pnpm dev`) and the CLI (`pnpm nexus`) load `.env` from the repository root at startup, if it exists. Variables already set in your shell win over the file. To use another file, set `NEXUS_ENV_FILE`.

```bash
cp .env.example .env            # then edit .env
pnpm start
```

Do not commit `.env`; it is in `.gitignore`.

## 7. Data directory

Everything the hub stores is in `NEXUS_DATA_DIR` (default `data/` at the repository root):

| File | Contents |
|---|---|
| `nexus.db` | SQLite database: users, sessions, devices, state, groups, commands, events |
| `nexus.db-wal`, `nexus.db-shm` | SQLite write-ahead log files. They belong to `nexus.db`; never delete them while the hub runs |

`pnpm start`, `pnpm dev` and `pnpm nexus` all use the same `data/` at the repository root, whichever directory they run from. To keep the database somewhere else, set an absolute path:

```bash
export NEXUS_DATA_DIR="$HOME/nexus-data"
```

What is deleted automatically (retention, once at startup and then every hour):

- events older than 30 days, and all but the newest 10 000 events;
- finished commands (any status but `pending`) older than 30 days;
- expired and revoked sessions.

Read-only telemetry (for example sensor temperature drift) is not written to the event log, so it does not fill it. Details: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md#retention).

### Backups

Stop the hub, then copy the directory:

```bash
cp -R data "data-backup-$(date +%Y%m%d)"
```

Or take a consistent copy while the hub runs, with the `sqlite3` tool that ships with macOS:

```bash
sqlite3 data/nexus.db ".backup 'nexus-backup.db'"
```

To restore, stop the hub, replace `data/nexus.db` with the backup, delete `data/nexus.db-wal` and `data/nexus.db-shm` if present, and start the hub.

The database holds password hashes (argon2id) and session token hashes (sha256), never plain passwords or tokens. Keep backups private anyway.

## 8. Logs

The hub writes JSON log lines (pino) to standard output. The startup printout is plain text on the same stream.

Readable logs while developing:

```bash
node backend/dist/index.js | pnpm --filter @nexus/backend exec pino-pretty
```

Keep a log file:

```bash
node backend/dist/index.js >> nexus.log 2>&1
```

More detail: `NEXUS_LOG_LEVEL=debug`. Useful messages to search for: `login failed`, `websocket connected`, `websocket closed by server`, `hub URLs changed`, `adapter connection failure`, `marked pending commands failed after restart`, `bootstrap admin created`.

## 9. Upgrading

```bash
# stop the hub first (Ctrl-C), and back up data/ (section 7)
git pull
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Database migrations in `backend/migrations/` run automatically whenever the database is opened: at hub start and by every `pnpm nexus` command. To apply them without starting the hub:

```bash
pnpm nexus db:migrate
```

It prints `Database is up to date: <path>/nexus.db`. Applied migrations are recorded in the `__drizzle_migrations` table. There is no downgrade: to go back to an older version, restore the backup you made before upgrading.

## 10. Development mode

```bash
pnpm dev
```

This runs the hub from source with `tsx watch` and restarts it on every change. It uses the same `data/` directory as `pnpm start` (section 7). For the dashboard dev server, see [SETUP_WEB.md](SETUP_WEB.md).

Checks before you commit:

```bash
scripts/verify.sh --level fast
```

## 11. Docker is not the macOS runtime

Run the hub directly on macOS with Node. Do not run it in Docker on a Mac. Docker on macOS runs containers in a Linux VM with its own network, so the hub can't bind the Mac's LAN interfaces, it reports the VM's addresses, and mDNS does not reach the LAN. Docker is meant for CI and, later, for Linux and Raspberry Pi hosts. The repository has no Docker setup yet.
