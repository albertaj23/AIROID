/**
 * Small statistics helpers for the load suite (TST-002). Pure functions, unit-tested in
 * harness/tests/load/stats.test.ts.
 */

/** Summary of a set of samples (milliseconds unless stated otherwise). */
export interface Summary {
  count: number;
  min: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/**
 * Nearest-rank percentile of an ascending-sorted array (`p` in 0..1): the smallest sample such
 * that at least `p` of all samples are <= it. NaN for an empty array.
 */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  if (!(p >= 0 && p <= 1)) throw new RangeError(`percentile p must be in [0, 1], got ${p}`);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1] as number;
}

/** count/min/mean/p50/p95/p99/max of the samples (NaN fields when there are none). */
export function summarize(samples: readonly number[]): Summary {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    count: n,
    min: n ? (sorted[0] as number) : Number.NaN,
    mean: n ? sum / n : Number.NaN,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: n ? (sorted[n - 1] as number) : Number.NaN,
  };
}

/** Rounds every numeric field to `digits` decimals (for a readable report). NaN becomes null. */
export function rounded<T extends object>(o: T, digits = 2): { [K in keyof T]: T[K] | null } {
  const f = 10 ** digits;
  const out = {} as { [K in keyof T]: T[K] | null };
  for (const [k, v] of Object.entries(o) as Array<[keyof T, T[keyof T]]>) {
    out[k] =
      typeof v === 'number'
        ? ((Number.isFinite(v) ? Math.round(v * f) / f : null) as T[keyof T] | null)
        : v;
  }
  return out;
}

/**
 * Seeded PRNG (mulberry32), so a load run's request mix is reproducible from its seed
 * (AGENT_GUIDELINES §2: no Math.random in logic). Returns floats in [0, 1).
 */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [min, max] from a [0, 1) RNG. */
export function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** The subset of perf_hooks' IntervalHistogram the lag summary needs. */
export interface LagHistogram {
  count: number;
  min: number;
  mean: number;
  max: number;
  percentile(p: number): number;
}

/**
 * Event-loop lag from a monitorEventLoopDelay histogram (ns). The histogram records whole timer
 * intervals, so the sampling resolution is subtracted (floored at 0): an idle loop reads ~0 ms.
 */
export function lagSummary(h: LagHistogram, resolutionMs: number): Summary {
  const ms = (ns: number) =>
    Number.isFinite(ns) ? Math.max(0, ns / 1e6 - resolutionMs) : Number.NaN;
  if (h.count === 0)
    return { count: 0, min: NaN, mean: NaN, p50: NaN, p95: NaN, p99: NaN, max: NaN };
  return {
    count: h.count,
    min: ms(h.min),
    mean: ms(h.mean),
    p50: ms(h.percentile(50)),
    p95: ms(h.percentile(95)),
    p99: ms(h.percentile(99)),
    max: ms(h.max),
  };
}
