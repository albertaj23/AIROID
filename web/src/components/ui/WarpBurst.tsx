// The layer of one burst: mounted only while it plays. The tunnel is imported statically (about
// 0.5 KB): a lazy chunk fetched while the hub is down fails and takes the whole app with it.
import type { Burst } from './useWarpBurst';
import WarpBackground from './WarpBackground';
import '../../styles/effects.css';

/**
 * `page` covers the viewport (behind the content, above the Field); `contained` fills its parent,
 * which must be positioned and isolated (`className="warp-host"`).
 */
export function WarpBurst({
  burst,
  variant = 'contained',
}: {
  burst: Burst | null;
  variant?: 'page' | 'contained';
}) {
  if (!burst) return null;
  return (
    <div
      key={burst.id}
      className={`warp warp--${variant}`}
      data-leaving={burst.leaving || undefined}
      data-testid={`warp-${variant}`}
      aria-hidden="true"
    >
      <WarpBackground />
    </div>
  );
}
