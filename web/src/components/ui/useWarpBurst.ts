// When a warp burst may play (§20.2): never with reduced motion or Calm field, in a hidden tab or
// during a drag; it waits for skeletons to go; activity bursts at most once per 15 s.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMotionPreference } from '../../lib/themeCore';

export const ACTIVITY_GAP_MS = 15_000;
export const WARP_FADE_MS = 600;
export const PAGE_LOAD_MS = 2400;
export const ACTIVITY_MS = 1600;
const POLL_MS = 100;
const WAIT_LIMIT_MS = 8000;
const SKELETONS = '.skeleton, .page-skeleton, [aria-busy="true"]';
/** Set by the dnd engine for pointer and keyboard drags. */
export const DRAG_ATTR = 'data-dnd-active';

let lastActivity = -Infinity;
/** Test hook: forgets the 15 s throttle. */
export function resetWarpThrottle(): void {
  lastActivity = -Infinity;
}

const dragging = () => document.documentElement.hasAttribute(DRAG_ATTR);

export interface Burst {
  id: number;
  leaving: boolean;
}

export function useWarpBurst({
  durationMs = ACTIVITY_MS,
  throttled = true,
}: { durationMs?: number; throttled?: boolean } = {}) {
  const { reduced, calmField } = useMotionPreference();
  const off = reduced || calmField;
  const offRef = useRef(off);
  const [burst, setBurst] = useState<Burst | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const count = useRef(0);

  const clear = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);
  const stop = useCallback(() => {
    clear();
    setBurst(null);
  }, [clear]);

  const play = useCallback(() => {
    const allowed = () =>
      !offRef.current &&
      !document.hidden &&
      !dragging() &&
      !(throttled && Date.now() - lastActivity < ACTIVITY_GAP_MS);
    if (!allowed()) return;
    clear();
    const since = Date.now();
    const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));
    const start = () => {
      if (!allowed()) return;
      if (document.querySelector(SKELETONS)) {
        if (Date.now() - since < WAIT_LIMIT_MS) later(start, POLL_MS);
        return;
      }
      if (throttled) lastActivity = Date.now();
      setBurst({ id: ++count.current, leaving: false });
      later(() => setBurst((b) => b && { ...b, leaving: true }), durationMs);
      later(() => setBurst(null), durationMs + WARP_FADE_MS);
    };
    // One tick so the content that triggered the burst has painted first.
    later(start, POLL_MS);
  }, [clear, durationMs, throttled]);

  // Turning motion off drops a playing burst (state adjusted during render) and its timers.
  if (off && burst) setBurst(null);
  useEffect(() => {
    offRef.current = off;
    if (off) clear();
  }, [off, clear]);

  // A burst that is playing ends at once when the tab is hidden or a drag starts.
  const playing = burst !== null;
  useEffect(() => {
    if (!playing) return;
    const check = () => {
      if (document.hidden || dragging()) stop();
    };
    document.addEventListener('visibilitychange', check);
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [DRAG_ATTR],
    });
    return () => {
      document.removeEventListener('visibilitychange', check);
      observer.disconnect();
    };
  }, [playing, stop]);

  useEffect(() => clear, [clear]);

  return { burst, play, stop };
}
