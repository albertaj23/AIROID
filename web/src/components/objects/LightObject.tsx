// Pendant lamp (8.3): cord, shade, bulb and a light cone whose opacity and glow follow the
// reported brightness. Off or offline: dark bulb, no cone.
import { useId, useRef } from 'react';
import { ObjectFrame } from './ObjectFrame';
import { colorTempMix, lightConeOpacity, lightGlowBlur } from './objectMath';
import {
  boolOf,
  isPending,
  isWritable,
  numberOf,
  pendingBool,
  pendingNumber,
  pendingOf,
  rangeOf,
} from './objectState';
import type { ObjectProps } from './types';
import { useObjectControl } from './useObjectControl';
import { useTween } from './useTween';

const CONE = '49,62 71,62 108,116 12,116';

export function LightObject({
  device,
  pendingDesired,
  size = 'card',
  interactive,
  onCommand,
}: ObjectProps) {
  const uid = useId().replace(/:/g, '');
  const ref = useRef<SVGSVGElement>(null);
  const online = device.status === 'online';
  const power = boolOf(device, 'power');
  const lit = online && power === true;
  const brightness = useTween(numberOf(device, 'brightness'));
  const mix = colorTempMix(numberOf(device, 'color_temp'));

  const pending = pendingOf(device, pendingDesired);
  const range = rangeOf(device, 'brightness', { min: 0, max: 100, step: 1 });
  const canDrag = !!interactive && online && isWritable(device, 'brightness');
  const control = useObjectControl({
    enabled: !!interactive && online && (canDrag || isWritable(device, 'power')),
    value: numberOf(device, 'brightness'),
    range,
    // Up = brighter: viewBox y 20 -> 100 %, y 110 -> 0 %.
    fromPointer: canDrag ? (pt) => ((110 - pt.y) / 90) * 100 : undefined,
    onSet: canDrag ? (v) => onCommand?.('brightness', v) : undefined,
    onActivate: () => power !== undefined && onCommand?.('power', !power),
  });

  const pb = pendingNumber(device, pending, 'brightness');
  const pp = pendingBool(device, pending, 'power');
  const ghost = control.draft !== undefined || pb !== undefined || pp !== undefined;
  const ghostOn = control.draft !== undefined ? true : (pp ?? power) === true;
  const ghostB = control.draft ?? pb ?? brightness;

  const cone = lit ? lightConeOpacity(brightness ?? (power ? 100 : 0)) : 0;
  const style = {
    '--obj-light': `color-mix(in srgb, var(--ember) ${Math.round((1 - mix) * 100)}%, #FFE9C7)`,
  } as React.CSSProperties;

  return (
    <ObjectFrame
      device={device}
      pendingDesired={pendingDesired}
      size={size}
      pending={isPending(device, pendingDesired) || control.draft !== undefined}
      interactive={!!interactive}
      ref={ref}
      controls={control.props}
    >
      <defs>
        <linearGradient id={`cone-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop className="o-light-stop" offset="0" stopOpacity="1" />
          <stop className="o-light-stop" offset="1" stopOpacity="0" />
        </linearGradient>
        <filter id={`glow-${uid}`} x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation={lightGlowBlur(brightness)} />
        </filter>
      </defs>
      <g style={style} data-zone="lamp">
        {lit && (
          <>
            <polygon
              points={CONE}
              fill={`url(#cone-${uid})`}
              opacity={cone}
              data-testid="light-cone"
              aria-hidden="true"
            />
            <circle
              className="o-light-fill"
              cx="60"
              cy="62"
              r="12"
              opacity="0.85"
              filter={`url(#glow-${uid})`}
              aria-hidden="true"
            />
          </>
        )}
        {ghost && (
          <g className="obj__ghost" aria-hidden="true">
            {ghostOn && (
              <polygon
                className="o-gstroke o-light-fill"
                points={CONE}
                opacity={lightConeOpacity(ghostB ?? 100)}
              />
            )}
            <circle className="o-gstroke" cx="60" cy="62" r="10" fill="none" />
          </g>
        )}
        <line className="o-line" x1="60" y1="0" x2="60" y2="24" />
        <path className="o-surface" d="M32 52 Q32 24 60 24 Q88 24 88 52 Z" />
        <circle className={lit ? 'o-bulb o-bulb--lit' : 'o-bulb'} cx="60" cy="62" r="8.5" />
      </g>
    </ObjectFrame>
  );
}
