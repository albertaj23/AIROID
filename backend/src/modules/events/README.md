# Event log (BE-009)

The events module subscribes to the in-process bus and appends one `EventRecord`
(`contracts/src/event.ts`) for every domain event that maps to a contract `EventType`
(FR-LOG-01…04). Clients read it with `GET /api/v1/events`.

## Reading the log

`GET /api/v1/events?limit=&before=&deviceId=&type=` (auth required)

- Newest first. `limit` is 1–200 (default 50).
- Paging: pass the previous page's `nextCursor` as `before`. No `nextCursor` means there are no more items.
- `deviceId` and `type` filter, and you can combine them. An unknown `type` or a malformed id returns 400 `VALIDATION_FAILED`.
- Events outlive their device. A removed device's history stays until retention prunes it.
- Command history per device is `GET /devices/:id/commands` (commands module). This log only
  records command **outcomes**.

## Payload keys per event type

Every record has `id`, `type`, `timestamp` (when the change happened) and `payload`. A record has `deviceId` whenever a
device is involved. Keys marked *opt.* can be absent (ADR-0007: absent, never `null`). Clients must
ignore payload keys they don't know, because new keys may be added.

| `type`                  | Source bus event                          | `deviceId` | `payload` keys                                                                                                                                        |
| ----------------------- | ----------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `device.registered`     | `device.created`                          | yes        | `name`, `type` (DeviceType), `connection` (AdapterType)                                                                                               |
| `device.updated`        | `device.changed` (rename, metadata, groups) | yes      | `name`, `type`, `rev`                                                                                                                                 |
| `device.removed`        | `device.deleted`                          | yes        | `name`, `type`                                                                                                                                        |
| `device.state_changed`  | `device.state` (see rule below)           | yes        | `changed` (capability names, sorted), `values` (`{capability: value}` for each name in `changed`), `version`                                       |
| `device.status_changed` | `device.status`                           | yes        | `status` (`online`/`offline`/`unknown`), `version`                                                                                                     |
| `command.succeeded`     | `command.completed`, status `succeeded`   | yes        | `commandId`, `commandType` (`set`/`toggle`), `capability`, `value` *opt.* (the value set; for `toggle` the value it produced), `resultVersion` *opt.* |
| `command.failed`        | `command.completed`, status `failed` / `timed_out` / `rejected` | yes | `commandId`, `commandType`, `capability`, `value` *opt.* (`set` only), `status`, `error.code`, `error.message`                                  |
| `connection.failure`    | `connection.failure` (adapter `reportFailure`) | *opt.* | `adapter`, `error.message`                                                                                                                           |
| `discovery.approved`    | `discovery.approved`                      | yes (the new device) | `candidateId`                                                                                                                               |
| `server.started`        | `server.started`                          | no         | `bootId`, `version`                                                                                                                                   |

Not logged: `group.changed` and `server.status`. They are realtime only (WebSocket).

Failures always use `payload.error.message`, so a client can show any failure the same way.
`command.failed` also has `error.code` (`contracts/src/error.ts`).

Examples:

```json
{ "type": "device.state_changed", "deviceId": "dev_…",
  "payload": { "changed": ["brightness", "power"], "values": { "brightness": 70, "power": true }, "version": 12 } }
{ "type": "command.failed", "deviceId": "dev_…",
  "payload": { "commandId": "cmd_…", "commandType": "set", "capability": "brightness", "value": 80,
               "status": "timed_out", "error": { "code": "ADAPTER_TIMEOUT", "message": "Device did not answer within 5000 ms" } } }
```

### `device.state_changed` rule

A state change is logged only when **at least one writable capability's reported value changed**.
When one is logged, the payload lists every changed value, read-only ones too (for example, a plug's
`power_w` next to `power`). These changes are not logged:

- changes to `desired` only (a command was accepted or cleared; the command outcome is logged instead),
- changes that only touch **read-only telemetry** (sensor `temperature_c` / `humidity_pct`,
  thermostat `current_c`, plug `power_w` drift).

Why: simulated sensors drift every 5 s by default. With the 10 000-row cap, logging telemetry would
push registrations and command outcomes out of the log within hours. Live telemetry reaches clients
over the WebSocket (`device:updated`) and `GET /devices/:id/state`.

## Retention

The module prunes once at startup, then every `NEXUS_RETENTION_INTERVAL_MS` (default 1 h). It never prunes on a write path. Each run:

- deletes events older than `NEXUS_EVENT_RETENTION_DAYS` (default 30), and all but the newest
  `NEXUS_EVENT_RETENTION_MAX_ROWS` (default 10 000),
- deletes finished commands (any status except `pending`) older than the same number of days. This also frees their
  idempotency keys (CCR-REV-001),
- deletes expired and revoked sessions.

Events and commands are deleted 500 rows at a time, with a `setImmediate` yield between batches. A
summary line is logged when anything was deleted. Only one pass runs at a time. `stop()` clears the
timer and waits for the running pass, which stops after its current batch.
