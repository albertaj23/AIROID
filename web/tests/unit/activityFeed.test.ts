import type { EventRecord } from '@nexus/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UiCapability } from '../../src/api/tolerant';
import {
  buildLines,
  dayLabel,
  groupDays,
  lineDetail,
  spanText,
  type Context,
} from '../../src/lib/activity/feed';

const power: UiCapability = { name: 'power', type: 'boolean', writable: true };
const bright: UiCapability = {
  name: 'brightness',
  type: 'integer',
  writable: true,
  min: 0,
  max: 100,
};
const context: Context = () => ({ deviceName: 'Lamp', capabilities: [power, bright] });

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/London';
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

let n = 0;
const T0 = Date.parse('2026-12-30T12:00:00Z');
const PRIYA = { id: 'usr_1', username: 'priya' };
const SAM = { id: 'usr_2', username: 'sam' };
function ev(
  seconds: number,
  o: Partial<EventRecord> & { value?: number | boolean; capability?: string } = {},
): EventRecord {
  const { value = 50, capability = 'brightness', ...rest } = o;
  return {
    id: `evt_${String(10_000 + ++n)}`,
    type: 'command.succeeded',
    deviceId: 'dev_a',
    actor: PRIYA,
    payload: { capability, value },
    timestamp: new Date(T0 + seconds * 1000).toISOString(),
    ...rest,
  };
}
/** Newest first, as the hub returns them. */
const sizes = (events: EventRecord[]) => buildLines(events, context).map((l) => l.events.length);

describe('[FR-LOG-04] folding', () => {
  it('makes one line of quick changes, with the newest as its words', () => {
    const events = [ev(20, { value: 70 }), ev(12, { value: 64 }), ev(0, { value: 52 })];
    const [line, ...rest] = buildLines(events, context);
    expect(rest).toEqual([]);
    expect(line!.event.payload.value).toBe(70);
    expect(lineDetail(line!)).toBe('3 changes in 20 seconds');
  });

  it('never folds across people, devices, capabilities or a long pause', () => {
    expect(sizes([ev(10), ev(0, { actor: SAM })])).toEqual([1, 1]);
    expect(sizes([ev(10), ev(0, { deviceId: 'dev_b' })])).toEqual([1, 1]);
    expect(sizes([ev(10), ev(0, { capability: 'power', value: true })])).toEqual([1, 1]);
    expect(sizes([ev(200), ev(0)])).toEqual([1, 1]);
    expect(sizes([ev(20), ev(10, { deviceId: 'dev_b' }), ev(0)])).toEqual([1, 1, 1]);
  });

  it('never folds on, off or a lock: an unlock is not hidden behind the lock after it', () => {
    const lock = { capability: 'locked' };
    expect(sizes([ev(9, { ...lock, value: true }), ev(0, { ...lock, value: false })])).toEqual([
      1, 1,
    ]);
    const state = (value: string) => ({ payload: { capability: 'lock_state', value } });
    expect(sizes([ev(9, state('locked')), ev(0, state('unlocked'))])).toEqual([1, 1]);
    const power = { capability: 'power' };
    expect(sizes([ev(9, { ...power, value: false }), ev(0, { ...power, value: true })])).toEqual([
      1, 1,
    ]);
  });

  it('never folds a failure', () => {
    const failed = ev(5, {
      type: 'command.failed',
      payload: { capability: 'brightness', value: 60, error: { code: 'ADAPTER_TIMEOUT' } },
    });
    expect(sizes([ev(10), failed, ev(0)])).toEqual([1, 1, 1]);
    expect(sizes([failed, { ...failed, id: 'evt_0' }])).toEqual([1, 1]);
  });

  it('never folds across midnight', () => {
    // 2026-12-31 00:00 in London.
    const midnight = 12 * 3600;
    expect(sizes([ev(midnight + 5), ev(midnight - 5)])).toEqual([1, 1]);
  });

  it('does not guess that unnamed commands came from one person', () => {
    expect(sizes([ev(5, { actor: undefined }), ev(0, { actor: undefined })])).toEqual([1, 1]);
  });

  it('keeps older lines as they were when a live event or an older page arrives', () => {
    const page = [ev(200), ev(190), ev(10), ev(0)];
    const before = buildLines(page, context);
    const live = buildLines([ev(205), ...page], context);
    expect(live.map((l) => l.key)).toEqual(before.map((l) => l.key));
    expect(live.map((l) => l.events.length)).toEqual([3, 2]);
    const older = buildLines([...page, ev(-10)], context);
    expect(older[0]).toEqual(before[0]);
    expect(older[1]!.events.map((e) => e.id).slice(0, 2)).toEqual(
      before[1]!.events.map((e) => e.id),
    );
  });
});

