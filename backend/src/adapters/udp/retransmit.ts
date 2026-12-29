/** `cmd` retransmission (ADR-0013): now, then after 250 ms, 500 ms, 1 s, 2 s, then every 4 s. */
import { RETRANSMIT_INITIAL_MS } from '@nexus/udp-protocol';
import type { Clock, TimerHandle } from '../../core/clock.js';

export const RETRANSMIT_MAX_MS = 4000;

/**
 * Calls `send` at once and again with doubling delays until `stop()` or `deadlineMs` has passed,
 * when `onDeadline` runs. Returns `stop`.
 */
export function retransmit(
  clock: Clock,
  send: () => void,
  deadlineMs: number,
  onDeadline: () => void,
): () => void {
  let timer: TimerHandle | undefined;
  let stopped = false;
  let elapsed = 0;
  let delay = RETRANSMIT_INITIAL_MS;
  const tick = () => {
    send();
    if (stopped) return;
    const wait = Math.min(delay, deadlineMs - elapsed);
    delay = Math.min(delay * 2, RETRANSMIT_MAX_MS);
    timer = clock.setTimeout(() => {
      elapsed += wait;
      if (elapsed < deadlineMs) return tick();
      stopped = true;
      onDeadline();
    }, wait);
  };
  tick();
  return () => {
    stopped = true;
    if (timer !== undefined) clock.clearTimeout(timer);
  };
}
