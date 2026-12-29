/** Injected time source (AGENT_GUIDELINES §2). Logic never calls Date.now() directly. */
export interface Clock {
  now(): Date;
  /** ISO-8601 UTC with milliseconds — the contract Timestamp format. */
  nowIso(): string;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}
export type TimerHandle = { readonly __timer: unique symbol } | number | NodeJS.Timeout;

export const systemClock: Clock = {
  now: () => new Date(),
  nowIso: () => new Date().toISOString(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** Deterministic clock for tests: time only moves when advance()/set() is called. */
export class FakeClock implements Clock {
  private t: number;
  private seq = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();

  constructor(start: Date | string = '2026-01-01T00:00:00.000Z') {
    this.t = new Date(start).getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  nowIso(): string {
    return new Date(this.t).toISOString();
  }
  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = ++this.seq;
    this.timers.set(id, { at: this.t + Math.max(0, ms), fn });
    return id;
  }
  clearTimeout(handle: TimerHandle): void {
    this.timers.delete(handle as number);
  }
  /** Moves time forward, firing due timers in order (timers scheduled while firing also run). */
  advance(ms: number): void {
    const target = this.t + ms;
    for (;;) {
      let nextId: number | undefined;
      let next: { at: number; fn: () => void } | undefined;
      for (const [id, tm] of this.timers)
        if (tm.at <= target && (!next || tm.at < next.at || (tm.at === next.at && id < nextId!))) {
          next = tm;
          nextId = id;
        }
      if (!next || nextId === undefined) break;
      this.timers.delete(nextId);
      this.t = next.at;
      next.fn();
    }
    this.t = target;
  }
  set(date: Date | string): void {
    this.t = new Date(date).getTime();
  }
  pendingTimers(): number {
    return this.timers.size;
  }
}
