// Cabinet with a cone and sound waves to the right (8.3). Wave count follows the volume; muted
// draws a slash and no waves; off is a dark cone. The waves breathe only while visible.
import { useRef } from 'react';
import { ObjectFrame } from './ObjectFrame';
import { arcPath, speakerWaves } from './objectMath';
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
import { useVisibleLoop } from './useVisibleLoop';

const WAVE_CX = 70;
const WAVE_CY = 62;
const waveD = (i: number) => {
  const r = 12 + 10 * i;
  const half = 38;
  return arcPath(WAVE_CX, WAVE_CY, r, 90 - half, 90 + half);
};

export function SpeakerObject({
  device,
  pendingDesired,
  size = 'card',
  interactive,
  onCommand,
}: ObjectProps) {
  const ref = useRef<SVGSVGElement>(null);
  const waveRefs = useRef<(SVGPathElement | null)[]>([]);
  const phase = useRef(0);
  const online = device.status === 'online';
  const power = boolOf(device, 'power');
  const muted = boolOf(device, 'muted');
  const volume = numberOf(device, 'volume');
  const waves = online
    ? speakerWaves(volume, muted, power ?? (volume !== undefined ? true : undefined))
    : 0;
  const amp = volume === undefined ? 0.5 : volume / 100;

  const running = useVisibleLoop(ref, waves > 0, (dt) => {
    phase.current += dt / 450;
    waveRefs.current.forEach((el, i) => {
      if (!el) return;
      const base = 0.55 + 0.45 * amp;
      el.setAttribute('opacity', String(base * (0.55 + 0.45 * Math.sin(phase.current - i * 0.9))));
    });
  });

  const range = rangeOf(device, 'volume', { min: 0, max: 100, step: 1 });
  const canVol = !!interactive && online && isWritable(device, 'volume');
  const canMute = isWritable(device, 'muted');
  const control = useObjectControl({
    enabled: !!interactive && online && (canVol || canMute || isWritable(device, 'power')),
    value: volume,
    range,
    // Waves drag: x 70 -> 0 %, x 112 -> 100 %.
    fromPointer: canVol
      ? (pt, zone) => (zone === 'waves' ? ((pt.x - 70) / 42) * 100 : undefined)
      : undefined,
    onSet: canVol ? (v) => onCommand?.('volume', v) : undefined,
    onTap: (zone) =>
      zone === 'cone' && canMute && muted !== undefined && onCommand?.('muted', !muted),
    onActivate: () => power !== undefined && onCommand?.('power', !power),
  });

  const pending = pendingOf(device, pendingDesired);
  const pv = control.draft ?? pendingNumber(device, pending, 'volume');
  const pm = pendingBool(device, pending, 'muted');
  const pp = pendingBool(device, pending, 'power');
  const ghost = pv !== undefined || pm !== undefined || pp !== undefined;
  const ghostWaves = ghost ? speakerWaves(pv ?? volume, pm ?? muted, pp ?? power) : 0;
  const ghostMuted = (pm ?? muted) === true && pm !== undefined;
  const on = online && power === true;
  const showMuteSlash = online && muted === true && power !== false;

  return (
    <ObjectFrame
      device={device}
      pendingDesired={pendingDesired}
      size={size}
      pending={isPending(device, pendingDesired) || control.draft !== undefined}
      loop={waves > 0 ? running : undefined}
      interactive={!!interactive}
      ref={ref}
      controls={control.props}
    >
      <g data-zone="waves">
        <rect x={WAVE_CX} y="24" width="48" height="76" fill="transparent" />
        {Array.from({ length: waves }, (_, i) => (
          <path
            key={i}
            ref={(el) => {
              waveRefs.current[i] = el;
            }}
            className="o-wave"
            d={waveD(i + 1)}
            strokeWidth={1.4 + amp * 1.6}
            opacity={0.55 + 0.45 * amp}
            data-testid="speaker-wave"
          />
        ))}
        {ghostWaves > 0 && (
          <g className="obj__ghost" aria-hidden="true">
            {Array.from({ length: ghostWaves }, (_, i) => (
              <path key={i} className="o-wave o-gstroke" d={waveD(i + 1)} />
            ))}
          </g>
        )}
      </g>
      <g data-zone="cone">
        <rect className="o-surface" x="12" y="22" width="58" height="80" rx="10" />
        <circle className="o-line" cx="41" cy="38" r="5.5" />
        <circle className={on ? 'o-cone o-cone--on' : 'o-cone'} cx="41" cy="72" r="21" />
        <circle className="o-line" cx="41" cy="72" r="12" />
        <circle className={on ? 'o-cap o-cap--on' : 'o-cap'} cx="41" cy="72" r="4.5" />
      </g>
      {(showMuteSlash || ghostMuted) && (
        <line
          className={showMuteSlash ? 'o-slash' : 'o-slash obj__ghost o-gstroke'}
          x1="16"
          y1="98"
          x2="66"
          y2="26"
          data-testid="speaker-mute-slash"
        />
      )}
      {size !== 'dock' && volume !== undefined && online && (
        <text className="o-mono" x="96" y="107" textAnchor="middle">
          vol {Math.round(volume)}
        </text>
      )}
    </ObjectFrame>
  );
}
