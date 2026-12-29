// Pure state -> drawing mappings for the device Objects (docs/design/AIROID_DESIGN.md 8.3).
// No React, no DOM: every function is total and tested at its boundaries. Missing or non-finite
// inputs degrade to the quiet value (0, null, or a zero-length arc), never to an invented one.

/** A reading that may be absent (capability missing, or the device reported nothing yet). */
export type Maybe<T> = T | undefined | null;

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

const finite = (n: Maybe<number>): n is number => typeof n === 'number' && Number.isFinite(n);

/** Light cone opacity: brightness/100 x 0.9, brightness clamped to 0..100. */
export function lightConeOpacity(brightness: Maybe<number>): number {
  return (clamp(finite(brightness) ? brightness : 0, 0, 100) / 100) * 0.9;
}

/** Light glow blur (SVG stdDeviation in viewBox units): 4 + brightness/10. */
export function lightGlowBlur(brightness: Maybe<number>): number {
  return 4 + clamp(finite(brightness) ? brightness : 0, 0, 100) / 10;
}

/** `color_temp` range of the simulator profile, in kelvin. */
export const COLOR_TEMP_MIN = 2700;
export const COLOR_TEMP_MAX = 6500;

/** 0 (warm, ember) .. 1 (cool, #FFE9C7) for a colour temperature; 0 when unknown. */
export function colorTempMix(kelvin: Maybe<number>): number {
  if (!finite(kelvin)) return 0;
  return clamp((kelvin - COLOR_TEMP_MIN) / (COLOR_TEMP_MAX - COLOR_TEMP_MIN), 0, 1);
}

/** Watts at (and above) which the plug current runs at its fastest. */
export const PLUG_MAX_FLOW_W = 2000;
/** Period of one current cycle at full load. */
export const PLUG_FASTEST_MS = 400;
const PLUG_SLOWEST_MS = 2400;

/**
 * Milliseconds per cycle of the plug's current line. `null` = still (0 W, unknown or negative).
 * 400 ms at >= 2,000 W, linear in between (2,400 ms just above 0 W).
 */
export function plugFlowPeriodMs(watts: Maybe<number>): number | null {
  if (!finite(watts) || watts <= 0) return null;
  const f = Math.min(watts, PLUG_MAX_FLOW_W) / PLUG_MAX_FLOW_W;
  return PLUG_SLOWEST_MS - f * (PLUG_SLOWEST_MS - PLUG_FASTEST_MS);
}

// ---- thermostat dial: 270 degree sweep, 0 degrees = 12 o'clock ----

export const DIAL_MIN_C = 5;
export const DIAL_MAX_C = 30;
export const DIAL_START_DEG = -135;
export const DIAL_END_DEG = 135;

/** Angle on the dial for a temperature (clamped to the dial's 5..30 C scale). */
export function dialAngle(tempC: number): number {
  const f = (clamp(tempC, DIAL_MIN_C, DIAL_MAX_C) - DIAL_MIN_C) / (DIAL_MAX_C - DIAL_MIN_C);
  return DIAL_START_DEG + f * (DIAL_END_DEG - DIAL_START_DEG);
}

/** Inverse of `dialAngle`; angles outside the sweep clamp to its ends. */
export function dialTemp(angleDeg: number): number {
  const f = (clamp(angleDeg, DIAL_START_DEG, DIAL_END_DEG) - DIAL_START_DEG) / 270;
  return DIAL_MIN_C + f * (DIAL_MAX_C - DIAL_MIN_C);
}

export type ArcTone = 'heat' | 'eco' | 'off';

/**
 * The target arc: from the current temperature's angle to the target's angle. The tone follows
 * the mode (ember = heating, phosphor = eco, fog = off or unknown). Without a current reading the
 * arc starts at the target (zero length); without either it rests at the dial's start.
 */
export function thermostatArc(
  current: Maybe<number>,
  target: Maybe<number>,
  mode: Maybe<string>,
): { startAngle: number; endAngle: number; tone: ArcTone } {
  const tone: ArcTone = mode === 'heat' ? 'heat' : mode === 'eco' ? 'eco' : 'off';
  const hasC = finite(current);
  const hasT = finite(target);
  if (!hasC && !hasT) return { startAngle: DIAL_START_DEG, endAngle: DIAL_START_DEG, tone };
  const endAngle = dialAngle(hasT ? target : (current as number));
  const startAngle = hasC ? dialAngle(current) : endAngle;
  return { startAngle, endAngle, tone };
}

/** Sensor temperature scale for the inner ring. */
export const SENSOR_TEMP_MIN_C = -10;
export const SENSOR_TEMP_MAX_C = 40;

/** Ring fills 0..1: outer = humidity %, inner = temperature mapped -10..40 C. Missing = 0. */
export function sensorRingFractions(
  tempC: Maybe<number>,
  humidity: Maybe<number>,
): { outer: number; inner: number } {
  return {
    outer: finite(humidity) ? clamp(humidity / 100, 0, 1) : 0,
    inner: finite(tempC)
      ? clamp((tempC - SENSOR_TEMP_MIN_C) / (SENSOR_TEMP_MAX_C - SENSOR_TEMP_MIN_C), 0, 1)
      : 0,
  };
}

/**
 * Number of sound-wave arcs, 0..3. None when off or muted, or when the volume is 0 (silence is
 * not drawn as sound). 1..33 -> 1, 34..66 -> 2, 67..100 -> 3. An unreported volume on a
 * powered speaker shows one wave.
 */
export function speakerWaves(
  volume: Maybe<number>,
  muted: Maybe<boolean>,
  power: Maybe<boolean>,
): number {
  if (power !== true || muted === true) return 0;
  if (!finite(volume)) return 1;
  if (volume <= 0) return 0;
  if (volume <= 33) return 1;
  if (volume <= 66) return 2;
  return 3;
}

/** Rounds `value` to the nearest `step` from `min` and clamps to `min..max`. */
export function snapToStep(value: number, min: number, max: number, step?: number): number {
  const s = step && step > 0 ? step : 1;
  const snapped = min + Math.round((value - min) / s) * s;
  // Remove float noise such as 20.500000000000004.
  return clamp(Number(snapped.toFixed(6)), min, max);
}

// ---- geometry ----

/** Point at `angleDeg` (0 = up, clockwise) on a circle. */
export function polar(
  cx: number,
  cy: number,
  r: number,
  angleDeg: number,
): { x: number; y: number } {
  const a = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a) };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** SVG path of a circular arc from `a0` to `a1` (degrees, either order; clockwise from a0). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const lo = Math.min(a0, a1);
  const hi = Math.max(a0, a1);
  const s = polar(cx, cy, r, lo);
  const e = polar(cx, cy, r, hi);
  const large = hi - lo > 180 ? 1 : 0;
  return `M${r2(s.x)} ${r2(s.y)} A${r} ${r} 0 ${large} 1 ${r2(e.x)} ${r2(e.y)}`;
}
