// Pure logic of the activity journey (docs/design/AIROID_DESIGN.md 18.5): which lane an event
// belongs to, which events stay at full size, how older ones compact into a trail of dots and a
// summary pill, and which events are new since the last render. Everything here derives from real
// event records in the order the server returned them; nothing is invented or reordered.
import type { EventRecord } from '@nexus/contracts';
import { whenLabel } from '../charts/timeFormat';

export const UNGROUPED_KEY = 'ungrouped';
export const HUB_KEY = 'hub';
/** Steps kept at full size per lane. */
export const FULL_PER_LANE = 12;
/** Older steps merge into one dot per this many ms. */
export const TRAIL_BUCKET_MS = 5 * 60_000;
/** Newest trail dots kept per lane; anything older folds into the summary pill. */
export const MAX_TRAIL_DOTS = 6;
/** The Overview panel shows this much recent time at full size (the rest compacts). */
export const PANEL_WINDOW_MS = 30 * 60_000;
export const PANEL_EVENTS = 20;

export interface GroupRef {
  id: string;
  name: string;
}

export interface LaneIndex {
  /** Device id to the id of its current group (devices without a known group are absent). */
  deviceGroup: ReadonlyMap<string, string>;
  groups: readonly GroupRef[];
}

export function laneIndex(
  devices: readonly { id: string; groupIds: readonly string[] }[],
  groups: readonly GroupRef[],
): LaneIndex {
  const known = new Set(groups.map((g) => g.id));
  const deviceGroup = new Map<string, string>();
  for (const d of devices) {
    const g = d.groupIds.find((id) => known.has(id));
    if (g) deviceGroup.set(d.id, g);
  }
  return { deviceGroup, groups: groups.map((g) => ({ id: g.id, name: g.name })) };
}

/** Lane of an event: its device's current group, else Ungrouped; events without a device: Hub. */
export function laneKeyOf(e: Pick<EventRecord, 'deviceId'>, idx: LaneIndex): string {
  if (!e.deviceId) return HUB_KEY;
  return idx.deviceGroup.get(e.deviceId) ?? UNGROUPED_KEY;
}

export function laneLabel(key: string, idx: LaneIndex): string {
  if (key === HUB_KEY) return 'Hub';
  if (key === UNGROUPED_KEY) return 'Ungrouped';
  return idx.groups.find((g) => g.id === key)?.name ?? 'Group';
}

export interface JourneyStep {
  event: EventRecord;
  /** 0 is the newest event overall (server order). */
  rank: number;
  /** 1-based column on the shared axis, counted from the oldest full step (newest is last). */
  column: number;
}

export interface TrailDot {
  /** Start of the 5-minute bucket, epoch ms. */
  startMs: number;
  count: number;
  /** The merged events, newest first. */
  events: EventRecord[];
}

export interface TrailSummary {
  count: number;
  /** Time of the oldest event it covers, epoch ms. */
  sinceMs: number;
}

export interface JourneyLane {
  key: string;
  label: string;
  /** Present for real groups. */
  groupId?: string;
  /** Full-size steps, newest first. */
  steps: JourneyStep[];
  /** Trail dots, newest first. */
  dots: TrailDot[];
  summary?: TrailSummary;
  /** All events of the lane that were passed in. */
  total: number;
}

export interface Journey {
  lanes: JourneyLane[];
  /** Number of columns on the shared axis (full steps across all lanes). */
  columns: number;
}

export interface JourneyOptions {
  fullPerLane?: number;
  /** When set, only events at most this old (relative to `now`) stay at full size. */
  windowMs?: number;
  now?: number;
  bucketMs?: number;
  maxDots?: number;
}

const time = (e: EventRecord): number => Date.parse(e.timestamp);

/**
 * Splits `events` (newest first, as the server returns them) into lanes. Each lane keeps its
 * newest `fullPerLane` events (within `windowMs`, if given) as steps; older ones merge into one dot
 * per 5 minutes, and dots beyond the newest `maxDots` fold into one summary. Steps get a column on
 * a shared axis by their position in the overall order, so lanes line up in time.
 */
