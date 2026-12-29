// In-memory live readings (docs/design/AIROID_DESIGN.md 10.1). Fed from the device store's state
// updates, capped per (device, capability), never persisted, gone on reload.
import type { DeviceStore } from '../../store/deviceStore';

export const LIVE_MAX_POINTS = 300;

export interface LivePoint {
  /** Epoch ms of the state update. */
  at: number;
  value: number;
}

export interface LiveSeries {
  points: readonly LivePoint[];
  /** When the first point of this series was recorded; undefined while empty. */
  since: number | undefined;
}

const key = (deviceId: string, capability: string) => `${deviceId}\u0000${capability}`;
const EMPTY: LiveSeries = { points: [], since: undefined };

export class LiveBuffer {
  private series = new Map<string, { points: LivePoint[]; since: number; snap: LiveSeries }>();
  private listeners = new Set<() => void>();
  private rev = 0;

  constructor(private readonly max: number = LIVE_MAX_POINTS) {}

  record(deviceId: string, capability: string, value: number, at: number): void {
    const k = key(deviceId, capability);
    let s = this.series.get(k);
    if (!s) {
      s = { points: [], since: at, snap: EMPTY };
      this.series.set(k, s);
    }
    s.points.push({ at, value });
    if (s.points.length > this.max) s.points.splice(0, s.points.length - this.max);
    s.snap = { points: s.points.slice(), since: s.since };
    this.rev++;
    for (const l of this.listeners) l();
  }

  /** Stable between records, so it is safe for useSyncExternalStore. */
  get(deviceId: string, capability: string): LiveSeries {
    return this.series.get(key(deviceId, capability))?.snap ?? EMPTY;
  }

  clear(): void {
    this.series.clear();
    this.rev++;
    for (const l of this.listeners) l();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  get revision(): number {
    return this.rev;
  }
}

/**
 * Subscribes `buffer` to the store: whenever a device's state version moves forward, every numeric
 * reported value is recorded. The first state seen for a device is the baseline and is not
 * recorded (it is not a reading received since the page opened). Returns the unsubscribe function.
 */
export function feedFromStore(store: DeviceStore, buffer: LiveBuffer): () => void {
  const seen = new Map<string, number>();
  const apply = () => {
    for (const d of store.getSnapshot().devices) {
      const st = d.state;
      if (!st) continue;
      const prev = seen.get(d.id);
      seen.set(d.id, st.version);
      if (prev === undefined || st.version <= prev) continue;
      const at = Date.parse(st.updatedAt);
      for (const [cap, v] of Object.entries(st.reported)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          buffer.record(d.id, cap, v, Number.isFinite(at) ? at : Date.now());
        }
      }
    }
  };
  apply(); // baseline
  return store.subscribe(apply);
}

interface Shared {
  buffer: LiveBuffer;
  refs: number;
  stop: (() => void) | undefined;
}
const shared = new WeakMap<DeviceStore, Shared>();

function entryFor(store: DeviceStore): Shared {
  let s = shared.get(store);
  if (!s) {
    s = { buffer: new LiveBuffer(), refs: 0, stop: undefined };
    shared.set(store, s);
  }
  return s;
}

/** The buffer for a store. Safe to call during render; it only fills while someone holds it. */
export function getLiveBuffer(store: DeviceStore): LiveBuffer {
  return entryFor(store).buffer;
}

/** Feeds the store's buffer while held. The last release stops the feed and clears the buffer. */
export function acquireLiveBuffer(store: DeviceStore): { buffer: LiveBuffer; release: () => void } {
  const entry = entryFor(store);
  if (entry.refs++ === 0) entry.stop = feedFromStore(store, entry.buffer);
  let released = false;
  return {
    buffer: entry.buffer,
    release: () => {
      if (released) return;
      released = true;
      if (--entry.refs === 0) {
        entry.stop?.();
        entry.stop = undefined;
        entry.buffer.clear();
      }
    },
  };
}
