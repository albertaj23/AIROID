import type { EventRecord } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import {
  HUB_KEY,
  UNGROUPED_KEY,
  buildJourney,
  dotLabel,
  freshEventIds,
  laneIndex,
  laneKeyOf,
  maxEventId,
  summaryText,
  throttleAnnouncement,
} from '../../src/components/journey/journeyModel';

const MIN = 60_000;
const T0 = Date.parse('2026-12-23T13:00:00.000Z');
const id = (n: number) => `evt_${String(n).padStart(26, '0')}`;
const ev = (n: number, deviceId: string | undefined, ageMin: number): EventRecord => ({
  id: id(n),
  type: 'device.state_changed',
  payload: {},
  timestamp: new Date(T0 - ageMin * MIN).toISOString(),
  ...(deviceId ? { deviceId } : {}),
});

const idx = laneIndex(
  [
    { id: 'k1', groupIds: ['g_kitchen'] },
    { id: 'k2', groupIds: ['g_kitchen'] },
    { id: 'l1', groupIds: ['g_living'] },
    { id: 'u1', groupIds: [] },
    { id: 'z1', groupIds: ['g_deleted'] },
  ],
  [
    { id: 'g_kitchen', name: 'Kitchen' },
    { id: 'g_living', name: 'Living room' },
  ],
);

describe('lanes', () => {
  it('puts an event in its device’s current group, else Ungrouped; no device means Hub', () => {
    expect(laneKeyOf(ev(1, 'k1', 0), idx)).toBe('g_kitchen');
    expect(laneKeyOf(ev(2, 'u1', 0), idx)).toBe(UNGROUPED_KEY);
    expect(laneKeyOf(ev(3, 'removed-device', 0), idx)).toBe(UNGROUPED_KEY);
    expect(laneKeyOf(ev(4, 'z1', 0), idx)).toBe(UNGROUPED_KEY); // group no longer exists
    expect(laneKeyOf(ev(5, undefined, 0), idx)).toBe(HUB_KEY);
  });

  it('orders lanes groups, Ungrouped, Hub and drops empty lanes', () => {
    const j = buildJourney([ev(3, undefined, 1), ev(2, 'u1', 2), ev(1, 'l1', 3)], idx);
    expect(j.lanes.map((l) => l.label)).toEqual(['Living room', 'Ungrouped', 'Hub']);
    expect(j.lanes.map((l) => l.groupId)).toEqual(['g_living', undefined, undefined]);
  });

  it('keeps steps in server order and never reorders them', () => {
    const events = [ev(5, 'k1', 1), ev(4, 'k2', 2), ev(3, 'k1', 3)];
    const lane = buildJourney(events, idx).lanes[0]!;
    expect(lane.steps.map((s) => s.event.id)).toEqual([id(5), id(4), id(3)]);
  });
});

describe('shared time axis', () => {
  it('gives each step a column by its overall position: newest is last, columns are stable', () => {
    const a = [ev(3, 'l1', 1), ev(2, 'k1', 2), ev(1, 'l1', 3)];
    const j = buildJourney(a, idx);
    expect(j.columns).toBe(3);
    const col = (lane: string, n: number) =>
      j.lanes.find((l) => l.key === lane)!.steps.find((s) => s.event.id === id(n))!.column;
    expect(col('g_living', 1)).toBe(1);
    expect(col('g_kitchen', 2)).toBe(2);
    expect(col('g_living', 3)).toBe(3);
    // A new event at the head appends a column and leaves older columns where they were.
    const j2 = buildJourney([ev(4, 'k1', 0), ...a], idx);
    expect(j2.columns).toBe(4);
    expect(j2.lanes.find((l) => l.key === 'g_living')!.steps.map((s) => s.column)).toEqual([3, 1]);
  });
});

