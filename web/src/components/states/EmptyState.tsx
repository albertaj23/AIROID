import type { ReactNode } from 'react';

/**
 * Empty state: a dim illustration (an Object silhouette or the Iris), one sentence and at most one
 * primary action. Never "No data" alone (design doc 16).
 */
export function EmptyState({
  art,
  title,
  children,
  action,
  className,
}: {
  art?: ReactNode;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`empty-state${className ? ` ${className}` : ''}`}>
      <div className="empty-state__art" aria-hidden="true">
        {art ?? <SilhouetteArt />}
      </div>
      {title && <h2 className="empty-state__title">{title}</h2>}
      <p className="empty-state__text">{children}</p>
      {action && <div className="empty-state__action">{action}</div>}
    </div>
  );
}

/** A dim, generic device silhouette: a rounded body with a status dot and two rings. */
export function SilhouetteArt() {
  return (
    <svg viewBox="0 0 96 96" width="72" height="72" focusable="false">
      <circle cx="48" cy="48" r="42" className="empty-state__ring" />
      <circle cx="48" cy="48" r="30" className="empty-state__ring" />
      <rect x="30" y="30" width="36" height="36" rx="11" className="empty-state__body" />
      <circle cx="48" cy="48" r="5" className="empty-state__dot" />
    </svg>
  );
}
