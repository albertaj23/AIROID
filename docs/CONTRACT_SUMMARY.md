# Contract summary for review (checkpoint H2 → M1)

The one-page version of what Wave 2 will build against. Full detail: [API_SPECIFICATION.md](API_SPECIFICATION.md) (generated), [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md), [ARCHITECTURE.md](ARCHITECTURE.md), ADR-0003…0007. Once approved, this is frozen as `contracts-v1`, and any change needs a contract change request (CCR).

## What a device looks like

```json
{
  "id": "dev_01JF8Z3W5Q9V2K7M4N6P8R0001", "name": "Bedroom Light", "type": "light",
  "status": "online", "connection": "simulator",
  "capabilities": [
    { "name": "power", "type": "boolean", "writable": true },
    { "name": "brightness", "type": "integer", "min": 0, "max": 100, "unit": "%", "writable": true }
  ],
  "metadata": { "room": "bedroom" }, "adapterConfig": { "profile": "light" },
  "groupIds": ["grp_…"], "rev": 2, "createdAt": "…", "updatedAt": "…",
  "state": { "version": 7, "reported": { "power": true, "brightness": 40 }, "desired": {}, "updatedAt": "…" }
}
```

- **Device types:** light, switch, plug, sensor, thermostat, speaker, generic.
- **Capability types:** boolean, integer (min/max/step/unit), number, enum (values), string (maxLength). Each one is writable or read-only.
- **`reported` vs `desired`:** `reported` is what the device has confirmed. `desired` is a value a command asked for that the device hasn't confirmed yet. Clients can show "pending" from it.
- **`version`:** goes up by one on every state or status change. A client keeps only the highest version it has seen, so an old or duplicate message can't overwrite newer state.

## Endpoints (26, all under `/api/v1`)

| Area | Endpoints |
|---|---|
| Public | `GET /health`, `POST /auth/login` |
| Auth | `POST /auth/logout`, `GET /auth/me` |
| Devices | `GET /devices[?include=state&type=&groupId=]`, `POST /devices`, `GET/PATCH/DELETE /devices/:id`, `GET /devices/:id/state` |
| Commands | `POST /devices/:id/commands` (`{type:"set",capability,value}` or `{type:"toggle",capability}`, each with an optional `idempotencyKey` since 1.1.0), `GET /devices/:id/commands`, `GET /commands/:id` |
| Groups | `GET/POST /groups`, `PATCH/DELETE /groups/:id`, `PUT /groups/:id/members` |
| Discovery | `POST /discovery/scan`, `GET /discovery/candidates`, `POST /discovery/candidates/:id/approve`, `…/reject` |
| Events | `GET /events?limit=&before=&deviceId=&type=` |
| Server | `GET /server/info` (version, bootId, LAN URLs) |
| Simulator | `GET /simulator/profiles`, `POST /simulator/devices/:id/connectivity` |

- **11 endpoints come from SRS §6.2.** The other 15 are additions for groups, discovery approval, command history, server info and the simulator.
- **Commands:**
  - A valid command returns **200** with the final result: `succeeded`, `failed` or `timed_out`, plus an error.
  - An invalid command returns **422**: unknown or read-only capability, or a value out of range.
  - **202** means the command is still running after 8 s; the result then arrives over the WebSocket.
- **Errors** are always `{ "error": { "code", "message", "details?" } }`, with one of 14 fixed codes.

## Realtime (`/api/v1/ws`)

- **Server → client:**
  - `server:hello` (bootId, heartbeat)
  - `device:updated` (state + changed names)
  - `device:status`
  - `device:created` / `device:changed` / `device:deleted`
  - `group:changed`
  - `command:result`
  - `server:status`
  - `pong`
- **Envelope:** every message has `{ type, id, ts, seq, bootId, data }`.
- **Client → server:** `client:subscribe` (all, or a list of devices) and `client:ping`.
- **Reconnect:** back off from 0.5 s up to 30 s, subscribe first, then fetch a snapshot. If `bootId` changes, the client reloads everything.

## Login

- **First admin:** created on the Mac with `pnpm nexus user:create`. There's no sign-up page.
- **Web:** gets an HttpOnly cookie that page scripts can't read.
- **Android:** gets a token that it sends as `Authorization: Bearer`.
- **Sessions:** last 30 days and are extended while in use. Logout ends the session.
- **Login attempts:** limited to 10 per minute.

## Database (SQLite)

The 8 SRS tables are kept, plus `sessions`. Columns added beyond SRS §7:
- `devices.adapter_config` and `devices.rev`
- `device_states.desired`
- `commands.error` and `commands.result_version`
- `device_capabilities.position`
- group timestamps

Command and event history survives deleting a device.

## Decisions that are yours to veto

1. **Additions beyond the SRS:** 15 extra endpoints and 6 extra WebSocket events, listed above.
2. **Plain HTTP on the LAN for the MVP,** with TLS as the first post-MVP item (ADR-0006).
3. **A single admin role in the MVP.** Multiple users with different rights come later.
4. **Adapter types:** `simulator` is the only working adapter. `mqtt`, `http` and `bluetooth` are already accepted names but return `ADAPTER_UNAVAILABLE`.
5. **Fixed capabilities:** a device's capabilities can't be edited after registration. To change them, remove the device and register it again.

## Since this checkpoint: networks (contract 2.2.0, additive)

Devices, groups, user groups and history belong to a network, and admin is a role per network. Objects gain an optional `networkId`, `access` gains `networks`, and `/networks` and `/hub/networks` are new. See [API_GUIDE.md](API_GUIDE.md) and ADR-0015. Upgrading moves everything into "Home"; the database is first copied to `nexus.db.before-0008`.

## Since then: sign-up and codes (contract 2.3.0, additive)

Anyone who can reach the hub may sign up (`POST /auth/signup`, off with `NEXUS_SIGNUP=off`). A hub code lets an account create a network; a join code lets it join one. `SetupStatus` gains `signupOpen`, creating a network takes `hubCode` and returns `joinCode`. See [API_GUIDE.md](API_GUIDE.md) and ADR-0016.

## Since then: the online hub (contract 2.4.0, additive)

A 2.3.0 client keeps working: every new request field and response field is optional, and Google sign-in offers sign-up only to a client that sends `offerSignup`.

- **Accounts:** `POST /auth/forgot`, `/auth/email`, `/auth/email/resend`, `/auth/email/verify`, `DELETE /auth/me`, optional `email` at sign-up, `pendingEmail`, `SetupStatus.recovery`, `emailRequired`, `hosted`.
- **Google:** `POST /auth/google/nonce`, `/auth/google/signup/info`, `/auth/google/signup`; `/auth/google/token` may answer `{signup}`.
- **Activity:** `activityAccess` on a network, `canSeeActivity` per member, `actor` on events and commands.
- **Home bridges:** `GET/POST /networks/:id/bridges`, `DELETE …/:bridgeId`.

These are declared now and built by later cards. Until then each new route, and the two activity switches, answer 409 `CONFLICT` "This is not available on this hub yet". See ADR-0018 to ADR-0020.
