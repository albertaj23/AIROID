import type { SlideIconName } from '../ui/SlideIcon';

/** How far along the track `value` sits, 0–1, clamped; 0 for unusable input. */
export function fillFraction(value: number | string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || max <= min) return 0;
  return Math.min(1, Math.max(0, (n - min) / (max - min)));
}

export interface SliderLook {
  /** Which of the device colours paints fill and ring (CSS class, no colour in markup). */
  accent: 'ember' | 'saffron' | 'sky';
  /** Undefined: a plain dot. */
  icon?: SlideIconName;
}

/** The look of a capability's slider (design 21.3). */
export function sliderLook(capability: string): SliderLook {
  if (capability === 'brightness') return { accent: 'saffron', icon: 'sun' };
  if (capability === 'volume') return { accent: 'sky', icon: 'speaker' };
  if (capability === 'color_temp') return { accent: 'saffron' };
  return { accent: 'ember' };
}
