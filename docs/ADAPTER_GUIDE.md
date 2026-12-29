# Writing a device adapter

An adapter connects the hub to one kind of device connection: the simulator today, MQTT, HTTP or Bluetooth later. It translates between the hub's commands and state and the device's own protocol. Everything else (validation, queueing, timeouts, versioning, history, realtime) is done by the hub.

The contract is `backend/src/core/adapter.ts` (ADR-0005 and its addenda). The worked example is the simulator, `backend/src/adapters/simulator/simulator.ts`.

## 1. Where an adapter sits

```text
POST /devices/:id/commands
  → commands module: validate against the capability, store `pending`, set desired,
                     queue per device, start the timeout
  → protocol module: dispatch(deviceId, command)
  → your adapter:    executeCommand(deviceId, {capability, value}) → CommandResult
  → commands module: apply `reported`, clear desired, store the outcome, publish

Device changes something itself (sensor reading, goes offline)
  → your adapter:    ctx.reportState / ctx.reportStatus / ctx.reportFailure
  → protocol module → state module: version + 1, publish
  → WebSocket clients and the event log
```

The adapter never sees HTTP, the database, the bus or other modules. dependency-cruiser enforces this: code in `backend/src/adapters/` must not import `modules/`, `websocket/`, `server/` or `database/`. It may import `backend/src/core/` and `@nexus/contracts`.

## 2. The interface

```ts
export interface DeviceAdapter {
  readonly type: AdapterType;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  attach(device: Device): Promise<ConnectionStatus>;
  detach(deviceId: string): Promise<void>;
  getState(deviceId: string): Promise<StateMap>;
  executeCommand(deviceId: string, command: DeviceCommand): Promise<CommandResult>;
  getCapabilities(deviceId: string): Promise<Capability[]>;
}

export type AdapterFactory = (ctx: AdapterContext) => DeviceAdapter;
```

| Member | Called when | What to do |
|---|---|---|
| `type` | at startup | The `Device.connection` value you serve: one of `simulator`, `mqtt`, `http`, `bluetooth` (`AdapterType` in `contracts/src/device.ts`). Only one adapter per type |
| `connect()` | hub start, before any `attach` | Open shared resources (a broker connection, a socket). If it throws, the adapter is marked broken for this run: its devices go `offline` and a `connection.failure` event is logged |
| `attach(device)` | hub start for every stored device, and on every new device | Start managing the device. Resolve with its current status (`online`, `offline` or `unknown`). If it throws, the device goes `offline` and a failure is logged |
| `detach(deviceId)` | device deleted, hub stop | Stop managing it. Cancel its timers and answer any in-flight command |
| `getState(deviceId)` | not called by the hub today (kept from the SRS interface) | The device's current values (`StateMap`). Never a version: versioning is the hub's job |
| `executeCommand(deviceId, command)` | a validated command | Apply it and return a `CommandResult` (section 4) |
| `getCapabilities(deviceId)` | not called by the hub today (kept from the SRS interface) | The device's capabilities. The hub uses the capabilities stored at registration |
| `disconnect()` | hub stop, after every `detach` | Close shared resources |

The factory gets an `AdapterContext`:

```ts
export interface AdapterContext {
  reportState(deviceId: string, patch: StateMap): void;
  reportStatus(deviceId: string, status: ConnectionStatus): void;
  reportFailure(deviceId: string | undefined, message: string): void;
  log: Logger;
  clock: Clock;
  rng: Rng;
}
```

## 3. Pushing changes: the AdapterContext

A device can change without a command: a sensor reads a new value, someone presses the physical button, the device drops off the network. Push these changes; the hub never polls.

- **`reportState(deviceId, patch)`** merges `patch` into the device's reported state. If any value differs, the state version goes up by 1, clients get `device:updated`, and the event log records it when a writable capability changed. An identical patch is a no-op.
- **`reportStatus(deviceId, status)`** sets `online`, `offline` or `unknown`. It shares the version counter with state. Clients get `device:status`, and the event log records `device.status_changed`.
- **`reportFailure(deviceId | undefined, message)`** records a protocol-level failure as a `connection.failure` event (FR-LOG-03), with `deviceId` when one device is affected. Messages are cut at 512 characters.

The context never throws into your adapter. A report for an unknown or deleted device is ignored, and an error while applying a report is logged.

**The hub does not check reported values against the capabilities.** Report only names the device declared, with values of the right type and range. Clients render whatever you report.

## 4. Commands

`executeCommand` receives `{capability, value}`. Before it gets there the hub has already:

- checked that the capability exists and is writable, and that the value has the right type and is in range (integer and number `min`/`max`/`step`, enum `values`, string `maxLength`). Failures never reach you; the client gets `422`. The rules are in `backend/src/core/capabilities.ts`;
- turned a `toggle` into a `set` of the negated reported value;
- refused the command with `DEVICE_OFFLINE` if the device's status is `offline`, without calling you;
- queued it: one device never runs two of your `executeCommand` calls at once, and they arrive in order.

Return a `CommandResult`. **Never throw for an expected failure.**

```ts
// success: what the device confirms, at least the commanded value
{ ok: true, reported: { brightness: 80 } }

// failure
{ ok: false, code: 'DEVICE_OFFLINE' | 'ADAPTER_ERROR' | 'CAPABILITY_UNSUPPORTED', message: '…' }
```

