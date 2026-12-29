/** Token buckets per source, bounded in number: spoofed sources must not grow memory. */
import type { Clock } from '../../core/clock.js';

export interface Rate {
  perSecond: number;
  burst: number;
}

export function createRateLimiter(clock: Clock, rate: Rate, maxKeys = 10_000) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key: string): boolean {
      const now = clock.now().getTime();
      let b = buckets.get(key);
      if (!b) {
        // Oldest first out: a flood of new sources costs others at most a fresh bucket.
        if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value!);
        b = { tokens: rate.burst, at: now };
        buckets.set(key, b);
      }
      const refill = (Math.max(0, now - b.at) / 1000) * rate.perSecond;
      b.tokens = Math.min(rate.burst, b.tokens + refill);
      b.at = now;
      if (b.tokens < 1) return false;
      b.tokens -= 1;
      return true;
    },
    get size(): number {
      return buckets.size;
    },
  };
}
