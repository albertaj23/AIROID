import { useMotionAllowed } from '../objects/useTween';

/**
 * Content-shaped placeholder. The shimmer is slow (1.6 s) and static under reduced motion
 * (`data-motion="static"`). It is a polite status so assistive tech hears what is loading.
 */
export function LoadingSkeleton({
  label,
  rows = 3,
  variant = 'rows',
  className,
}: {
  /** Spoken and read as text, e.g. "Loading events…". */
  label: string;
  rows?: number;
  variant?: 'rows' | 'cards' | 'chart';
  className?: string;
}) {
  const allowed = useMotionAllowed();
  return (
    <div
      role="status"
      className={`skeleton skeleton--${variant}${className ? ` ${className}` : ''}`}
      data-motion={allowed ? 'running' : 'static'}
    >
      <span className="visually-hidden">{label}</span>
      <div className="skeleton__shapes" aria-hidden="true">
        {variant === 'chart' ? (
          <span className="skeleton__block skeleton__block--chart" />
        ) : (
          Array.from({ length: rows }, (_, i) => (
            <span key={i} className="skeleton__line">
              {variant === 'cards' ? (
                <span className="skeleton__block skeleton__block--card" />
              ) : (
                <>
                  <span className="skeleton__block skeleton__block--dot" />
                  <span className="skeleton__block skeleton__block--text" />
                  <span className="skeleton__block skeleton__block--time" />
                </>
              )}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
