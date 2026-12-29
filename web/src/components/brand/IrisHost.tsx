// Who hosts the Iris right now (docs/design/AIROID_DESIGN.md 6.2, ledger UI2-06 "Iris host rule").
// Exactly one `layoutId="iris"` is mounted at a time. Overview draws the Iris itself (Stage `lg`,
// Dock `sm`), so while it does the Rail brand shows only the wordmark; on every other route the
// Rail brand draws `<Iris size="sm" />`. Navigating to or from Overview flies the one Iris
// between the Rail and the Stage.
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { useMatch } from 'react-router';

let claims = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => claims > 0;

/** Called by the page that draws the Iris itself (Overview) for as long as it is mounted. */
export function useClaimIrisHost(active = true): void {
  useLayoutEffect(() => {
    if (!active) return undefined;
    claims += 1;
    emit();
    return () => {
      claims -= 1;
      emit();
    };
  }, [active]);
}

/**
 * True while the current route hosts the Iris itself. The route test covers the first paint on
 * Overview (no flight from the Rail on a fresh load); the claim covers the moment after leaving
 * it, while the old page is still on screen, so the two Irises are never mounted together.
 */
export function useIrisHost(): boolean {
  const claimed = useSyncExternalStore(subscribe, snapshot, () => false);
  const onOverview = useMatch({ path: '/', end: true }) !== null;
  return claimed || onOverview;
}
