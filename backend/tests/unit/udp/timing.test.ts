import { describe, expect, it } from 'vitest';
import { createRateLimiter, retransmit } from '../../../src/adapters/udp/index.js';
import { FakeClock } from '../../../src/core/clock.js';

describe('command retransmits (ADR-0013)', () => {
  const run = (deadlineMs: number) => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z');
    const start = clock.now().getTime();
    const sent: number[] = [];
    let gaveUp: number | undefined;
    const stop = retransmit(
      clock,
      () => sent.push(clock.now().getTime() - start),
      deadlineMs,
      () => (gaveUp = clock.now().getTime() - start),
    );
    return { clock, sent, stop, gaveUp: () => gaveUp };
  };

  it('sends at once, then after 250, 500, 1000, 2000 and every 4000 ms until the deadline', () => {
    const r = run(15_000);
    r.clock.advance(60_000);
    expect(r.sent).toEqual([0, 250, 750, 1750, 3750, 7750, 11_750]);
    expect(r.gaveUp()).toBe(15_000);
    expect(r.clock.pendingTimers()).toBe(0);
  });

  it('stops at once when told to', () => {
    const r = run(5000);
    r.clock.advance(300);
    r.stop();
    r.clock.advance(10_000);
    expect(r.sent).toEqual([0, 250]);
    expect(r.gaveUp()).toBeUndefined();
    expect(r.clock.pendingTimers()).toBe(0);
  });
});

describe('rate limiter', () => {
  it('allows a burst, refills with time and keeps a bounded number of sources', () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z');
    const limit = createRateLimiter(clock, { perSecond: 2, burst: 3 }, 2);
    expect([1, 2, 3, 4].map(() => limit.take('a'))).toEqual([true, true, true, false]);
    clock.advance(500);
    expect([limit.take('a'), limit.take('a')]).toEqual([true, false]);
    for (let i = 0; i < 100; i++) limit.take(`src-${i}`);
    expect(limit.size).toBe(2);
  });
});
