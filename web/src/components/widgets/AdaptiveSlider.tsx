// AIROID-owned value slider (written from scratch for Nexus; no Watermelon code, see README).
// The control is a native <input type="range">, so keyboard, pointer, screen readers, min/max/step
// and form behaviour are the browser's own; track, fill, ticks, thumb and value are painted
// around it (design 21.3). The input's own thumb is invisible but has the painted thumb's size, so
// the two always sit in the same place.
import type { CSSProperties, InputHTMLAttributes } from 'react';
import { SlideIcon } from '../ui/SlideIcon';
import { fillFraction, sliderLook } from './sliderMath';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  min: number;
  max: number;
  value: number | string;
  /** Capability name: picks colour and icon. */
  capability: string;
  /** The value as people read it, e.g. "60 %"; shown in the track and announced. */
  valueText: string;
};

export function AdaptiveSlider({ className, capability, valueText, ...input }: Props) {
  const { accent, icon } = sliderLook(capability);
  const style = { '--p': fillFraction(input.value, input.min, input.max) } as CSSProperties;
  return (
    <span className={`slider slider--${accent}${className ? ` ${className}` : ''}`} style={style}>
      <span className="slider__area">
        <span className="slider__fill" aria-hidden="true" />
        <span className="slider__ticks" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <input type="range" aria-valuetext={valueText} {...input} />
        <span className="slider__thumb" aria-hidden="true">
          {icon ? <SlideIcon name={icon} /> : <span className="slider__dot" />}
        </span>
      </span>
      <span className="slider__value" aria-hidden="true">
        {valueText}
      </span>
    </span>
  );
}
