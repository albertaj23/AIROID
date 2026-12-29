// Pure geometry and timing of the Pulse (docs/design/AIROID_DESIGN.md 7.4), kept apart from the
// component so it can be tested and reused.

const BASE_MS = 450;
const MAX_MS = 700;
export const BACK_MS = 300;
export const TRAIL_PX = 40;
export const TRAIL_STEPS = 8;
export const ALIVE_MAX = 6;
/** A Pulse that never hears a result is dropped after this long. */
export const WAIT_MS = 20_000;

export interface Pt {
  x: number;
  y: number;
}
export interface PulseSpec {
  id: string;
  from: Pt;
  to: Pt;
  /** Control point of the quadratic curve: 30% of the distance above the midpoint. */
  c: Pt;
  dist: number;
  ms: number;
}

const center = (r: DOMRect): Pt => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** Travel time: 450 ms + distance / 4, at most 700 ms. */
export const pulseDuration = (dist: number): number => Math.min(MAX_MS, BASE_MS + dist / 4);

export function makePulse(id: string, from: DOMRect, to: DOMRect): PulseSpec {
  const a = center(from);
  const b = center(to);
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  return {
    id,
    from: a,
    to: b,
    c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - dist * 0.3 },
    dist,
    ms: pulseDuration(dist),
  };
}

/** Point of the quadratic curve at t (0 to 1). */
export function pointAt(p: PulseSpec, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * p.from.x + 2 * u * t * p.c.x + t * t * p.to.x,
    y: u * u * p.from.y + 2 * u * t * p.c.y + t * t * p.to.y,
  };
}

export const pathD = (p: PulseSpec) =>
  `M ${p.from.x} ${p.from.y} Q ${p.c.x} ${p.c.y} ${p.to.x} ${p.to.y}`;