export function buildJourney(
  events: readonly EventRecord[],
  idx: LaneIndex,
  opts: JourneyOptions = {},
): Journey {
  const fullPerLane = opts.fullPerLane ?? FULL_PER_LANE;
  const bucketMs = opts.bucketMs ?? TRAIL_BUCKET_MS;
  const maxDots = opts.maxDots ?? MAX_TRAIL_DOTS;
  const cutoff =
    opts.windowMs !== undefined && opts.now !== undefined ? opts.now - opts.windowMs : -Infinity;

  const byLane = new Map<string, EventRecord[]>();
  for (const e of events) {
    const k = laneKeyOf(e, idx);
    const list = byLane.get(k);
    if (list) list.push(e);
    else byLane.set(k, [e]);
  }

  // A lane's full steps are a prefix of its (newest-first) events.
  const fullIds = new Set<string>();
  const split = new Map<string, { full: EventRecord[]; older: EventRecord[] }>();
  for (const [k, list] of byLane) {
    let n = 0;
    while (n < list.length && n < fullPerLane && time(list[n]!) >= cutoff) n++;
    const full = list.slice(0, n);
    for (const e of full) fullIds.add(e.id);
    split.set(k, { full, older: list.slice(n) });
  }

  const rankOf = new Map<string, number>();
  for (const e of events) if (fullIds.has(e.id)) rankOf.set(e.id, rankOf.size);
  const columns = rankOf.size;

  const order = [...idx.groups.map((g) => g.id), UNGROUPED_KEY, HUB_KEY];
  const lanes: JourneyLane[] = [];
  for (const key of order) {
    const s = split.get(key);
    if (!s) continue;
    const buckets = new Map<number, TrailDot>();
    for (const e of s.older) {
      const start = Math.floor(time(e) / bucketMs) * bucketMs;
      const dot = buckets.get(start);
      if (dot) {
        dot.count++;
        dot.events.push(e);
      } else buckets.set(start, { startMs: start, count: 1, events: [e] });
    }
    const all = [...buckets.values()].sort((a, b) => b.startMs - a.startMs);
    const dots = all.slice(0, maxDots);
    const folded = all.slice(maxDots);
    const summary: TrailSummary | undefined = folded.length
      ? {
          count: folded.reduce((n, d) => n + d.count, 0),
          sinceMs: Math.min(...folded.flatMap((d) => d.events.map(time))),
        }
      : undefined;
    lanes.push({
      key,
      label: laneLabel(key, idx),
      groupId: key === HUB_KEY || key === UNGROUPED_KEY ? undefined : key,
      steps: s.full.map((event) => {
        const rank = rankOf.get(event.id)!;
        return { event, rank, column: columns - rank };
      }),
      dots,
      summary,
      total: s.full.length + s.older.length,
    });
  }
  return { lanes, columns };
}

/** "38 earlier events since 13:02" (with the date when it is not today). */
export function summaryText(s: TrailSummary, now: number): string {
  return `${s.count} earlier ${s.count === 1 ? 'event' : 'events'} since ${whenLabel(s.sinceMs, now)}`;
}

/** Spoken label of a trail dot: "3 earlier events around 13:05". */
export function dotLabel(d: TrailDot, now: number): string {
  return `${d.count} earlier ${d.count === 1 ? 'event' : 'events'} around ${whenLabel(d.startMs, now)}`;
}

/** The newest event id (ULIDs sort by time), or null for no events. */
export function maxEventId(events: readonly EventRecord[]): string | null {
  let max: string | null = null;
  for (const e of events) if (max === null || e.id > max) max = e.id;
  return max;
}

/**
 * Events that are new since `prevMax`: ids above the newest id seen before. Loading older pages
 * ("Load more") or re-reading the same events never counts as new. `null` means nothing has been
 * seen yet, so nothing is new (the first paint does not animate).
 */
export function freshEventIds(prevMax: string | null, events: readonly EventRecord[]): string[] {
  if (prevMax === null) return [];
  return events.filter((e) => e.id > prevMax).map((e) => e.id);
}

/** True when `e` belongs to the lane named by the `group` filter value. */
export function matchesLane(
  e: Pick<EventRecord, 'deviceId'>,
  key: string,
  idx: LaneIndex,
): boolean {
  return laneKeyOf(e, idx) === key;
}

export interface AnnouncerState {
  lastAt: number;
  queued: string[];
}

/**
 * Throttles the polite live region: at most one announcement per `gapMs`. Returns the text to
 * announce now (if any), the new state, and how long to wait before flushing the queue.
 */
export function throttleAnnouncement(
  state: AnnouncerState,
  fresh: readonly string[],
  now: number,
  gapMs = 5000,
): { state: AnnouncerState; text?: string; waitMs?: number } {
  const queued = [...state.queued, ...fresh];
  if (queued.length === 0) return { state };
  const wait = state.lastAt + gapMs - now;
  if (wait > 0) return { state: { ...state, queued }, waitMs: wait };
  const text =
    queued.length === 1
      ? queued[0]!
      : `${queued.length} new events. Latest: ${queued[queued.length - 1]}`;
  return { state: { lastAt: now, queued: [] }, text };
}
