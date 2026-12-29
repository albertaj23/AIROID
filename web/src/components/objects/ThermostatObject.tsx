// Round dial (8.3): track ring, target arc from the current temperature to the target, a needle
// at the current temperature, and the target in the centre with the mode as a small chip.
import { useRef } from 'react';
import { ObjectFrame } from './ObjectFrame';
import { DIAL_MAX_C, DIAL_MIN_C, arcPath, dialAngle, dialTemp, thermostatArc } from './objectMath';
import {
  isPending,
  isWritable,
  numberOf,
  pendingNumber,
  pendingOf,
  pendingString,
  rangeOf,
  stringOf,
} from './objectState';
import type { ObjectProps } from './types';
import { useObjectControl } from './useObjectControl';
import { useTween } from './useTween';

const fmt = (n: number) => String(Number(n.toFixed(1)));

export function ThermostatObject({
  device,
  pendingDesired,
  size = 'card',
  interactive,
  onCommand,
}: ObjectProps) {
  const ref = useRef<SVGSVGElement>(null);
  const online = device.status === 'online';
  const current = useTween(numberOf(device, 'current_c'));
  const target = useTween(numberOf(device, 'target_c'));
  const mode = stringOf(device, 'mode');
  const arc = thermostatArc(current, target, online ? mode : 'off');

  const pending = pendingOf(device, pendingDesired);
  const range = rangeOf(device, 'target_c', { min: DIAL_MIN_C, max: DIAL_MAX_C, step: 0.5 });
  const canSet = !!interactive && online && isWritable(device, 'target_c');
  const control = useObjectControl({
    enabled: canSet,
    value: numberOf(device, 'target_c'),
    range,
    fromPointer: (pt) => dialTemp((Math.atan2(pt.x - 60, 60 - pt.y) * 180) / Math.PI),
    onSet: (v) => onCommand?.('target_c', v),
  });

  const pt = control.draft ?? pendingNumber(device, pending, 'target_c');
  const pm = pendingString(device, pending, 'mode');
  const ghostArc = pt !== undefined ? thermostatArc(current, pt, pm ?? mode) : null;
  const compact = size === 'dock';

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
      <circle className="o-surface" cx="60" cy="60" r="54" data-zone="dial" />
      <path className="o-track" d={arcPath(60, 60, 44, -135, 135)} />
      {ghostArc && (
        <path
          className={`o-arc o-arc--${ghostArc.tone} obj__ghost o-gstroke`}
          d={arcPath(60, 60, 44, ghostArc.startAngle, ghostArc.endAngle)}
          aria-hidden="true"
        />
      )}
      <path
        className={`o-arc o-arc--${arc.tone}`}
        d={arcPath(60, 60, 44, arc.startAngle, arc.endAngle)}
        data-testid="thermostat-arc"
      />
      {current !== undefined && (
        <g
          transform={`rotate(${dialAngle(current).toFixed(2)} 60 60)`}
          data-testid="thermostat-needle"
        >
          <line className="o-needle" x1="60" y1="16" x2="60" y2="27" />
        </g>
      )}
      <text className="o-metric" x="60" y="64" textAnchor="middle">
        {target !== undefined ? fmt(target) : '—'}
        {target !== undefined && <tspan className="o-unit">°C</tspan>}
      </text>
      {!compact && current !== undefined && (
        <text className="o-mono" x="60" y="77" textAnchor="middle">
          now {fmt(current)}°
        </text>
      )}
      {!compact && mode !== undefined && (
        <g>
          <rect className="o-chip" x="42" y="89" width="36" height="13" rx="6.5" />
          <text className="o-mono o-mono--chip" x="60" y="98.5" textAnchor="middle">
            {mode}
          </text>
        </g>
      )}
    </ObjectFrame>
  );
}
