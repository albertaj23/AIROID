import { describe, expect, it } from 'vitest';
import {
  CONFIRM_AT,
  dragProgress,
  magnet,
  shouldConfirm,
  velocity,
} from '../../src/components/ui/slideMath';

describe('slide math (design 21.1)', () => {
  it('progress is the dragged share of the travel, clamped', () => {
    expect(dragProgress(0, 50, 200)).toBe(0.25);
    expect(dragProgress(0.4, 40, 200)).toBeCloseTo(0.6);
    expect(dragProgress(0, -10, 200)).toBe(0);
    expect(dragProgress(0, 900, 200)).toBe(1);
    expect(dragProgress(0.5, 10, 0)).toBe(0);
  });

  it('pulls the thumb towards the target from 70 %, docking where release confirms', () => {
    expect(magnet(0.69)).toBe(0.69);
    expect(magnet(0.7)).toBeCloseTo(0.85);
    expect(magnet(0.91)).toBeLessThan(1);
    expect(magnet(CONFIRM_AT)).toBe(1);
  });

  it('confirms at 92 %, or on a fast flick past 60 %', () => {
    expect(shouldConfirm(0.92, 0)).toBe(true);
    expect(shouldConfirm(0.91, 0)).toBe(false);
    expect(shouldConfirm(0.65, 1.3)).toBe(true);
    expect(shouldConfirm(0.65, 1.2)).toBe(false);
    expect(shouldConfirm(0.6, 5)).toBe(false);
  });

  it('measures speed over the last 100 ms only', () => {
    expect(velocity([])).toBe(0);
    expect(velocity([{ x: 0, t: 0 }])).toBe(0);
    expect(
      velocity([
        { x: 0, t: 0 },
        { x: 100, t: 50 },
      ]),
    ).toBe(2);
    // A fast start, then the pointer rests before release.
    expect(
      velocity([
        { x: 0, t: 0 },
        { x: 200, t: 20 },
        { x: 200, t: 400 },
      ]),
    ).toBe(0);
  });
});
