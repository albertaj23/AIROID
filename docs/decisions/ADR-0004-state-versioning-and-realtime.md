# ADR-0004 — State versioning and the realtime sync protocol
**Status:** Accepted (H1, 2026-12-23)

## Decision
- Each device has one `device_states` row: `reported` (confirmed), `desired` (requested, not yet confirmed) and `version` (integer). `version` goes up by 1 on every change to reported state or status, in the same transaction. Device metadata has its own `rev`.
- WS envelope `{type,id,ts,seq,bootId,data}`. `bootId` is a new ULID for every server start. `seq` counts up per connection.
- Client merge rule (web and Android, identical): keep a held value only while the incoming `version`/`rev` is not greater than it; otherwise replace it. Ignore event types you don't know.
- Reconnect algorithm:
  1. Back off from 0.5 s, doubling up to 30 s, with ±20% jitter; also retry immediately when the network changes.
  2. On open, wait for `server:hello`.
  3. If `bootId` differs from the cached one, clear the cache.
  4. Send `client:subscribe`.
  5. Fetch `GET /devices?include=state` and merge it with the rule above.
  6. A `seq` gap triggers a resync.
- Heartbeat: the server pings every 15 s; a client is dropped after 2 missed pongs. A slow consumer whose buffer is over 1 MiB is closed with code 4008 and resyncs.

## Consequences
Subscribing before taking the snapshot means no event falls into a gap. The version rule means duplicate or stale events can't overwrite newer state (FR-RT-05). Property tests cover all interleavings.

## Addendum A-001/A-004 (Wave 1)
- `version` goes up on **every** change to the state row: reported, desired **or** status. If desired changes alone did not bump it, the version rule would make clients drop an event that only shows a pending (desired) value. A change that alters nothing is a no-op: the version and `updatedAt` stay the same.
- `device:status` carries the same `version`, so status and state events share one ordering per device.
- Device metadata (`rev`) is versioned separately. It arrives in `device:created` and `device:changed` events, and clients apply the same rule to `rev`.

## Addendum CCR-WEB-001-1 (Wave 2, accepted by coordinator)
State and status share one per-device counter. But `device:updated` carries only the state, and `device:status` carries only `{status, version}`. A client that keeps a **single** held version can lose an update:
1. It subscribes.
2. The server snapshots at v3, then changes status (v4).
3. `device:status` v4 arrives before the v3 snapshot.
4. The client bumps to 4 and discards the snapshot, so the state change at v3 is never shown.

**Binding client rule (web and Android):** track the shared counter **separately per field group**.
- `stateVersion` guards `reported`/`desired`. A `device:updated` event or a snapshot `state` applies only if `state.version > stateVersion`.
- `statusVersion` guards `status`. A `device:status` event (its `version`) applies only if greater than `statusVersion`. So does a snapshot device's `status`, using that snapshot's `state.version` as its version.
- `rev` guards metadata, as before.

Each group only moves forward and converges to the latest value. No contract change. Both clients carry a randomized convergence test that shuffles and duplicates state events, status events and snapshots.

## Addendum HAR-001 findings (Wave 2)
- Group membership changes made through `/groups` (create with members, set members, delete) bump the `rev` of every device that joined or left. This happens in the same transaction, and a `device.changed` follows the `group.changed`. A client that missed `group:changed` still converges from a snapshot under the `rev` rule.
- ADR-0003 is now enforced as written: a cookie-authenticated POST/PATCH/PUT/DELETE without an `Origin` header is refused (403 FORBIDDEN), as is one whose `Origin` doesn't match. Browsers always send `Origin` on such requests; Bearer clients are unaffected.
