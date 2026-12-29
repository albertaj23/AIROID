import type {
  CommandRecord,
  ConnectionStatus,
  DeviceState,
  Group,
  ServerMessage,
} from '@nexus/contracts';
import type { UiDevice as Device } from '../api/tolerant';
import { entryVersion, mergeDevice, mergeState, mergeStatus, type DeviceEntry } from './merge';

/** Global hub connection status shown in the header (FR-UI-07). */
export type HubConnection =
  'connecting' | 'online' | 'reconnecting' | 'offline' | 'unauthenticated';

export interface StoreSnapshot {
  /** Devices in registration order (snapshot order, then newly created ones). */
  devices: readonly Device[];
  byId: Readonly<Record<string, Device>>;
  /** Groups sorted by name. */
  groups: readonly Group[];
  commands: Readonly<Record<string, CommandRecord>>;
  connection: HubConnection;
  /** True once a device snapshot has been applied since the last reset. */
  loaded: boolean;
}

const TERMINAL = new Set(['succeeded', 'failed', 'timed_out', 'rejected']);

function sortIds(ids: readonly string[]): string[] {
  return [...ids].sort();
}

/**
 * The single place where device state is merged (ADR-0004). REST responses, snapshots and
 * realtime messages all go through here, so the version guard applies everywhere.
 * Compatible with React's useSyncExternalStore: `getSnapshot()` returns an immutable object
 * that only changes identity when something changed.
 */
export class DeviceStore {
  private entries = new Map<string, DeviceEntry>();
  private order: string[] = [];
  private groupMap = new Map<string, Group>();
  private commandMap: Record<string, CommandRecord> = {};
  private connection: HubConnection = 'connecting';
  private loaded = false;
  /** Ids removed by device:deleted / DELETE; a snapshot fetched earlier must not resurrect them. */
  private deletedDevices = new Set<string>();
  private deletedGroups = new Set<string>();
  /**
   * State/status for devices not loaded yet (TST-001-F3). After a reset (new bootId) every device
   * is unknown until the snapshot lands, and an event can overtake that snapshot. It is held here,
   * newest version only, and merged (version rule) when the device arrives; a snapshot that doesn't
   * list the device discards it.
   */
  private earlyState = new Map<string, DeviceState>();
  private earlyStatus = new Map<string, { status: ConnectionStatus; version: number }>();
  /** Mutation counter; marks when an entry was created or a group was touched. */
  private mark = 0;
  /** Snapshots requested at or before this mark are out of date (see discardSnapshots). */
  private floor = 0;
  private deviceMarks = new Map<string, number>();
  private groupMarks = new Map<string, number>();
  private listeners = new Set<() => void>();
  private snap: StoreSnapshot;

  constructor() {
    this.snap = this.build();
  }

