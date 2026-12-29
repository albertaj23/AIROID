// Pure aggregation for the charts (docs/design/AIROID_DESIGN.md 10.1). Everything here is derived
// from records the hub returned; nothing is estimated or filled in.
import type { CommandRecord, CommandStatus, EventRecord, EventType } from '@nexus/contracts';

const HOUR = 3_600_000;
/** A span up to this long is bucketed per hour, a longer one per day. */
export const HOURLY_MAX_SPAN_MS = 48 * HOUR;

export type Granularity = 'hour' | 'day';

export interface EventBucket {
  /** Bucket start, epoch ms (local hour or local midnight). */
  start: number;
  counts: Partial<Record<EventType, number>>;
}

export interface EventBuckets {
  granularity: Granularity;
  buckets: EventBucket[];
  /** Oldest event time to `now`, epoch ms. */
  span: { from: number; to: number };
  total: number;
}

function floorTo(ms: number, g: Granularity): number {
  const d = new Date(ms);
  if (g === 'hour') d.setMinutes(0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function nextBucket(start: number, g: Granularity): number {
  const d = new Date(start);
  if (g === 'hour') d.setTime(start + HOUR);
  else d.setDate(d.getDate() + 1); // calendar day, so DST days stay aligned to midnight
  return g === 'hour' ? floorTo(d.getTime(), 'hour') : d.getTime();
}

/**
 * Counts events per type in consecutive buckets from the oldest event to `now`.
 * Hourly when the span is at most 48 h, daily otherwise. Buckets without events have empty counts
 * (a real zero), so the time axis stays honest.
 */
export function bucketEvents(events: readonly EventRecord[], now: number): EventBuckets {
  if (events.length === 0) {
    return { granularity: 'hour', buckets: [], span: { from: now, to: now }, total: 0 };
  }
  const times = events.map((e) => Date.parse(e.timestamp));
  const from = Math.min(...times);
  const to = Math.max(now, ...times);
  const granularity: Granularity = to - from <= HOURLY_MAX_SPAN_MS ? 'hour' : 'day';

  const buckets: EventBucket[] = [];
  const index = new Map<number, EventBucket>();
  for (let s = floorTo(from, granularity); s <= to; s = nextBucket(s, granularity)) {
    const b: EventBucket = { start: s, counts: {} };
    buckets.push(b);
    index.set(s, b);
  }
  events.forEach((e, i) => {
    const b = index.get(floorTo(times[i]!, granularity));
    if (b) b.counts[e.type] = (b.counts[e.type] ?? 0) + 1;
  });
  return { granularity, buckets, span: { from, to }, total: events.length };
}

export interface OutcomeCounts {
  succeeded: number;
  failed: number;
  timed_out: number;
  rejected: number;
  total: number;
}

/** `command.succeeded` and `command.failed` events; failures split by `payload.status`. */
export function outcomeCounts(events: readonly EventRecord[]): OutcomeCounts {
  const c: OutcomeCounts = { succeeded: 0, failed: 0, timed_out: 0, rejected: 0, total: 0 };
  for (const e of events) {
    if (e.type === 'command.succeeded') {
      c.succeeded++;
      c.total++;
    } else if (e.type === 'command.failed') {
      const s = e.payload['status'];
      if (s === 'timed_out') c.timed_out++;
      else if (s === 'rejected') c.rejected++;
      else c.failed++;
      c.total++;
    }
  }
  return c;
}

export interface Latency {
  id: string;
  /** completedAt - createdAt, ms. */
  ms: number;
  status: CommandStatus;
  /** When the command was created, epoch ms. */
  at: number;
}

/** Finished commands only (pending ones have no response time yet), oldest first. */
export function latencies(commands: readonly CommandRecord[]): Latency[] {
  const out: Latency[] = [];
  for (const c of commands) {
    if (c.status === 'pending' || !c.completedAt) continue;
    const at = Date.parse(c.createdAt);
    const ms = Date.parse(c.completedAt) - at;
    if (!Number.isFinite(ms) || ms < 0) continue;
    out.push({ id: c.id, ms, status: c.status, at });
  }
  return out.sort((a, b) => a.at - b.at);
}

export interface StatusCounts {
  online: number;
  offline: number;
  unknown: number;
  total: number;
}

export function statusCounts(devices: readonly { status: string }[]): StatusCounts {
  const c: StatusCounts = { online: 0, offline: 0, unknown: 0, total: devices.length };
  for (const d of devices) {
    if (d.status === 'online') c.online++;
    else if (d.status === 'offline') c.offline++;
    else c.unknown++;
  }
  return c;
}
