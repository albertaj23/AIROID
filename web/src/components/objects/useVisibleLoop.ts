// Visibility-gated loop (docs/design/AIROID_DESIGN.md 15). `tick(dtMs)` runs on animation frames only
// while: `active` && the element intersects the viewport && the tab is visible && motion is
// allowed. Without `tick` the hook just reports whether a loop-style effect may run. Returns that
// state, so Objects can expose it (`data-loop`) and tests can assert it.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useMotionAllowed } from './useTween';

export function useVisibleLoop(
  ref: RefObject<Element | null>,
  active: boolean,
  tick?: (dtMs: number) => void,
): boolean {
  const motionOk = useMotionAllowed();
  // Without IntersectionObserver (old engines, jsdom) the element counts as visible.
  const [intersecting, setIntersecting] = useState(
    () => typeof IntersectionObserver === 'undefined',
  );
  const [tabVisible, setTabVisible] = useState(() => !document.hidden);
  const tickRef = useRef(tick);

  useEffect(() => {
    tickRef.current = tick;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setIntersecting(last.isIntersecting);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);

  useEffect(() => {
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const running = active && intersecting && tabVisible && motionOk;
  const hasTick = tick !== undefined;

  useEffect(() => {
    if (!running || !hasTick) return;
    let raf = 0;
    let prev = performance.now();
    const frame = (t: number) => {
      const dt = Math.min(100, t - prev); // a long stall must not teleport the animation
      prev = t;
      tickRef.current?.(dt);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [running, hasTick]);

  return running;
}
