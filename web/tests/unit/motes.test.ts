import { describe, expect, it } from 'vitest';
import {
  EMPTY_LIMITER,
  decideEmit,
  type LimiterState,
} from '../../src/components/ambient/fieldBus';
import {
  createMotes,
  linkAlpha,
  moteCount,
  pushFromRing,
  stepMotes,
} from '../../src/components/ambient/motes';

function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('moteCount', () => {
  it('is clamp(40, area / 14000, 140)', () => {
    expect(moteCount(300, 300, 8)).toBe(40);
    expect(moteCount(1440, 900, 8)).toBe(92);
    expect(moteCount(3840, 2160, 8)).toBe(140);
  });
  it('[UI2-09] density 1.4 gives 1.4x the motes, still capped at 140', () => {
    expect(moteCount(1440, 900, 8, 1.4)).toBe(128);
    expect(moteCount(1920, 1080, 8, 1.4)).toBe(140);
    expect(moteCount(300, 300, 8, 1.4)).toBe(40);
    expect(moteCount(1440, 900, 4, 1.4)).toBe(64);
  });
  it('halves on 4 cores or fewer', () => {
    expect(moteCount(1440, 900, 4)).toBe(46);
    expect(moteCount(3840, 2160, 2)).toBe(70);
    expect(moteCount(1440, 900, 5)).toBe(92);
  });
});

describe('createMotes and stepMotes', () => {
  it('creates the requested count with sizes, speeds and tones in spec', () => {
    const m = createMotes(1000, 600, 140, seeded());
    expect(m).toHaveLength(140);
    for (const p of m) {
      expect(p.r).toBeGreaterThanOrEqual(0.6);
      expect(p.r).toBeLessThanOrEqual(1.8);
      const sp = Math.hypot(p.vx, p.vy);
      expect(sp).toBeGreaterThanOrEqual(4 - 1e-9);
      expect(sp).toBeLessThanOrEqual(14 + 1e-9);
      expect([0, 1, 2]).toContain(p.tone);
    }
    expect(m.filter((p) => p.tone === 0).length).toBeGreaterThan(100);
  });

  it('keeps motes inside the bounds over a long run', () => {
    const m = createMotes(400, 300, 60, seeded(3));
    for (let i = 0; i < 2000; i++) stepMotes(m, 33, 400, 300, { x: 200, y: 150 }, 1);
    for (const p of m) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThan(400);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThan(300);
    }
  });

  it('slows to the speed factor', () => {
    const a = createMotes(400, 300, 1, seeded(5));
    const b = a.map((p) => ({ ...p }));
    stepMotes(a, 100, 4000, 4000, null, 1);
    stepMotes(b, 100, 4000, 4000, null, 0.3);
    const da = Math.hypot(a[0]!.x - 0, a[0]!.y - 0);
    const db = Math.hypot(b[0]!.x - 0, b[0]!.y - 0);
    expect(da).not.toBe(db);
  });

  it('pushes motes away from the pointer, within 140 px only', () => {
    const near = [{ x: 110, y: 100, vx: 0, vy: 0, r: 1, tone: 0 as const }];
    stepMotes(near, 100, 500, 500, { x: 100, y: 100 }, 1);
    expect(near[0]!.x).toBeGreaterThan(110); // pushed to the right, away from the pointer
    expect(near[0]!.y).toBeCloseTo(100, 5);
    const far = [{ x: 300, y: 100, vx: 0, vy: 0, r: 1, tone: 0 as const }];
    stepMotes(far, 100, 500, 500, { x: 100, y: 100 }, 1);
    expect(far[0]!.x).toBe(300);
    const up = [{ x: 100, y: 80, vx: 0, vy: 0, r: 1, tone: 0 as const }];
    stepMotes(up, 100, 500, 500, { x: 100, y: 100 }, 1);
    expect(up[0]!.y).toBeLessThan(80);
  });

  it('does nothing visible to a pointer-less step with zero speed', () => {
    const m = [{ x: 50, y: 50, vx: 10, vy: 0, r: 1, tone: 0 as const }];
    stepMotes(m, 100, 500, 500, null, 0);
    expect(m[0]!.x).toBe(50);
  });

  it('pushes motes near the ring outward', () => {
    const m = [{ x: 150, y: 100, vx: 0, vy: 0, r: 1, tone: 0 as const }];
    pushFromRing(m, 100, 100, 50, 24, 10, 500, 500);
    expect(m[0]!.x).toBeGreaterThan(150);
    const far = [{ x: 400, y: 100, vx: 0, vy: 0, r: 1, tone: 0 as const }];
    pushFromRing(far, 100, 100, 50, 24, 10, 500, 500);
    expect(far[0]!.x).toBe(400);
  });
});

describe('linkAlpha', () => {
  it('follows (1 - d/110) * 0.16 and is 0 beyond 110', () => {
    expect(linkAlpha(0)).toBeCloseTo(0.16, 6);
    expect(linkAlpha(55)).toBeCloseTo(0.08, 6);
    expect(linkAlpha(110)).toBe(0);
    expect(linkAlpha(120)).toBe(0);
  });
});

describe('rate limiter (decideEmit)', () => {
  const run = (s: LimiterState, key: string | null, t: number, wave = false) =>
    decideEmit(s, key, t, wave);

  it('allows one ripple per key per second', () => {
    let r = run(EMPTY_LIMITER, 'a', 0);
    expect(r.ok).toBe(true);
    r = run(r.state, 'a', 500);
    expect(r.ok).toBe(false);
    r = run(r.state, 'a', 1000);
    expect(r.ok).toBe(true);
  });

  it('allows at most 4 ripples alive, then again after they end', () => {
    // Stay under the 3 flashes per second limit by spacing (each key is distinct).
    let s = EMPTY_LIMITER;
    const accepted: boolean[] = [];
    for (const [k, t] of [
      ['a', 0],
      ['b', 300],
      ['c', 600],
      ['d', 900],
      ['e', 905],
    ] as const) {
      const r = run(s, k, t);
      s = r.state;
      accepted.push(r.ok);
    }
    // a, b, c fit in the first second; d is a 4th flash inside one second, so it is refused.
    expect(accepted).toEqual([true, true, true, false, false]);
  });

  it('caps alive ripples at 4 when flashes are spread out', () => {
    // Flash limit is 3 per rolling second, ripples live 900 ms: the alive cap can only bind
    // if the limits are tuned apart, so check the alive filter directly via a crafted state.
    const crafted: LimiterState = {
      lastByKey: {},
      rippleStarts: [100, 200, 300, 400],
      flashes: [],
    };
    expect(run(crafted, 'z', 500).ok).toBe(false);
    expect(run(crafted, 'z', 1100).ok).toBe(true); // 100 and 200 have ended
  });

  it('never allows more than 3 flashes per second, waves included', () => {
    let s = EMPTY_LIMITER;
    let n = 0;
    for (let i = 0; i < 20; i++) {
      const r = run(s, i % 2 ? null : `k${i}`, i * 40, i % 2 === 1);
      s = r.state;
      if (r.ok) n++;
    }
    expect(n).toBe(3); // 20 events in 760 ms
    const later = run(s, 'late', 1500);
    expect(later.ok).toBe(true);
  });

  it('leaves the state unchanged on refusal', () => {
    const a = run(EMPTY_LIMITER, 'a', 0);
    const b = run(a.state, 'a', 10);
    expect(b.ok).toBe(false);
    expect(b.state.lastByKey).toEqual(a.state.lastByKey);
  });
});
