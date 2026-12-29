// Concentric breathing rings (§20.6), only behind waiting or empty states. The host must be
// positioned and isolated (`className="rings-host"`).
import { useEffect, useState } from 'react';
import { useMotionPreference } from '../../lib/themeCore';
import '../../styles/effects.css';

export const MAX_RINGS = 6;

export function RippleRings({
  count = MAX_RINGS,
  size = 210,
  step = 70,
  className,
}: {
  count?: number;
  /** Diameter of the first ring, px. */
  size?: number;
  /** Added to the diameter per ring, px. */
  step?: number;
  className?: string;
}) {
  const { reduced, calmField } = useMotionPreference();
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const onChange = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  const rings = Math.max(1, Math.min(MAX_RINGS, count));
  const vars = {
    '--rings-size': `${size}px`,
    '--rings-step': `${step}px`,
    '--rings-outer': `${size + (rings - 1) * step}px`,
  } as React.CSSProperties;
  return (
    <span
      className={`rings${className ? ` ${className}` : ''}`}
      data-static={reduced || calmField || undefined}
      data-paused={hidden || undefined}
      data-testid="ripple-rings"
      aria-hidden="true"
      style={vars}
    >
      {Array.from({ length: rings }, (_, i) => (
        <span key={i} className="rings__ring" style={{ '--i': i } as React.CSSProperties} />
      ))}
    </span>
  );
}
