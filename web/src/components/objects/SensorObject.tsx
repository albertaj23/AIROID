// Capsule with two concentric rings (8.3): outer = humidity, inner = temperature (-10..40 C).
// A new reading runs one shimmer around the rings (data motion, only while visible).
import { useEffect, useRef } from 'react';
import { ObjectFrame } from './ObjectFrame';
import { sensorRingFractions } from './objectMath';
import { isPending, numberOf } from './objectState';
import type { ObjectProps } from './types';
import { tweenNumber, useTween } from './useTween';
import { useVisibleLoop } from './useVisibleLoop';

const R_OUT = 32;
const R_IN = 23;
const C_OUT = 2 * Math.PI * R_OUT;
const C_IN = 2 * Math.PI * R_IN;
const SHIMMER_MS = 900;

const fmt = (n: number) => String(Number(n.toFixed(1)));

export function SensorObject({ device, pendingDesired, size = 'card' }: ObjectProps) {
  const ref = useRef<SVGSVGElement>(null);
  const shimmerOut = useRef<SVGCircleElement>(null);
  const shimmerIn = useRef<SVGCircleElement>(null);
  const online = device.status === 'online';
  const temp = useTween(numberOf(device, 'temperature_c'));
  const hum = useTween(numberOf(device, 'humidity_pct'));
  const { outer, inner } = sensorRingFractions(temp, hum);
  const hasTemp = numberOf(device, 'temperature_c') !== undefined;
  const hasHum = numberOf(device, 'humidity_pct') !== undefined;

  const running = useVisibleLoop(ref, online);

  // One shimmer per new reading: not on first render, not while off-screen or in reduced motion.
  const reading = `${numberOf(device, 'temperature_c')}|${numberOf(device, 'humidity_pct')}|${device.state?.version ?? ''}`;
  const lastReading = useRef(reading);
  useEffect(() => {
    if (lastReading.current === reading) return;
    lastReading.current = reading;
    if (!running) return;
    return tweenNumber(
      0,
      1,
      (t) => {
        const o = shimmerOut.current;
        const i = shimmerIn.current;
        const op = String(t >= 1 ? 0 : 0.85 * Math.sin(Math.PI * t));
        o?.setAttribute('stroke-dashoffset', String(-t * C_OUT));
        i?.setAttribute('stroke-dashoffset', String(-t * C_IN));
        o?.setAttribute('opacity', op);
        i?.setAttribute('opacity', op);
      },
      undefined,
      SHIMMER_MS,
    );
  }, [reading, running]);

  const compact = size === 'dock';
  return (
    <ObjectFrame
      device={device}
      pendingDesired={pendingDesired}
      size={size}
      pending={isPending(device, pendingDesired)}
      loop={online ? running : undefined}
      interactive={false}
      ref={ref}
    >
      <rect className="o-surface" x="22" y="10" width="76" height="100" rx="38" />
      <g transform="rotate(-90 60 56)">
        <circle className="o-track" cx="60" cy="56" r={R_OUT} />
        <circle className="o-track" cx="60" cy="56" r={R_IN} />
        <circle
          className="o-ring o-ring--hum"
          cx="60"
          cy="56"
          r={R_OUT}
          strokeDasharray={`${outer * C_OUT} ${C_OUT}`}
          data-testid="ring-outer"
        />
        <circle
          className="o-ring o-ring--temp"
          cx="60"
          cy="56"
          r={R_IN}
          strokeDasharray={`${inner * C_IN} ${C_IN}`}
          data-testid="ring-inner"
        />
        <circle
          ref={shimmerOut}
          className="o-shimmer"
          cx="60"
          cy="56"
          r={R_OUT}
          strokeDasharray={`14 ${C_OUT}`}
          opacity="0"
        />
        <circle
          ref={shimmerIn}
          className="o-shimmer"
          cx="60"
          cy="56"
          r={R_IN}
          strokeDasharray={`10 ${C_IN}`}
          opacity="0"
        />
      </g>
      {!compact && (
        <>
          <text className="o-mono o-mono--big" x="60" y="60" textAnchor="middle">
            {hasTemp && temp !== undefined ? `${fmt(temp)}°` : '—'}
          </text>
          <text className="o-mono" x="60" y="99" textAnchor="middle">
            {hasHum && hum !== undefined ? `${Math.round(hum)}%` : '—'}
          </text>
        </>
      )}
    </ObjectFrame>
  );
}
