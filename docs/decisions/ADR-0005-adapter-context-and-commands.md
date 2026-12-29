# ADR-0005 — Adapter push context and command execution semantics
**Status:** Accepted (H1, 2026-12-23)

## Decision
- The SRS `DeviceAdapter` interface is kept as written. Adapters are built with an `AdapterContext { reportState(deviceId, patch), reportStatus(deviceId, status), log, clock }` so a device can push changes it started itself (sensor drift, going offline).
- Commands: `{type:"set", capability, value}` or `{type:"toggle", capability}`.
  1. Validation happens in the command manager before any adapter call: capability exists, is writable, value has the right type and range.
  2. The command is persisted as `pending` and `desired` is set.
  3. Commands for one device run one at a time, in order (FIFO).
  4. The adapter has 5 s by default (`NEXUS_COMMAND_TIMEOUT_MS`).
  5. Success: the reported patch is applied (version+1) and `desired` is cleared.
  6. Failure or timeout: `desired` is cleared and the error is recorded.
- HTTP returns 200 with the final `CommandRecord` (status succeeded|failed|timed_out|rejected). If the request wait limit (default 8 s) is hit first, it returns 202 `pending`, and the result arrives by `command:result`.
- On startup, any command left `pending` becomes `failed` (`INTERNAL`, "server restarted").

## Consequences
FR-CMD-01…07 are covered with one code path. Future MQTT/HTTP/BLE adapters only need to implement the interface and use the context.

## Addendum A-004 (Wave 1)
- `DeviceAdapter` additions to the SRS interface:
  - `type`
  - `attach(device) → status` and `detach(deviceId)`: the protocol module tells the adapter which devices it owns.
  - `getState()` returns the device's values (`StateMap`). Versioning is never the adapter's job.
- `AdapterContext` also has `reportFailure(deviceId?, message)` (FR-LOG-03) and an injected `rng`, so simulators are deterministic.
- Adapters return `CommandResult` (`ok` + `reported`, or `DEVICE_OFFLINE` / `ADAPTER_ERROR` / `CAPABILITY_UNSUPPORTED`). They never throw for expected failures. The command manager enforces timeouts (`ADAPTER_TIMEOUT`).
- **Rejected commands:** validation failures (unsupported or read-only capability, wrong type or range) return HTTP 422 with `error.details.commandId`. The command is persisted as `rejected` (FR-CMD-05). Failures at execution time return HTTP 200 with a `CommandRecord` whose status is `failed` or `timed_out`.
- `toggle` is resolved to `set` (the current reported value, negated) by the command manager before dispatch.

## Addendum CCR-REV-001 (Wave 3, contract 1.1.0): idempotent command submission
From the external SRS review: a client retrying a timed-out `POST /devices/:id/commands` on a flaky hotspot could run a command twice (a `toggle` would flip twice).
- The body may carry `idempotencyKey` (8–64 chars `[A-Za-z0-9_-]`). It is stored in `commands.idempotency_key` with a partial unique index on `(device_id, idempotency_key) WHERE idempotency_key IS NOT NULL`, and echoed as `CommandRecord.idempotencyKey`; `CommandRecord.request` never contains it.
- Same device, key and payload → the existing command, never a second execution. In flight: the retry waits on the same completion (200, or 202 after `commandWaitMs`). Final: the stored record (200). Rejected: the same 422 with `details.commandId`.
- Same key with a different payload (type, capability or value) → 409 `CONFLICT` with `details.commandId` of the original.
- Keys are per device and live as long as their row (BE-009 retention).
- Clients create one fresh key per user action and reuse it only for automatic retries of that same attempt.