describe('compaction', () => {
  it('keeps the newest 12 steps per lane and compacts older ones into 5-minute dots', () => {
    // 30 kitchen events, one a minute: the newest 12 stay full, 18 older ones become dots.
    const events = Array.from({ length: 30 }, (_, i) => ev(100 - i, 'k1', i));
    const lane = buildJourney(events, idx).lanes[0]!;
    expect(lane.steps).toHaveLength(12);
    expect(lane.total).toBe(30);
    const merged = lane.dots.reduce((n, d) => n + d.count, 0) + (lane.summary?.count ?? 0);
    expect(merged).toBe(18);
    for (const d of lane.dots) {
      expect(d.count).toBe(d.events.length);
      const buckets = new Set(d.events.map((e) => Math.floor(Date.parse(e.timestamp) / (5 * MIN))));
      expect(buckets.size).toBe(1);
    }
    expect(lane.dots.map((d) => d.startMs)).toEqual(
      [...lane.dots.map((d) => d.startMs)].sort((a, b) => b - a),
    );
  });

  it('folds dots beyond the newest six into one summary pill with a count and a start time', () => {
    // 12 full + 40 events spread over 10 five-minute buckets.
    const events = Array.from({ length: 52 }, (_, i) =>
      ev(500 - i, 'k1', i < 12 ? i : 12 + (i - 12) * 1.25),
    );
    const lane = buildJourney(events, idx).lanes[0]!;
    expect(lane.steps).toHaveLength(12);
    expect(lane.dots.length).toBe(6);
    expect(lane.summary).toBeDefined();
    const inDots = lane.dots.reduce((n, d) => n + d.count, 0);
    expect(inDots + lane.summary!.count).toBe(40);
    const oldest = Math.min(...events.map((e) => Date.parse(e.timestamp)));
    expect(lane.summary!.sinceMs).toBe(oldest);
  });

  it('with a time window, older events compact even when there are few', () => {
    const events = [ev(3, 'k1', 1), ev(2, 'k1', 31), ev(1, 'k1', 33)];
    const lane = buildJourney(events, idx, { now: T0, windowMs: 30 * MIN }).lanes[0]!;
    expect(lane.steps.map((s) => s.event.id)).toEqual([id(3)]);
    expect(lane.dots.reduce((n, d) => n + d.count, 0)).toBe(2);
  });

  it('formats the summary and dot labels', () => {
    const s = { count: 38, sinceMs: new Date(2026, 11, 23, 13, 2).getTime() };
    const now = new Date(2026, 11, 23, 15, 0).getTime();
    expect(summaryText(s, now)).toBe('38 earlier events since 13:02');
    expect(summaryText({ count: 1, sinceMs: s.sinceMs }, now)).toBe('1 earlier event since 13:02');
    expect(dotLabel({ startMs: s.sinceMs, count: 3, events: [] }, now)).toBe(
      '3 earlier events around 13:02',
    );
  });
});

describe('time grouping', () => {
  it('merges events within the same 5-minute bucket and splits across the boundary', () => {
    const base = Date.parse('2026-12-23T13:00:00.000Z'); // a bucket boundary
    const at = (n: number, ms: number): EventRecord => ({
      ...ev(n, 'k1', 0),
      timestamp: new Date(base + ms).toISOString(),
    });
    const events = [at(4, 6 * MIN), at(3, 4 * MIN + 59_000), at(2, 1000), at(1, 0)];
    const lane = buildJourney(events, idx, { fullPerLane: 0 }).lanes[0]!;
    expect(lane.dots.map((d) => d.count)).toEqual([1, 3]);
  });
});

describe('new events', () => {
  it('flags only ids above the newest seen id; nothing before the first paint', () => {
    const events = [ev(7, 'k1', 0), ev(6, 'k1', 1), ev(5, 'k1', 2)];
    expect(freshEventIds(null, events)).toEqual([]);
    expect(freshEventIds(id(5), events)).toEqual([id(7), id(6)]);
    expect(freshEventIds(id(7), events)).toEqual([]);
    // Loading an older page ("Load more") is not new.
    expect(freshEventIds(id(7), [...events, ev(1, 'k1', 90)])).toEqual([]);
    expect(maxEventId(events)).toBe(id(7));
    expect(maxEventId([])).toBeNull();
  });
});

describe('announcements', () => {
  it('announces at once, then at most once per gap, joining what queued up', () => {
    let r = throttleAnnouncement({ lastAt: 0, queued: [] }, ['Hall light turned on'], 10_000);
    expect(r.text).toBe('Hall light turned on');
    r = throttleAnnouncement(r.state, ['Plug is now offline'], 12_000);
    expect(r.text).toBeUndefined();
    expect(r.waitMs).toBe(3000);
    r = throttleAnnouncement(r.state, ['Lamp: brightness 40'], 13_000);
    expect(r.waitMs).toBe(2000);
    r = throttleAnnouncement(r.state, [], 15_000);
    expect(r.text).toBe('2 new events. Latest: Lamp: brightness 40');
    expect(r.state.queued).toEqual([]);
  });
});
