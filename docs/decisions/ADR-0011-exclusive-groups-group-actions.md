# ADR-0011 — Exclusive groups, group actions, and the activity journey

**Status:** Accepted (owner decisions, 2026-12-25, Wave 5C). Amends FR-DEV-07 as implemented in Waves 2–3.

## Context

Groups were many-to-many: one device could be in several groups, so the same lamp showed up in two groups, on the Overview Stage, and twice in group views. The owner wants groups to be **separate** (a device belongs to at most one group), each group to be controlled as a unit, shown as its own cluster on the Overview Stage, Dock and Focus overlay, and the activity views to follow the groups. The owner also asked for the Overview "Recent activity" log to become an animated, continuously updating journey with device Objects.

## Decision

### Exclusive membership
- A device belongs to **zero or one** group. The database enforces it (unique index on `device_group_members.device_id`, migration 0003).
- **Move semantics (owner choice):** adding a device to group B while it is in group A *moves* it: it leaves A and joins B in one transaction. This applies to `PUT /groups/:id/members`, `POST /groups` with `deviceIds`, and `PATCH /devices/:id` / `POST /devices` with `groupIds`. Clients ask the user to confirm the move first ("Move Hall light from Kitchen to Living room?"); the server does not ask.
- `Device.groupIds` keeps its array shape for compatibility but holds at most one id. Requests with more than one group id are `400`.
- A move publishes `group.changed` for both groups, `device.changed` for the device (rev bump), and a new event-log entry `device.moved` with `{ fromGroupId?, toGroupId? }`.
- Migration of existing data: a device in several groups keeps only its membership in the **oldest group** (smallest group id); the others are removed.

### Group actions
- `POST /groups/:id/commands` with `{ capability, value, idempotencyKey? }` applies one **set** to every member that has that capability writable. There is no group toggle (members may be in mixed states); "All on" / "All off" are `set power true/false`.
- Each member gets its **own** command through the normal command path: per-device FIFO, timeout, validation, event log, `command:result` over WebSocket. The response (`202`) lists, per member, either the submitted command record or `skipped` with a reason (`no_capability`, `read_only`). A device that is offline is still submitted and fails honestly with `DEVICE_OFFLINE`.
- `idempotencyKey` is applied per device (the same key is valid for each device because keys are scoped per device, ADR-0005 addendum), so retrying a group action never runs any member twice.

### Activity follows groups
- `GET /events` gains an optional `groupId` filter: events of devices that are **currently** members of that group. Historical events are not rewritten when a device moves; the journey labels lanes by current group and says so.

### The activity journey (web)
- The Overview "Recent activity" panel and the Activity page become a **journey**: an animated, continuously updating path of real events with mini device Objects at each step, grouped into lanes per group, auto-compacting older steps (see `docs/design/AIROID_DESIGN.md` §18). Data honesty rules (§10.1) apply: only real events, in order, labelled with their time.

## Consequences

- Contract 1.3.0 (mostly additive; the `groupIds` max-length change is the only narrowing, and every client is updated in the same wave).
- Web and Android group pickers become single-choice with a move confirmation; both gain group panels with group actions.
- The security sweep and fuzzing cover the new route automatically (generated from the contract).
