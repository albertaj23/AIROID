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

export interface BackoffAttempt {
  /** 0 when this attempt may go ahead; else how long to wait. A refused attempt is not counted. */
  retryAfterMs: number;
  /** Takes back a counted attempt that was never tried (the hub was busy). */
  undo(): void;
}

export interface BackoffLimiter {
  /** Asks and counts in one step, so parallel attempts cannot overtake each other. */
  attempt(key: string): BackoffAttempt;
  /** After a success. */
  clear(key: string): void;
  size(): number;
}

/**
 * Slows repeated failures without ever locking a key out for good: `free` failures within
 * `windowMs`, then a wait that starts at 1 s and doubles up to `maxDelayMs`.
 */
export function createBackoffLimiter(opts: {
  clock: Clock;
  free?: number;
  windowMs?: number;
  maxDelayMs?: number;
  maxKeys?: number;
}): BackoffLimiter {
  const { clock, free = 10, windowMs = 15 * 60_000, maxDelayMs = 60_000 } = opts;
  const maxKeys = opts.maxKeys ?? 10_000;
  const keys = new Map<string, number[]>();
  const live = (key: string, now: number) =>
    (keys.get(key) ?? []).filter((t) => now - t < windowMs);

  /** Old keys go first, then those still within their free tries: a flood cannot reset a guess. */
  const prune = (now: number) => {
    for (const key of [...keys.keys()]) if (live(key, now).length === 0) keys.delete(key);
    const target = Math.floor(maxKeys * 0.9);
    for (const [key, times] of keys) {
      if (keys.size <= target) return;
      if (times.length < free) keys.delete(key);
    }
    for (const key of keys.keys()) {
      if (keys.size <= target) return;
      keys.delete(key);
    }
  };

  return {
    attempt(key) {
      const now = clock.now().getTime();
      const times = live(key, now);
      if (times.length >= free) {
        const delay = Math.min(maxDelayMs, 1000 * 2 ** (times.length - free));
        const wait = times.at(-1)! + delay - now;
        if (wait > 0) return { retryAfterMs: wait, undo: () => {} };
      }
      if (!keys.has(key) && keys.size >= maxKeys) prune(now);
      keys.set(key, [...times, now].slice(-(free + 10)));
      return {
        retryAfterMs: 0,
        undo: () => {
          const kept = keys.get(key);
          const i = kept?.lastIndexOf(now) ?? -1;
          if (i >= 0) kept!.splice(i, 1);
        },
      };
    },
    clear: (key) => void keys.delete(key),
    size: () => keys.size,
  };
}