  // ---- useSyncExternalStore API ----
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): StoreSnapshot => this.snap;

  /** Version held for a device's state/status (-1 if none). Exposed for tests and diagnostics. */
  versionOf(id: string): number | undefined {
    const e = this.entries.get(id);
    return e ? entryVersion(e) : undefined;
  }

  // ---- mutations ----

  /** Drop everything (logout, or a new server bootId). */
  reset(): void {
    this.entries.clear();
    this.order = [];
    this.groupMap.clear();
    this.commandMap = {};
    this.deletedDevices.clear();
    this.deletedGroups.clear();
    this.earlyState.clear();
    this.earlyStatus.clear();
    this.deviceMarks.clear();
    this.groupMarks.clear();
    this.loaded = false;
    this.emit();
  }

  setConnection(c: HubConnection): void {
    if (c === this.connection) return;
    this.connection = c;
    this.emit();
  }

  /**
   * Call right before requesting a snapshot. Devices created and groups touched by realtime
   * messages after this point survive `applySnapshot` even if the snapshot does not list them.
   */
  beginSnapshot(): number {
    return ++this.mark;
  }

  /**
   * What the session may see changed (`access.changed`): a snapshot requested before now may
   * still list devices that are hidden now, so it must not be applied when it arrives.
   */
  discardSnapshots(): void {
    this.floor = ++this.mark;
  }

  /** False when the snapshot was discarded as out of date. */
  applySnapshot(token: number, devices: readonly Device[], groups?: readonly Group[]): boolean {
    if (token <= this.floor) return false;
    const seen = new Set<string>();
    const nextOrder: string[] = [];
    for (const d of devices) {
      if (this.deletedDevices.has(d.id)) continue;
      seen.add(d.id);
      nextOrder.push(d.id);
      this.entries.set(d.id, this.withEarly(mergeDevice(this.entries.get(d.id), d)));
    }
    // Anything still unknown after a snapshot is gone, or arrives later with device:created.
    this.earlyState.clear();
    this.earlyStatus.clear();
    for (const id of this.order) {
      if (seen.has(id)) continue;
      // Not in the snapshot: keep only if it was created after the snapshot was requested.
      if ((this.deviceMarks.get(id) ?? 0) > token) nextOrder.push(id);
      else {
        this.entries.delete(id);
        this.deviceMarks.delete(id);
      }
    }
    this.order = nextOrder;
    if (groups) {
      const next = new Map<string, Group>();
      for (const g of groups) if (!this.deletedGroups.has(g.id)) next.set(g.id, g);
      for (const [id, g] of this.groupMap) {
        if ((this.groupMarks.get(id) ?? 0) > token) next.set(id, g);
      }
      this.groupMap = next;
    }
    this.loaded = true;
    this.emit();
    return true;
  }

  /** device:created, device:changed, or any REST response that returns a Device. */
  upsertDevice(device: Device): void {
    if (this.deletedDevices.has(device.id)) return;
    const held = this.entries.get(device.id);
    const next = held ? mergeDevice(held, device) : this.withEarly(mergeDevice(held, device));
    if (next === held) return;
    if (!held) {
      this.order = [...this.order, device.id];
      this.deviceMarks.set(device.id, ++this.mark);
    }
    this.entries.set(device.id, next);
    this.emit();
  }

  applyState(state: DeviceState): void {
    const held = this.entries.get(state.deviceId);
    if (!held) {
      // Not loaded yet: keep the newest until the device arrives (TST-001-F3).
      if (this.deletedDevices.has(state.deviceId)) return;
      const early = this.earlyState.get(state.deviceId);
      if (!early || state.version > early.version) this.earlyState.set(state.deviceId, state);
      return;
    }
    const next = mergeState(held, state);
    if (next === held) return;
    this.entries.set(state.deviceId, next);
    this.emit();
  }

  applyStatus(deviceId: string, status: ConnectionStatus, version: number): void {
    const held = this.entries.get(deviceId);
    if (!held) {
      if (this.deletedDevices.has(deviceId)) return;
      const early = this.earlyStatus.get(deviceId);
      if (!early || version > early.version) this.earlyStatus.set(deviceId, { status, version });
      return;
    }
    const next = mergeStatus(held, status, version);
    if (next === held) return;
    this.entries.set(deviceId, next);
    this.emit();
  }

  removeDevice(deviceId: string): void {
    this.deletedDevices.add(deviceId);
    this.earlyState.delete(deviceId);
    this.earlyStatus.delete(deviceId);
    if (!this.entries.has(deviceId)) return;
    this.entries.delete(deviceId);
    this.deviceMarks.delete(deviceId);
    this.order = this.order.filter((id) => id !== deviceId);
    for (const [gid, g] of this.groupMap) {
      if (g.deviceIds.includes(deviceId)) {
        this.groupMap.set(gid, { ...g, deviceIds: g.deviceIds.filter((d) => d !== deviceId) });
      }
    }
    this.emit();
  }

  /** group:changed, or a REST response that returns a Group (deleted=true removes it). */
  applyGroup(groupId: string, group: Group | undefined, deleted: boolean): void {
    this.groupMarks.set(groupId, ++this.mark);
    if (deleted || !group) {
      this.deletedGroups.add(groupId);
      this.groupMap.delete(groupId);
    } else {
      this.deletedGroups.delete(groupId);
      this.groupMap.set(groupId, group);
    }
    const members = new Set(deleted || !group ? [] : group.deviceIds);
    for (const [id, entry] of this.entries) {
      const has = entry.device.groupIds.includes(groupId);
      const should = members.has(id);
      if (has === should) continue;
      const groupIds = should
        ? sortIds([...entry.device.groupIds, groupId])
        : entry.device.groupIds.filter((g) => g !== groupId);
      this.entries.set(id, { ...entry, device: { ...entry.device, groupIds } });
    }
    this.emit();
  }

  /** command:result or a POST /commands response. A terminal result is never downgraded. */
  applyCommand(record: CommandRecord): void {
    const held = this.commandMap[record.id];
    if (held && TERMINAL.has(held.status) && !TERMINAL.has(record.status)) return;
    if (held && JSON.stringify(held) === JSON.stringify(record)) return;
    this.commandMap = { ...this.commandMap, [record.id]: record };
    this.emit();
  }

  /** Route one realtime message. Unknown types never reach here (the client filters them). */
  applyMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'device:updated':
        this.applyState(msg.data.state);
        break;
      case 'device:status':
        this.applyStatus(msg.data.deviceId, msg.data.status, msg.data.version);
        break;
      case 'device:created':
      case 'device:changed':
        this.upsertDevice(msg.data.device);
        break;
      case 'device:deleted':
        this.removeDevice(msg.data.deviceId);
        break;
      case 'group:changed':
        this.applyGroup(msg.data.groupId, msg.data.group, msg.data.deleted);
        break;
      case 'command:result':
        this.applyCommand(msg.data.command);
        break;
      default:
        break; // server:hello / server:status / pong carry no device data
    }
  }

  // ---- internals ----
  /** Merges held early state/status into a newly loaded entry (the version rule still applies). */
  private withEarly(entry: DeviceEntry): DeviceEntry {
    const id = entry.device.id;
    let e = entry;
    const st = this.earlyState.get(id);
    if (st) {
      e = mergeState(e, st);
      this.earlyState.delete(id);
    }
    const ss = this.earlyStatus.get(id);
    if (ss) {
      e = mergeStatus(e, ss.status, ss.version);
      this.earlyStatus.delete(id);
    }
    return e;
  }

  private build(): StoreSnapshot {
    const byId: Record<string, Device> = {};
    const devices: Device[] = [];
    for (const id of this.order) {
      const e = this.entries.get(id);
      if (!e) continue;
      byId[id] = e.device;
      devices.push(e.device);
    }
    const groups = [...this.groupMap.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
    return {
      devices,
      byId,
      groups,
      commands: this.commandMap,
      connection: this.connection,
      loaded: this.loaded,
    };
  }

  private emit(): void {
    this.snap = this.build();
    for (const l of this.listeners) l();
  }
}
