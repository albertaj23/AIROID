// Pinned state of the Orbit Rail: guarded storage, same pattern as the theme (themeCore.ts).
export const RAIL_PINNED_KEY = 'nexus-rail-pinned';

export function readRailPinned(): boolean {
  try {
    return window.localStorage.getItem(RAIL_PINNED_KEY) === 'true';
  } catch {
    return false; /* storage blocked: unpinned */
  }
}

export function writeRailPinned(pinned: boolean): void {
  try {
    window.localStorage.setItem(RAIL_PINNED_KEY, String(pinned));
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}
