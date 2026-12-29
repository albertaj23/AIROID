/** Bounded tables and rate limiting. */

/** A Map that holds at most `max` entries and evicts the least recently used one. */
export class LruMap<V> {
  private readonly entries = new Map<string, V>();

  constructor(private readonly max: number) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: string): V | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: string, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.max) {
      this.entries.delete(this.entries.keys().next().value as string);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  /** Removes every entry for which `dead` is true. */
  prune(dead: (value: V) => boolean): void {
    for (const [key, value] of this.entries) if (dead(value)) this.entries.delete(key);
  }
}

export interface Rate {
  /** Packets per second. */
  perSecond: number;
  burst: number;
}

export class TokenBucket {
  private tokens: number;

  constructor(
    private readonly rate: Rate,
    private at: number,
  ) {
    this.tokens = rate.burst;
  }

  take(nowMs: number): boolean {
    const refill = (Math.max(0, nowMs - this.at) * this.rate.perSecond) / 1000;
    this.tokens = Math.min(this.rate.burst, this.tokens + refill);
    this.at = nowMs;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
