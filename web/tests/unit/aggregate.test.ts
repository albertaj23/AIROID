import type { CommandRecord, EventRecord } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import {
  bucketEvents,
  latencies,
  outcomeCounts,
  statusCounts,
} from '../../src/components/charts/aggregate';

const H = 3_600_000;
const NOW = new Date(2026, 11, 25, 12, 30, 0).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
let n = 0;
const ev = (type: EventRecord['type'], at: number, payload: Record<string, unknown> = {}) =>
  ({ id: `evt_${n++}`, type, payload, timestamp: iso(at) }) as EventRecord;
const cmd = (status: CommandRecord['status'], created: number, done?: number) =>
  ({
    id: `cmd_${n++}`,
    deviceId: 'dev_x',
    request: { type: 'toggle', capability: 'power' },
    status,
    createdAt: iso(created),
    ...(done === undefined ? {} : { completedAt: iso(done) }),
  }) as CommandRecord;

describe('bucketEvents', () => {
  it('returns no buckets for no events', () => {
    const r = bucketEvents([], NOW);
    expect(r).toEqual({ granularity: 'hour', buckets: [], span: { from: NOW, to: NOW }, total: 0 });
  });

  it('counts per type per hour, with real zero buckets between', () => {
    const r = bucketEvents(
      [
        ev('command.succeeded', NOW - 2 * H),
        ev('command.succeeded', NOW - 2 * H + 1000),
        ev('device.state_changed', NOW),
      ],
      NOW,
    );
    expect(r.granularity).toBe('hour');
    expect(r.total).toBe(3);
    expect(r.span).toEqual({ from: NOW - 2 * H, to: NOW });
    const sum = (t: 'command.succeeded' | 'device.state_changed') =>
      r.buckets.reduce((a, b) => a + (b.counts[t] ?? 0), 0);
    expect(sum('command.succeeded')).toBe(2);
    expect(sum('device.state_changed')).toBe(1);
    expect(r.buckets.length).toBeGreaterThanOrEqual(3);
    expect(
      r.buckets.some((b) => Object.keys(b.counts).length === 0) || r.buckets.length === 3,
    ).toBe(true);
    const starts = r.buckets.map((b) => b.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('is hourly at exactly 48 h and daily just past it', () => {
    expect(bucketEvents([ev('server.started', NOW - 48 * H)], NOW).granularity).toBe('hour');
    const daily = bucketEvents(
      [ev('server.started', NOW - 48 * H - 1), ev('server.started', NOW)],
      NOW,
    );
    expect(daily.granularity).toBe('day');
    expect(daily.buckets.length).toBeGreaterThanOrEqual(3);
    for (const b of daily.buckets) expect(new Date(b.start).getHours()).toBe(0);
  });
});

describe('outcomeCounts', () => {
  it('splits failures by payload status and ignores other events', () => {
    const r = outcomeCounts([
      ev('command.succeeded', NOW),
      ev('command.succeeded', NOW),
      ev('command.failed', NOW, { status: 'failed' }),
      ev('command.failed', NOW, { status: 'timed_out' }),
      ev('command.failed', NOW, { status: 'rejected' }),
      ev('command.failed', NOW, {}),
      ev('device.state_changed', NOW),
    ]);
    expect(r).toEqual({ succeeded: 2, failed: 2, timed_out: 1, rejected: 1, total: 6 });
  });
  it('is all zero for no events', () => {
    expect(outcomeCounts([]).total).toBe(0);
  });
});

describe('latencies', () => {
  it('skips pending and unfinished commands and sorts oldest first', () => {
    const r = latencies([
      cmd('succeeded', NOW, NOW + 120),
      cmd('pending', NOW - 500),
      cmd('timed_out', NOW - 9000, NOW - 4000),
      cmd('succeeded', NOW - 100),
    ]);
    expect(r.map((l) => [l.ms, l.status])).toEqual([
      [5000, 'timed_out'],
      [120, 'succeeded'],
    ]);
  });
});

describe('statusCounts', () => {
  it('counts online, offline and unknown', () => {
    expect(
      statusCounts([
        { status: 'online' },
        { status: 'online' },
        { status: 'offline' },
        { status: 'unknown' },
      ]),
    ).toEqual({ online: 2, offline: 1, unknown: 1, total: 4 });
    expect(statusCounts([]).total).toBe(0);
  });
});
