// The arithmetic of SlideToConfirm (design 21.1), separate so it can be tested without a DOM.

/** From here the target circle turns solid and pulls the thumb. */
export const SNAP_AT = 0.7;
/** Released at or past this share of the travel: confirmed. */
export const CONFIRM_AT = 0.92;
/** A flick faster than this (px/ms) confirms once past FLICK_MIN. */
export const FLICK_VELOCITY = 1.2;
export const FLICK_MIN = 0.6;
/** Only the last moments of a drag count towards its speed. */
export const VELOCITY_WINDOW_MS = 100;

export interface Sample {
  x: number;
  t: number;
}

export const clamp01 = (n: number): number => (n > 0 ? Math.min(1, n) : 0);

/** Share of the travel reached by a drag that started at `startP` and moved `dx` pixels. */
export function dragProgress(startP: number, dx: number, travel: number): number {
  return travel > 0 ? clamp01(startP + dx / travel) : 0;
}

/**
 * Where the thumb is drawn for a pointer at `p`. Past SNAP_AT it is pulled halfway to the target;
 * it only docks once releasing would confirm, so what you see is what letting go will do.
 */
export function magnet(p: number): number {
  if (p >= CONFIRM_AT) return 1;
  return p >= SNAP_AT ? p + (1 - p) / 2 : p;
}

/** Horizontal speed in px/ms over the last VELOCITY_WINDOW_MS of the samples (0 if unknown). */
export function velocity(samples: readonly Sample[]): number {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const first = samples.find((s) => last.t - s.t <= VELOCITY_WINDOW_MS);
  if (!first || first === last) return 0;
  return (last.x - first.x) / Math.max(1, last.t - first.t);
}

export function shouldConfirm(p: number, speed: number): boolean {
  return p >= CONFIRM_AT || (speed > FLICK_VELOCITY && p > FLICK_MIN);
}
