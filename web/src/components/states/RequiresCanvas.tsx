import type { ReactNode } from 'react';

/** True when a 2D canvas can be created (false in jsdom and in very old browsers). */
function canvasSupported(): boolean {
  try {
    return !!document.createElement('canvas').getContext('2d');
  } catch {
    return false;
  }
}

/** Renders `children` (charts) only where a canvas exists; the page works without them. */
export function RequiresCanvas({ children }: { children: ReactNode }) {
  return canvasSupported() ? <>{children}</> : null;
}