describe('[FR-LOG-04] a command and the change it caused are one line', () => {
  const change = (seconds: number, values: Record<string, unknown>) =>
    ev(seconds, {
      type: 'device.state_changed',
      actor: undefined,
      payload: { changed: Object.keys(values), values },
    });

  it('drops the echo, whichever way round they were logged', () => {
    const command = ev(10, { value: 70 });
    expect(sizes([change(10, { brightness: 70 }), command])).toEqual([1]);
    expect(sizes([command, change(10, { brightness: 70 })])).toEqual([1]);
  });

  it('drops the edit that is only the other half of a move', () => {
    const moved = ev(10, { type: 'device.moved', payload: { toGroupId: 'grp_1' } });
    const edited = (s: number) => ev(s, { type: 'device.updated', payload: {} });
    expect(buildLines([edited(10), moved], context)).toHaveLength(1);
    expect(buildLines([edited(100), moved], context)).toHaveLength(2);
  });

  it('keeps a different value, another device, or a later change at the device', () => {
    expect(sizes([change(10, { brightness: 20 }), ev(9, { value: 70 })])).toEqual([1, 1]);
    expect(sizes([change(100, { brightness: 70 }), ev(0, { value: 70 })])).toEqual([1, 1]);
  });
});

describe('[FR-LOG-04] a device that went and came back', () => {
  const status = (seconds: number, s: string) =>
    ev(seconds, { type: 'device.status_changed', actor: undefined, payload: { status: s } });

  it('is one line saying how long it was away', () => {
    const lines = buildLines([status(14 * 60, 'online'), status(0, 'offline')], context);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.event.payload.status).toBe('offline');
    expect(lineDetail(lines[0]!)).toBe('It came back after 14 minutes');
  });

  it('stays two lines when it came back another day', () => {
    expect(sizes([status(86_400, 'online'), status(0, 'offline')])).toEqual([1, 1]);
  });
});

describe('[FR-LOG-04] days are the person’s own calendar days', () => {
  const label = (iso: string, now: string) => dayLabel(Date.parse(iso), Date.parse(now));

  it('says Today, Yesterday, then weekday and date', () => {
    const now = '2026-12-30T12:00:00Z';
    expect(label('2026-12-30T00:00:00Z', now)).toBe('Today');
    expect(label('2026-12-29T23:59:00Z', now)).toBe('Yesterday');
    expect(label('2026-12-28T10:00:00Z', now)).toBe('Monday 28 December');
    expect(label('2025-12-28T10:00:00Z', now)).toBe('Sunday 28 December 2025');
  });

  it('is right across a clock change', () => {
    // Clocks went back on 25 October 2026: that day was 25 hours long.
    expect(label('2026-10-25T00:30:00+01:00', '2026-10-26T00:15:00Z')).toBe('Yesterday');
    // And forward on 29 March 2026: 23 hours.
    expect(label('2026-03-28T23:30:00Z', '2026-03-30T00:15:00+01:00')).toBe('Saturday 28 March');
  });

  it('groups lines under their day, in order', () => {
    const lines = buildLines([ev(0), ev(-86_400)], context);
    expect(groupDays(lines, T0).map((d) => [d.label, d.lines.length])).toEqual([
      ['Today', 1],
      ['Yesterday', 1],
    ]);
  });

  it('words a span of time', () => {
    expect([spanText(200), spanText(20_000), spanText(60_000), spanText(7_200_000)]).toEqual([
      '1 second',
      '20 seconds',
      '1 minute',
      '2 hours',
    ]);
  });
});
