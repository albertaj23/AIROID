# Triage: external review of the SRS/WBS (2026-12-23)

Another agent reviewed the original SRS and WBS. The review was written against the SRS text, not against this repository. Each claim below was checked against the code at `w2-green` (59385dc).

Legend: **Done** = already built and tested. **Gap** = real, now on a Wave 3 card. **Deferred** = valid, but not MVP; the reason is given. **Not applicable** = the suggestion can't work as written.

## 1. Contract gaps

| Claim | Verdict | Where it stands |
|---|---|---|
| Auth mechanism undefined; WS token in query string | Done | ADR-0003: DB-backed opaque tokens (sha256 in `sessions`), revocable; web cookie, Android Bearer. The WS authenticates during the upgrade by cookie or Bearer header (EXECUTION_PLAN §4); no query-string tokens. Gap carried to BE-008: an Origin check on cookie upgrades. |
| Missing endpoints (`/auth/me`, groups, discovery, command history, simulator) | Done | All exist in `contracts/src/api.ts` (26 routes). |
| Desired vs reported state | Done | `DeviceState {version, reported, desired}` (ADR-0004). |
| No error envelope | Done | Fixed `{error:{code,message,details,requestId}}` with 14 codes (`contracts/src/error.ts`). Not RFC 9457, by choice. |

## 2. Architecture

| Claim | Verdict | Where it stands |
|---|---|---|
| Adapter is pull-only | Done | `AdapterContext.reportState/reportStatus/reportFailure` push changes (ADR-0005). |
| Adapter has no `discover()` hook | Deferred | Discovery lives in the discovery module (simulated + mDNS). A per-protocol `discover?()` can be added later as an optional method without breaking adapters. |
| Ordering relies on timestamps | Done | Per-device `version`, per-connection `seq`, `bootId`; a gap forces a snapshot resync (ADR-0004). |
| Capability taxonomy too thin | Mostly done | boolean, integer, number (min/max/step/unit), enum, string, plus a `writable` flag. **Deferred:** an `action` type (stateless trigger). **Gap:** clients must still show a device that has a capability type they don't know. Today a new type would fail response parsing; on WEB-006 and AND-003. |
| Command idempotency | **Gap** | No idempotency key. A retried `toggle` on a flaky hotspot flips twice. New card CCR-REV-001. |
| Per-device serialisation, lifecycle states, timeout | Done | FIFO per device; `pending/succeeded/failed/timed_out/rejected`; 5 s timeout; `failPending` on restart (ADR-0005). |
| Slider floods (coalescing) | Done | Both clients send on release, not on drag (web `onPointerUp`/`onKeyUp`/`onBlur`; Android `onStopTrackingTouch`). |

## 3. Network, macOS, Android

| Claim | Verdict | Where it stands |
|---|---|---|
| Android blocks cleartext | Done | `network_security_config` permits cleartext; accepted risk in ADR-0006, TLS + fingerprint pinning first post-MVP. |
| Scope cleartext to RFC 1918 ranges | Not applicable | Android's `domain-config` matches host names and IP literals only, not CIDR ranges, so a "private subnets only" rule can't be written. |
| Phone-as-hotspot: ConnectivityManager reports offline | **Gap (bug confirmed)** | `RealtimeClient.networkLost()` closes the socket, sets OFFLINE and waits for `networkAvailable()`. If the phone hosts the hotspot with mobile data off, no default network returns, so the app never reconnects although the Mac is reachable. On AND-003. |
| AP/client isolation | Planned | NET-002 tests both directions; manual-IP fallback. **Gap:** document `adb reverse tcp:3000 tcp:3000` (DOC-001). |
| Typing the IP after every DHCP change | **Gap** | New: LAN URLs as a QR code in the terminal and web UI, encoding a `nexus://connect?url=…` link the app opens (no camera library needed: the phone's camera app reads it). Android also finds hubs via `NsdManager` (mDNS, already advertised by BE-010). On BE-010, WEB-006, AND-003. |
| Half-open sockets, heartbeats, background | Done | `client:ping` every `heartbeatMs`, watchdog at 2× heartbeat, backoff with jitter, `ForegroundTracker` stops the socket in background and resyncs on return. Carried: OkHttp 15 s read timeout vs heartbeat (AND-003). |
| macOS firewall | Planned | `net-check.sh` in Wave 5 reports the state and the allow command (risk register). |
| `docker/` on macOS breaks mDNS | **Gap (docs)** | No `docker/` exists. DOC-001 states Docker is not the macOS runtime. |

## 4. Database and security

| Claim | Verdict | Where it stands |
|---|---|---|
| WAL, foreign keys, busy timeout | Done | `connection.ts`: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`. |
| Indexes and cascades; keep audit history | Done | `(device_id, created_at)` and `(device_id, timestamp)` indexes; cascades on capabilities, state, members; `commands` and `device_events` have no foreign key, so history survives a device delete. |
| Unbounded growth | **Gap** | No retention. On BE-009: prune events and final commands older than 30 days or beyond 10 000 rows, plus expired sessions. |
| Open registration | Done | There is no registration endpoint. The first admin comes from the CLI or env bootstrap. |
| Login rate limit, argon2id | Done | 10/min; `@node-rs/argon2` ships prebuilt binaries for macOS and linux-arm64 (Raspberry Pi), so no native build step. |
| WS payload cap | **Gap** | HTTP `bodyLimit` is 256 KiB; the WS has no frame cap yet. On BE-008: 64 KiB, close 1009. |

## 5–6. Process and ADRs

All already in place: OpenAPI 3.1 + JSON Schema + golden fixtures shared by backend, web and Android (ADR-0002, `CONTRACT.lock`); the Android stack fixed in ADR-0001 and EXECUTION_PLAN §3 (XML views, MVVM with ViewModel/LiveData, Retrofit/OkHttp/Gson, Keystore-encrypted token, minSdk 26); the dependency graph runs web and Android in parallel against the simulator since Wave 2; the shared `contracts/` workspace. The six proposed ADRs map to ADR-0001…0007.
