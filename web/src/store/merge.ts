import type { ConnectionStatus, DeviceState } from '@nexus/contracts';
import type { UiDevice as Device } from '../api/tolerant';

/**
 * The version rule (ADR-0004, FR-RT-05), as pure functions.
 *
 * `device.rev` guards metadata (name, type, capabilities, metadata, groups, ...).
 * The state row's `version` counts reported/desired AND status changes (one counter), but
 * `device:updated` carries only the state and `device:status` only the status. So the guard is
 * applied per held value: the state is replaced only by a state with a greater version, the
 * status only by a status with a greater version. A snapshot carries both at one version.
 *
 * Why per value: with a single counter, a status event at v4 arriving before a snapshot at v3
 * would mark the entry "v4" while it still held the state from before v3, and the snapshot
 * (v3 ≤ v4) could no longer fill it in. Tracking each value's version keeps the rule
 * "never replace a value with an older one" and still converges (see the property tests).
 */
export interface DeviceEntry {
  /** Merged device: newest metadata by rev, newest state and status by version. */
  device: Device;
  /** Version of the held state (reported/desired); -1 if none seen. */
  stateVersion: number;
  /** Version of the held status; -1 while the status is unversioned. */
  statusVersion: number;
}

export const NO_VERSION = -1;

/** Highest state/status version applied to an entry. */
export function entryVersion(e: DeviceEntry): number {
  return Math.max(e.stateVersion, e.statusVersion);
}

function withoutState(d: Device): Device {
  if (d.state === undefined) return d;
  const { state: _s, ...rest } = d;
  return rest;
}

/** Merge a full device (snapshot, device:created/changed, REST response) into the held entry. */
export function mergeDevice(held: DeviceEntry | undefined, incoming: Device): DeviceEntry {
  const iv = incoming.state?.version;
  if (!held) {
    return { device: incoming, stateVersion: iv ?? NO_VERSION, statusVersion: iv ?? NO_VERSION };
  }
  const metaNewer = incoming.rev > held.device.rev;
  const stateNewer = iv !== undefined && iv > held.stateVersion;
  const statusNewer =
    iv !== undefined
      ? iv > held.statusVersion
      : held.statusVersion === NO_VERSION && incoming.status !== held.device.status;
  if (!metaNewer && !stateNewer && !statusNewer) return held;

  const base = metaNewer ? withoutState(incoming) : withoutState(held.device);
  const device: Device = { ...base, status: statusNewer ? incoming.status : held.device.status };
  const state = stateNewer ? incoming.state : held.device.state;
  if (state) device.state = state;
  return {
    device,
    stateVersion: stateNewer ? iv : held.stateVersion,
    statusVersion: statusNewer && iv !== undefined ? iv : held.statusVersion,
  };
}

/** Apply a `device:updated` state. Returns the held entry unchanged when stale or duplicate. */
export function mergeState(held: DeviceEntry, state: DeviceState): DeviceEntry {
  if (state.version <= held.stateVersion) return held;
  return { ...held, device: { ...held.device, state }, stateVersion: state.version };
}

/** Apply a `device:status` (same counter as the state, ADR-0004 addendum). */
export function mergeStatus(
  held: DeviceEntry,
  status: ConnectionStatus,
  version: number,
): DeviceEntry {
  if (version <= held.statusVersion) return held;
  return { ...held, device: { ...held.device, status }, statusVersion: version };
}

/** `desired` values that the device has not confirmed yet (drives the "applying…" indicator). */
export function pendingCapabilities(device: Device): Set<string> {
  const out = new Set<string>();
  const st = device.state;
  if (!st) return out;
  for (const [k, v] of Object.entries(st.desired)) {
    if (st.reported[k] !== v) out.add(k);
  }
  return out;
}
