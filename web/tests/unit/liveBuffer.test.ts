import type { DeviceState } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import {
  acquireLiveBuffer,
  feedFromStore,
  LIVE_MAX_POINTS,
  LiveBuffer,
} from '../../src/components/charts/liveBuffer';
import { DeviceStore } from '../../src/store/deviceStore';
import { lightDevice, stateAt } from '../mocks/factories';

describe('LiveBuffer', () => {
  it('caps a series at 300 points, dropping the oldest', () => {
    const b = new LiveBuffer();
    for (let i = 0; i < LIVE_MAX_POINTS + 25; i++) b.record('d', 'temperature_c', i, 1000 + i);
    const s = b.get('d', 'temperature_c');
    expect(s.points).toHaveLength(300);
    expect(s.points[0]!.value).toBe(25);
    expect(s.points.at(-1)!.value).toBe(324);
  });

  it('keeps order, per (device, capability), and the first-record time', () => {
    const b = new LiveBuffer();
    b.record('d', 'a', 1, 500);
    b.record('d', 'b', 9, 600);
    b.record('d', 'a', 2, 700);
    expect(b.get('d', 'a').points.map((p) => p.value)).toEqual([1, 2]);
    expect(b.get('d', 'a').since).toBe(500);
    expect(b.get('d', 'b').since).toBe(600);
    expect(b.get('x', 'a').since).toBeUndefined();
  });

  it('returns a stable snapshot until the next record and notifies listeners', () => {
    const b = new LiveBuffer();
    let calls = 0;
    const off = b.subscribe(() => calls++);
    b.record('d', 'a', 1, 1);
    const s1 = b.get('d', 'a');
    expect(b.get('d', 'a')).toBe(s1);
    b.record('d', 'a', 2, 2);
    expect(b.get('d', 'a')).not.toBe(s1);
    off();
    b.record('d', 'a', 3, 3);
    expect(calls).toBe(2);
  });
});

describe('feedFromStore', () => {
  const dev = lightDevice();
  const st = (v: number, reported: DeviceState['reported']) => stateAt(dev.id, v, reported);

  it('records numeric values from newer states only, and stops after unsubscribe', () => {
    const store = new DeviceStore();
    const token = store.beginSnapshot();
    store.applySnapshot(token, [{ ...dev, state: st(1, { brightness: 10, power: true }) }]);
    const b = new LiveBuffer();
    const off = feedFromStore(store, b);
    expect(b.get(dev.id, 'brightness').points).toHaveLength(0); // baseline is not a live reading
    store.applyState(st(2, { brightness: 20, power: true }));
    store.applyState(st(2, { brightness: 99, power: true })); // not newer: ignored by the store
    store.applyState(st(3, { brightness: 30, power: false }));
    expect(b.get(dev.id, 'brightness').points.map((p) => p.value)).toEqual([20, 30]);
    expect(b.get(dev.id, 'power').points).toHaveLength(0); // booleans are not plotted
    off();
    store.applyState(st(4, { brightness: 40, power: false }));
    expect(b.get(dev.id, 'brightness').points).toHaveLength(2);
  });

  it('shares one buffer per store and clears it when the last user leaves', () => {
    const store = new DeviceStore();
    const a = acquireLiveBuffer(store);
    const c = acquireLiveBuffer(store);
    expect(a.buffer).toBe(c.buffer);
    a.buffer.record('d', 'x', 1, 1);
    a.release();
    expect(c.buffer.get('d', 'x').points).toHaveLength(1);
    c.release();
    expect(c.buffer.get('d', 'x').points).toHaveLength(0);
  });
});
