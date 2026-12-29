// Wall socket (8.3): face with two slots, an LED and a cable leaving it. While power is on and
// the plug reports power draw, a dashed current line runs along the cable, faster with more watts.
import { useRef } from 'react';
import { ObjectFrame } from './ObjectFrame';
import { plugFlowPeriodMs } from './objectMath';
import { boolOf, isPending, isWritable, numberOf, pendingBool, pendingOf } from './objectState';
import type { ObjectProps } from './types';
import { useObjectControl } from './useObjectControl';
import { useTween } from './useTween';
import { useVisibleLoop } from './useVisibleLoop';

const CABLE = 'M60 80 C60 100 84 96 106 112';
const DASH_CYCLE = 10; // 4 + 6, see objects.css .o-flow

const fmtW = (w: number) => `${Math.round(w).toLocaleString('en-US')} W`;

export function PlugObject({
  device,
  pendingDesired,
  size = 'card',
  interactive,
  onCommand,
}: ObjectProps) {
  const ref = useRef<SVGSVGElement>(null);
  const flowRef = useRef<SVGPathElement>(null);
  const offset = useRef(0);
  const online = device.status === 'online';
  const power = boolOf(device, 'power');
  const on = online && power === true;
  const watts = useTween(numberOf(device, 'power_w'));
  const period = on ? plugFlowPeriodMs(watts) : null;

  const running = useVisibleLoop(ref, period !== null, (dt) => {
    if (period === null) return;
    offset.current = (offset.current - (dt * DASH_CYCLE) / period) % DASH_CYCLE;
    flowRef.current?.setAttribute('stroke-dashoffset', offset.current.toFixed(2));
  });

  const control = useObjectControl({
    enabled: !!interactive && online && isWritable(device, 'power'),
    value: undefined,
    range: { min: 0, max: 1, step: 1 },
    onTap: (zone) => zone === 'socket' && power !== undefined && onCommand?.('power', !power),
    onActivate: () => power !== undefined && onCommand?.('power', !power),
  });

  const pp = pendingBool(device, pendingOf(device, pendingDesired), 'power');
  const showWatts = watts !== undefined && online && !(size === 'dock');

  return (
    <ObjectFrame
      device={device}
      pendingDesired={pendingDesired}
      size={size}
      pending={isPending(device, pendingDesired)}
      loop={period !== null ? running : undefined}
      interactive={!!interactive}
      ref={ref}
      controls={control.props}
    >
      <path className="o-line o-cable" d={CABLE} />
      {period !== null && (
        <path ref={flowRef} className="o-flow" d={CABLE} data-testid="plug-flow" />
      )}
      <g data-zone="socket">
        <rect className="o-surface" x="26" y="16" width="68" height="64" rx="14" />
        <rect className="o-slot" x="44" y="34" width="5" height="14" rx="2" />
        <rect className="o-slot" x="71" y="34" width="5" height="14" rx="2" />
        <circle className="o-slot" cx="60" cy="62" r="3.5" />
        <circle className={on ? 'o-led o-led--on' : 'o-led'} cx="82" cy="26" r="3.5" />
        {pp !== undefined && (
          <circle
            className={pp ? 'o-gstroke o-led--on obj__ghost' : 'o-gstroke obj__ghost'}
            cx="82"
            cy="26"
            r="6.5"
            fill="none"
            aria-hidden="true"
          />
        )}
      </g>
      {showWatts && (
        <text className="o-mono" x="10" y="104" data-testid="plug-watts">
          {fmtW(watts)}
        </text>
      )}
    </ObjectFrame>
  );
}
