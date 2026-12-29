import { useCallback, useSyncExternalStore } from 'react';

/** Live media-query match. Where matchMedia is unavailable (jsdom) it reports `false`. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener('change', cb);
      return () => mql.removeEventListener('change', cb);
    },
    [query],
  );
  const get = () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  return useSyncExternalStore(subscribe, get, () => false);
}

export const PHONE_QUERY = '(max-width: 47.99rem)';

/** Below 1024 px the shell uses the floating dock and the compact top bar (design 9.1). */
export const DOCK_QUERY = '(max-width: 63.9375rem)';
