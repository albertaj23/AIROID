// Wires lib/gsap/overview.ts to the Overview page. The chunk loads after first paint and never
// under reduced motion; until it is here (or if it never is) the page simply stands still.
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type * as Overview from '../../lib/gsap/overview';
import { useGsap } from '../../lib/gsap/useGsap';
import { useMotionPreference } from '../../lib/themeCore';

type Motion = typeof Overview;

const load = () => import('../../lib/gsap/overview');

const cardsIn = (root: Element | null): HTMLElement[] => [
  ...(root?.querySelectorAll<HTMLElement>('.device-cell') ?? []),
];

/**
 * `viewKey` names what the explorer is showing (grouping and filters). Call `capture` before
 * changing any of them: when the change is on screen, the cards glide from where they were.
 */
export function useOverviewMotion(
  page: RefObject<HTMLElement | null>,
  { loaded, viewKey }: { loaded: boolean; viewKey: string },
): { capture: () => void } {
  const { reduced } = useMotionPreference();
  const motion = useGsap<Motion>(
    page,
    load,
    (m) => {
      const words = page.current?.querySelector<HTMLElement>('[data-greeting]');
      return words ? m.raiseGreeting(words) : undefined;
    },
    !reduced,
  );
  // Only once the devices are in: before that the band is not yet where it will stay.
  useGsap<Motion>(
    page,
    load,
    (m) => {
      const root = page.current!;
      return m.revealBelowFold([...root.querySelectorAll('.ov-band > *')], root);
    },
    !reduced && loaded,
  );

  const from = useRef<ReturnType<Motion['capturePlaces']> | undefined>(undefined);
  const shown = useRef(viewKey);
  useLayoutEffect(() => {
    if (shown.current === viewKey) return;
    shown.current = viewKey;
    const places = from.current;
    from.current = undefined;
    if (places) motion.current?.glide(places, cardsIn(page.current));
  }, [viewKey, motion, page]);

  return {
    capture: () => {
      from.current = motion.current?.capturePlaces(cardsIn(page.current));
    },
  };
}
