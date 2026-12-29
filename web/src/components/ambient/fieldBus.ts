// Tiny pub/sub between the things that know about real events and the Field that draws them
// (docs/design/AIROID_DESIGN.md 5.2). Rate limits live in a pure function so they can be tested.

export type FieldTone = 'ok' | 'warn' | 'info' | 'unknown';

export interface RippleEvent {
  kind: 'ripple';
  x: number;
  y: number;
  tone: FieldTone;
}
export interface WaveEvent {
  kind: 'wave';
  tone: FieldTone;
}
export type FieldEvent = RippleEvent | WaveEvent;

export const RIPPLE_MS = 900;
export const WAVE_MS = 1400;
export const MAX_RIPPLES = 4;
export const MAX_FLASHES_PER_SECOND = 3;
export const RIPPLE_KEY_INTERVAL_MS = 1000;

export interface LimiterState {
  /** Last accepted ripple per key. */
  lastByKey: Readonly<Record<string, number>>;
  /** Start times of ripples that may still be alive. */
  rippleStarts: readonly number[];
  /** Start times of every flash (ripple or wave) in the last second. */
  flashes: readonly number[];
}

export const EMPTY_LIMITER: LimiterState = { lastByKey: {}, rippleStarts: [], flashes: [] };

/**
 * Decides whether a ripple (`key` = device id) or a wave (`key` = null) may be shown at `now` (ms).
 * At most 1 ripple per key per second, at most 4 ripples alive, at most 3 flashes per second in
 * total (WCAG 2.3.1). Returns the next state; a refused event leaves the state unchanged.
 */
export function decideEmit(
  state: LimiterState,
  key: string | null,
  now: number,
  isWave = false,
): { ok: boolean; state: LimiterState } {
  const flashes = state.flashes.filter((t) => now - t < 1000);
  const rippleStarts = state.rippleStarts.filter((t) => now - t < RIPPLE_MS);
  const pruned: LimiterState = { ...state, flashes, rippleStarts };
  if (flashes.length >= MAX_FLASHES_PER_SECOND) return { ok: false, state: pruned };
  if (isWave) return { ok: true, state: { ...pruned, flashes: [...flashes, now] } };
  const k = key ?? 'anonymous';
  const last = state.lastByKey[k];
  if (last !== undefined && now - last < RIPPLE_KEY_INTERVAL_MS)
    return { ok: false, state: pruned };
  if (rippleStarts.length >= MAX_RIPPLES) return { ok: false, state: pruned };
  return {
    ok: true,
    state: {
      lastByKey: { ...state.lastByKey, [k]: now },
      rippleStarts: [...rippleStarts, now],
      flashes: [...flashes, now],
    },
  };
}

type Listener = (e: FieldEvent) => void;
const listeners = new Set<Listener>();
let limiter: LimiterState = EMPTY_LIMITER;

export function subscribeField(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Test helper: forget the rate-limit history. */
export function resetFieldBus(): void {
  limiter = EMPTY_LIMITER;
}

function publish(e: FieldEvent): void {
  for (const l of listeners) l(e);
}

/** `key` is the device id: one ripple per device per second. */
export function emitRipple(r: { x: number; y: number; tone: FieldTone; key?: string }): boolean {
  const d = decideEmit(limiter, r.key ?? null, Date.now());
  limiter = d.state;
  if (!d.ok) return false;
  publish({ kind: 'ripple', x: r.x, y: r.y, tone: r.tone });
  return true;
}

export function emitWave(tone: FieldTone): boolean {
  const d = decideEmit(limiter, null, Date.now(), true);
  limiter = d.state;
  if (!d.ok) return false;
  publish({ kind: 'wave', tone });
  return true;
}
