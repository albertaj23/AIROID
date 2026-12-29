/**
 * Parts that are not on the first screen (docs/design 12): their own chunk, fetched in an idle
 * moment after first paint, so that asking for one is instant without it weighing on the start.
 */
import { useEffect, useState, type ComponentType } from 'react';
import { lazyWithRetry } from './lazyRetry';

export function deferred<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
) {
  return {
    Component: lazyWithRetry(load, pick),
    /** A failure is ignored here: rendering the part imports again and reports it. */
    preload: () => void load().catch(() => undefined),
  };
}

const IDLE_FALLBACK_MS = 1500;

/** Calls `preload` once the browser is idle. */
export function useIdlePreload(preload: () => void): void {
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preload);
      return () => window.cancelIdleCallback(id);
    }
    const t = window.setTimeout(preload, IDLE_FALLBACK_MS);
    return () => window.clearTimeout(t);
  }, [preload]);
}

/** True from the first time `wanted` is true: the part stays mounted, so it can animate out. */
export function useOnceWanted(wanted: boolean): boolean {
  const [once, setOnce] = useState(wanted);
  if (wanted && !once) setOnce(true);
  return once || wanted;
}
