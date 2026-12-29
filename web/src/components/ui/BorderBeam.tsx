// A light travelling along the container's border (§20.5), for "targeted" or "in progress".
// Put it inside a container with `className="beam-host"` (or any positioned element).
import { useMotionPreference } from '../../lib/themeCore';
import '../../styles/effects.css';

/** offset-path: rect() is the newest piece; without it the outline is static. */
function supportsBeam(): boolean {
  return (
    typeof CSS !== 'undefined' && CSS.supports?.('offset-path', 'rect(0 auto auto 0)') === true
  );
}

export function BorderBeam({
  duration = 6,
  size = 120,
  className,
}: {
  /** Seconds per lap. */
  duration?: number;
  /** Length of the light, px. */
  size?: number;
  className?: string;
}) {
  const { reduced, calmField } = useMotionPreference();
  const still = reduced || calmField || !supportsBeam();
  const vars = {
    '--beam-duration': `${duration}s`,
    '--beam-size': `${size}px`,
  } as React.CSSProperties;
  return (
    <span
      className={`beam${className ? ` ${className}` : ''}`}
      data-static={still || undefined}
      data-testid="border-beam"
      aria-hidden="true"
      style={vars}
    />
  );
}
