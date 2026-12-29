// GSAP arrives in its own chunk after first paint (docs/design 22.1). The chunk is never asked
// for under reduced motion, a failed load leaves the page as it is, and everything the setup
// function creates is reverted on unmount (gsap.context).
import type { gsap } from 'gsap';
import { useEffect, useRef, type RefObject } from 'react';

export function useGsap<M extends { gsap: typeof gsap }>(
  scope: RefObject<Element | null>,
  load: () => Promise<M>,
  setup: (mod: M) => void,
  enabled: boolean,
): RefObject<M | null> {
  const loaded = useRef<M | null>(null);
  const latest = useRef({ load, setup });
  useEffect(() => {
    latest.current = { load, setup };
  });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let context: { revert: () => void } | undefined;
    latest.current.load().then(
      (mod) => {
        if (!live || !scope.current) return;
        loaded.current = mod;
        context = mod.gsap.context(() => latest.current.setup(mod), scope.current);
      },
      () => undefined,
    );
    return () => {
      live = false;
      loaded.current = null;
      context?.revert();
    };
  }, [enabled, scope]);
  return loaded;
}
