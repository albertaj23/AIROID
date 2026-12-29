import { REPLAY_WINDOW } from './constants.js';

const SIZE = BigInt(REPLAY_WINDOW);
const MASK = (1n << SIZE) - 1n;

/**
 * 64-packet sliding window. Call `check` before authenticating a packet and `commit` only after it
 * authenticated, so forged packets cannot move the window.
 */
export class ReplayWindow {
  private top = -1n;
  /** Bit i set: counter `top - i` was accepted. */
  private seen = 0n;

  /** The highest counter accepted so far, or -1. */
  get highest(): bigint {
    return this.top;
  }

  check(counter: bigint): boolean {
    if (counter > this.top) return true;
    const age = this.top - counter;
    return age < SIZE && ((this.seen >> age) & 1n) === 0n;
  }

  commit(counter: bigint): void {
    if (counter > this.top) {
      const shift = counter - this.top;
      this.seen = shift < SIZE ? ((this.seen << shift) | 1n) & MASK : 1n;
      this.top = counter;
    } else {
      this.seen |= 1n << (this.top - counter);
    }
  }
}
