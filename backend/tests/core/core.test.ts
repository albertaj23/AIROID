import { describe, expect, it, vi } from 'vitest';
import { DeviceId, CommandId, EventId, idSchema } from '@nexus/contracts';
import { FakeClock, systemClock } from '../../src/core/clock.js';
import { InProcessEventBus } from '../../src/core/bus.js';
import { NexusError, isNexusError } from '../../src/core/errors.js';
import { SequentialIdGen, ulidIdGen } from '../../src/core/ids.js';
import { seededRng } from '../../src/core/rng.js';

describe('ids', () => {
  it('[FR-DEV-02] generated ids satisfy the contract and sort by creation', () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const gen = ulidIdGen(clock);
    const a = gen.next('device');
    clock.advance(1);
    const b = gen.next('device');
    expect(DeviceId.safeParse(a).success).toBe(true);
    expect(a < b).toBe(true);
    const same = [gen.next('event'), gen.next('event'), gen.next('event')];
    expect([...same].sort()).toEqual(same); // monotonic within one millisecond
    expect(same.every((x) => EventId.safeParse(x).success)).toBe(true);
  });
  it('sequential test ids are valid and increasing', () => {
    const gen = new SequentialIdGen();
    const ids = Array.from({ length: 40 }, () => gen.next('command'));
    expect(ids.every((x) => CommandId.safeParse(x).success)).toBe(true);
    expect([...ids].sort()).toEqual(ids);
    expect(idSchema('session').safeParse(gen.next('session')).success).toBe(true);
  });
});

describe('FakeClock', () => {
  it('fires timers in order only when advanced', () => {
    const c = new FakeClock('2026-12-23T10:00:00.000Z');
    const fired: string[] = [];
    c.setTimeout(() => fired.push('b'), 200);
    c.setTimeout(() => fired.push('a'), 100);
    const h = c.setTimeout(() => fired.push('never'), 150);
    c.clearTimeout(h);
    c.advance(99);
    expect(fired).toEqual([]);
    c.advance(1);
    expect(fired).toEqual(['a']);
    expect(c.nowIso()).toBe('2026-12-23T10:00:00.100Z');
    c.advance(1000);
    expect(fired).toEqual(['a', 'b']);
    expect(c.pendingTimers()).toBe(0);
  });
  it('runs timers scheduled by timers within the same advance', () => {
    const c = new FakeClock();
    const fired: number[] = [];
    c.setTimeout(() => {
      fired.push(1);
      c.setTimeout(() => fired.push(2), 10);
    }, 10);
    c.advance(25);
    expect(fired).toEqual([1, 2]);
  });
  it('system clock produces contract timestamps', () => {
    expect(systemClock.nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});

describe('seeded rng', () => {
  it('[FR-SIM-06] is deterministic per seed and in [0,1)', () => {
    const a = seededRng(42);
    const b = seededRng(42);
    const xs = Array.from({ length: 100 }, () => a.next());
    expect(xs).toEqual(Array.from({ length: 100 }, () => b.next()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(seededRng(43).next()).not.toBe(xs[0]);
  });
});

describe('event bus', () => {
  it('delivers in order, filters by type, isolates failing handlers', () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const bus = new InProcessEventBus(log);
    const seen: string[] = [];
    bus.subscribe(() => {
      throw new Error('bad handler');
    });
    bus.subscribe((e) => seen.push(`all:${e.type}`));
    const off = bus.on('device.deleted', (e) => seen.push(`del:${e.deviceId}`));
    const at = '2026-12-23T10:00:00.000Z';
    bus.publish({ type: 'server.started', bootId: 'boot_x', version: '1', at });
    bus.publish({ type: 'device.deleted', deviceId: 'dev_1', device: {} as never, at });
    off();
    bus.publish({ type: 'device.deleted', deviceId: 'dev_2', device: {} as never, at });
    expect(seen).toEqual([
      'all:server.started',
      'all:device.deleted',
      'del:dev_1',
      'all:device.deleted',
    ]);
    expect(log.error).toHaveBeenCalledTimes(3);
  });
});

describe('NexusError', () => {
  it('[FR-CMD-07] maps codes to HTTP status and error bodies', () => {
    const e = new NexusError('VALUE_OUT_OF_RANGE', 'brightness must be 0-100', {
      capability: 'brightness',
    });
    expect(isNexusError(e)).toBe(true);
    expect(e.httpStatus).toBe(422);
    expect(e.toBody('req-1')).toEqual({
      code: 'VALUE_OUT_OF_RANGE',
      message: 'brightness must be 0-100',
      details: { capability: 'brightness' },
      requestId: 'req-1',
    });
    expect(new NexusError('NOT_FOUND', 'x').toBody()).toEqual({ code: 'NOT_FOUND', message: 'x' });
  });
});
