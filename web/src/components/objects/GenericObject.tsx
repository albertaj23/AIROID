// Fallback module (8.3): a rounded unit with a status LED and up to two mono readouts of its first
// readable capabilities. Used for `generic` and for any device type this client does not know.
import { capabilityLabel, formatValue } from '../../lib/format';
import { ObjectFrame } from './ObjectFrame';
import { isPending } from './objectState';
import type { ObjectProps } from './types';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function GenericObject({ device, pendingDesired, size = 'card' }: ObjectProps) {
  const reported = device.state?.reported ?? {};
  const rows = device.capabilities
    .flatMap((c) => (c.type !== 'unsupported' && reported[c.name] !== undefined ? [c] : []))
    .slice(0, 2);
  const pending = isPending(device, pendingDesired);
  const compact = size === 'dock';

  return (
    <ObjectFrame
      device={device}
      pendingDesired={pendingDesired}
      size={size}
      pending={pending}
      interactive={false}
    >
      {pending && (
        <rect
          className="o-gstroke obj__ghost"
          x="14"
          y="18"
          width="92"
          height="90"
          rx="18"
          fill="none"
          aria-hidden="true"
        />
      )}
      <rect className="o-surface" x="20" y="24" width="80" height="78" rx="14" />
      <circle
        className={`o-led o-led--${device.status}`}
        cx="34"
        cy="37"
        r="4"
        data-testid="generic-led"
      />
      {!compact &&
        rows.map((c, i) => (
          <g key={c.name}>
            <text className="o-mono o-mono--small" x="30" y={55 + i * 28}>
              {clip(capabilityLabel(c).toLowerCase(), 14)}
            </text>
            <text className="o-mono o-mono--value" x="30" y={66 + i * 28}>
              {clip(formatValue(reported[c.name], c), 12)}
            </text>
          </g>
        ))}
    </ObjectFrame>
  );
}
