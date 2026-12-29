/** Injected randomness (simulator jitter, failure rates). Seeded in tests (NEXUS_SIM_SEED). */
export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
}

/** mulberry32 — small, fast, deterministic. Not for security. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

export function systemRng(): Rng {
  return { next: () => Math.random() };
}
