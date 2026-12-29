// The full-viewport warp of the first authenticated render after a page load (design 20.2). Client
// route changes never replay it: it lives in the shell, and remembers that it has played.
import { useEffect } from 'react';
import { useDevicesLoaded } from '../app/hooks';
import { WarpBurst } from './ui/WarpBurst';
import { PAGE_LOAD_MS, useWarpBurst } from './ui/useWarpBurst';

let played = false;
/** Test hook: a fresh page load. */
// eslint-disable-next-line react-refresh/only-export-components -- test hook next to its flag
export function resetPageLoadWarp(): void {
  played = false;
}

export function PageLoadWarp() {
  const loaded = useDevicesLoaded();
  const { burst, play } = useWarpBurst({ durationMs: PAGE_LOAD_MS, throttled: false });
  useEffect(() => {
    if (!loaded || played) return;
    // Deferred, so StrictMode's double effects do not use up the one chance.
    const t = setTimeout(() => {
      played = true;
      play();
    }, 0);
    return () => clearTimeout(t);
  }, [loaded, play]);
  return <WarpBurst burst={burst} variant="page" />;
}