- On success the hub merges `reported` into the state, clears the desired value and records `succeeded`. Include side effects the device confirms. For example, the simulated plug returns `power_w` along with `power`.
- On failure the hub clears the desired value and records `failed` with your code and message.
- A thrown error is caught: the command fails with `ADAPTER_ERROR`, and a `connection.failure` event is logged. Throwing is for bugs, not for device errors.

### Timeout

The hub enforces the timeout, not the adapter: `NEXUS_COMMAND_TIMEOUT_MS`, default 5000 ms. When it expires the command is recorded as `timed_out` (`ADAPTER_TIMEOUT`), and the device's next queued command starts. Your promise may still resolve later; that result is ignored. So:

- don't add your own shorter timeout unless the protocol needs one;
- expect a new `executeCommand` for the same device while a timed-out one is still running on the wire;
- if the device does apply a late command, report the new value with `reportState` so clients see the truth.

## 5. Time, randomness and configuration

- Use `ctx.clock` (`now()`, `nowIso()`, `setTimeout()`, `clearTimeout()`) and `ctx.rng`. ESLint forbids `Date.now()` and `Math.random()` in `backend/src/adapters/**`. Tests then run with a `FakeClock` and a seeded RNG (`NEXUS_SIM_SEED`) and get the same result every time.
- Clear every timer in `detach` and `disconnect`.
- Per-device settings come from `device.adapterConfig`: up to 32 keys, each a string, number or boolean. Read them in `attach`, clamp numbers to sane ranges, and fall back to defaults. Never put secrets in it: it is returned by `GET /devices`.
- Log through `ctx.log` (pino-style: `ctx.log.warn({ deviceId }, 'message')`).

## 6. Worked example: the simulator

`backend/src/adapters/simulator/` implements every part of the contract with in-memory devices.

**Factory and type.** `createSimulatorAdapter(ctx)` returns an object with `type: 'simulator'`. It keeps a `Map` of attached devices.

**attach.** It reads `device.adapterConfig`:

| Key | Default | Meaning |
|---|---|---|
| `profile` | none | `light`, `plug`, `thermostat`, `sensor` or `speaker` (`profiles.ts`). Without a known profile the device is generic: writable values are stored, read-only ones stay put |
| `latencyMs` | 50 | Delay before a command is answered (0–60000) |
| `failureRate` | 0 | Probability (0–1) that a command fails with `ADAPTER_ERROR` |
| `online` | `true` | Starting connectivity |
| `tickMs` | 5000 | Drift loop interval; 0 turns it off (thermostat, sensor and plug only) |
| `loadW` | 60 | Plug only: draw while on, in watts |

It starts from the profile's default state, overlays the stored `reported` state so values survive a restart, schedules the drift loop on `ctx.clock`, and returns `online` or `offline`.

**Pushing state.** On each tick the drift loop changes values: the thermostat's `current_c` moves 0.5 toward `target_c`, the sensor's temperature and humidity wander (using `ctx.rng`), and the plug's `power_w` jitters while on. It calls `ctx.reportState(id, patch)` with only the changed values, and only while the device is online.

**Pushing status.** `setOnline(id, online)` (behind `POST /simulator/devices/:id/connectivity`) flips the flag and calls `ctx.reportStatus(id, 'online' | 'offline')`.

**executeCommand.**

1. Unknown device: `{ok: false, code: 'ADAPTER_ERROR'}`. Offline: `DEVICE_OFFLINE`.
2. It waits `latencyMs` with `ctx.clock.setTimeout`, and keeps the pending answer in the device's `inFlight` set.
3. Then it rolls `failureRate` with `ctx.rng`, re-checks the capability (defensive), stores the value and returns `{ok: true, reported}`.

**detach / disconnect.** They cancel the drift timer and resolve every in-flight command with `ADAPTER_ERROR` "Device was detached", so no promise is left hanging.

Tests to copy from: `backend/tests/unit/simulator/simulator.test.ts` (adapter alone, FakeClock and seeded RNG) and `backend/tests/unit/protocol/protocol.test.ts` (adapter inside the protocol module, including adapters that throw).

## 7. Adding a new adapter

1. Create `backend/src/adapters/<type>/index.ts` exporting a factory `(ctx: AdapterContext) => DeviceAdapter`.
2. Test it alone with a FakeClock, a seeded RNG and a fake `AdapterContext` that records reports.
3. File a CCR (see [AGENT_GUIDELINES.md](AGENT_GUIDELINES.md) §4) for the shared changes. Adapter authors don't make them:
   - registering the factory in `adapterFactories` in `backend/src/server/app.ts` (coordinator-owned);
   - any new npm dependency (for example an MQTT client);
   - a new connection type, if it isn't one of `simulator`, `mqtt`, `http`, `bluetooth` (contract change).
4. Until the factory is registered, `POST /devices` with that `connection` returns `422 ADAPTER_UNAVAILABLE`.

Clients need no change: they build their controls from the capabilities, whatever adapter serves the device.

### Checklist

- [ ] `executeCommand` returns `CommandResult` for every expected failure and never throws for them.
- [ ] `reported` on success includes at least the commanded capability.
- [ ] Device-originated changes go through `reportState` / `reportStatus`, with values valid for the declared capabilities.
- [ ] Protocol failures that affect users go through `reportFailure`.
- [ ] Only `ctx.clock` and `ctx.rng`; every timer is cleared in `detach` and `disconnect`.
- [ ] `detach` answers in-flight commands.
- [ ] No imports from `modules/`, `websocket/`, `server/` or `database/`.
- [ ] No secrets in `adapterConfig`.
