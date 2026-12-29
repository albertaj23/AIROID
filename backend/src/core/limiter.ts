/**
 * A sliding-window attempt counter on the injected Clock, in memory (a restart clears it). Reading
 * and recording are separate and synchronous, so a caller that does both without awaiting cannot be
 * overtaken.
 */
import type { Clock } from './clock.js';

export interface AttemptLimiter {
  /** 0 while `key` has attempts left, else the milliseconds until it has one again. */
  retryAfterMs(key: string): number;
  record(key: string): void;
}

export function createAttemptLimiter(opts: {
  clock: Clock;
  max: number;
  windowMs: number;
  /** Past this many keys, expired and then the oldest ones are dropped. */
  maxKeys?: number;
}): AttemptLimiter {
  const { clock, max, windowMs, maxKeys = 10_000 } = opts;
  const attempts = new Map<string, number[]>();
  const live = (key: string, now: number) =>
    (attempts.get(key) ?? []).filter((t) => now - t < windowMs);

  const prune = (now: number) => {
    for (const key of [...attempts.keys()]) if (live(key, now).length === 0) attempts.delete(key);
    for (const key of attempts.keys()) {
      if (attempts.size < maxKeys) break;
      attempts.delete(key);
    }
  };

  return {
    retryAfterMs(key) {
      const now = clock.now().getTime();
      const times = live(key, now);
      return times.length < max ? 0 : times[times.length - max]! + windowMs - now;
    },
    record(key) {
      const now = clock.now().getTime();
      if (!attempts.has(key) && attempts.size >= maxKeys) prune(now);
      attempts.set(key, [...live(key, now), now].slice(-max));
    },
  };
}
