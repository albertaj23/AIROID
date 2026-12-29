// Scroll position per history entry: back/forward restores it, a new page starts at the top (or
// at its #anchor). React Router's own <ScrollRestoration> needs a data router (createBrowserRouter);
// the app uses <BrowserRouter>, so this does the same job from the location key.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { onScroll, scrollToElement, scrollToY, stopGlide } from '../../lib/scroll';

const positions = new Map<string, number>();

/** How long the incoming page has to grow tall enough for a restored position. */
const RESTORE_MS = 1000;
/** Any of these means the person has taken over the scrolling. */
const TAKEOVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/** Puts the page back at `y` as soon as it can reach it, until the person scrolls. */
function holdAt(y: number): () => void {
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    for (const type of TAKEOVER) window.removeEventListener(type, stop, true);
  };
  const check = () => {
    const reach = document.documentElement.scrollHeight - window.innerHeight;
    if (window.scrollY !== y && reach >= y) scrollToY(y, { smooth: false });
    frame = requestAnimationFrame(check);
  };
  const timer = window.setTimeout(stop, RESTORE_MS);
  for (const type of TAKEOVER)
    window.addEventListener(type, stop, { capture: true, passive: true });
  frame = requestAnimationFrame(check);
  return stop;
}

export function ScrollRestoration() {
  const location = useLocation();
  const type = useNavigationType();
  const keyRef = useRef(location.key);

  // Remember where the page was left, from the scroll event of the entry that is on screen.
  useEffect(() => onScroll(() => positions.set(keyRef.current, window.scrollY)), []);

  useLayoutEffect(() => {
    keyRef.current = location.key;
    // A glide that belongs to the page being left must not carry on over the next one.
    stopGlide();
    const saved = positions.get(location.key);
    if (type === 'POP' && saved !== undefined) {
      if (saved !== window.scrollY) scrollToY(saved, { smooth: false });
      // The page being left is still on screen while it fades, and may be too short.
      return holdAt(saved);
    } else if (location.hash) {
      const anchor = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (anchor) scrollToElement(anchor, { smooth: false });
    } else if (window.scrollY !== 0) {
      scrollToY(0, { smooth: false });
    }
    return undefined;
  }, [location.key, location.hash, type]);

  return null;
}
