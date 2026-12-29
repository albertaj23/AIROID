import '../../src/net-guard.setup.js';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  lagSummary,
  percentile,
  randomInt,
  rounded,
  seededRng,
  summarize,
} from '../../src/load/stats.js';

describe('load statistics', () => {
  it('[NFR-PERF-01] nearest-rank percentiles on a known set', () => {
    const s = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(percentile(s, 0.5)).toBe(50);
    expect(percentile(s, 0.95)).toBe(95);
    expect(percentile(s, 0.99)).toBe(99);
    expect(percentile(s, 1)).toBe(100);
    expect(percentile(s, 0)).toBe(1);
    expect(percentile([7], 0.99)).toBe(7);
    // 10 samples: p95 and p99 are the largest (rank ceil(9.5)=10, ceil(9.9)=10).
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 1000], 0.95)).toBe(1000);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 1000], 0.5)).toBe(5);
  });

  it('[NFR-PERF-01] empty input gives NaN (never a passing 0) and bad p throws', () => {
    expect(percentile([], 0.5)).toBeNaN();
    const e = summarize([]);
    expect(e.count).toBe(0);
    expect(e.p99).toBeNaN();
    expect(e.max).toBeNaN();
    expect(() => percentile([1], 1.5)).toThrow(RangeError);
    expect(() => percentile([1], Number.NaN)).toThrow(RangeError);
  });

  it('[NFR-PERF-01] summarize does not depend on input order and does not mutate it', () => {
    const input = [30, 10, 20];
    const s = summarize(input);
    expect(input).toEqual([30, 10, 20]);
    expect(s).toEqual({ count: 3, min: 10, mean: 20, p50: 20, p95: 30, p99: 30, max: 30 });
  });

  it('[NFR-PERF-01][NFR-PERF-02] property: min <= p50 <= p95 <= p99 <= max, each one a sample', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1e6, noNaN: true }), { minLength: 1, maxLength: 500 }),
        (xs) => {
          const s = summarize(xs);
          expect(s.count).toBe(xs.length);
          expect(s.min).toBeLessThanOrEqual(s.p50);
          expect(s.p50).toBeLessThanOrEqual(s.p95);
          expect(s.p95).toBeLessThanOrEqual(s.p99);
          expect(s.p99).toBeLessThanOrEqual(s.max);
          for (const v of [s.p50, s.p95, s.p99]) expect(xs).toContain(v);
          // nearest rank: at least p of the samples are <= the percentile
          expect(xs.filter((x) => x <= s.p95).length).toBeGreaterThanOrEqual(
            Math.ceil(0.95 * xs.length),
          );
          expect(s.mean).toBeGreaterThanOrEqual(s.min - 1e-6);
          expect(s.mean).toBeLessThanOrEqual(s.max + 1e-6);
        },
      ),
    );
  });

  it('rounds numeric fields and turns NaN into null', () => {
    expect(rounded({ a: 1.23456, b: Number.NaN, c: 'x' })).toEqual({ a: 1.23, b: null, c: 'x' });
  });

  it('seeded RNG is reproducible, in [0, 1), and randomInt stays in range', () => {
    const a = seededRng(42);
    const b = seededRng(42);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(seededRng(43)()).not.toBe(xs[0]);
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: -50, max: 50 }), fc.nat(100), (seed, lo, w) => {
        const r = seededRng(seed);
        for (let i = 0; i < 20; i++) {
          const v = randomInt(r, lo, lo + w);
          expect(Number.isInteger(v) && v >= lo && v <= lo + w).toBe(true);
        }
      }),
    );
  });

  it('event-loop lag subtracts the sampling resolution and floors at 0', () => {
    const ns = (ms: number) => ms * 1e6;
    const h = {
      count: 3,
      min: ns(9.2),
      mean: ns(11),
      max: ns(107),
      percentile: (p: number) => ns(p >= 99 ? 20 : 11),
    };
    const s = lagSummary(h, 10);
    expect(s.min).toBe(0);
    expect(s.mean).toBeCloseTo(1);
    expect(s.p99).toBeCloseTo(10);
    expect(s.max).toBeCloseTo(97);
    expect(lagSummary({ ...h, count: 0 }, 10).p99).toBeNaN();
  });
});
