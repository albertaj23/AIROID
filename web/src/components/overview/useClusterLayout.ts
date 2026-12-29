// The Stage layout for the current clusters and viewport. Recomputed when the groups change and on
// every resize (window resize event plus a ResizeObserver on the Stage, for container-only changes).
import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { clusterLayout, type Cluster, type ClusterLayout } from './clusterLayout';

function readWidths(el: HTMLElement | null): { viewport: number; container: number } {
  const viewport = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const w = el?.clientWidth ?? 0;
  return { viewport, container: w > 0 ? w : viewport };
}

export function useClusterLayout(
  clusters: readonly Cluster[],
  wrapRef: RefObject<HTMLElement | null>,
): ClusterLayout {
  const [widths, setWidths] = useState(() => readWidths(null));
  useLayoutEffect(() => {
    const el = wrapRef.current;
    const update = () => {
      const next = readWidths(el);
      setWidths((prev) =>
        prev.viewport === next.viewport && prev.container === next.container ? prev : next,
      );
    };
    update();
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    if (el) ro?.observe(el);
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [wrapRef]);
  // Only the ids and counts matter, so a live state update does not recompute the layout.
  const sig = clusters.map((c) => `${c.id}:${c.devices.length}`).join('|');
  return useMemo(
    () =>
      clusterLayout(
        clusters.map((c) => ({ id: c.id, count: c.devices.length })),
        widths.viewport,
        widths.container,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sig, widths.viewport, widths.container],
  );
}
