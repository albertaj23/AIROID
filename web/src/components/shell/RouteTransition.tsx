// Routed outlet with page turning (docs/design 7.3 and 22.2): the outgoing page fades out and
// rises 6 px (160 ms); the incoming page is fully opaque from its first frame and only slides
// (280 ms), so a stalled animation still leaves it readable. It comes from the direction of the
// move: below for a later page in the navigation, above for an earlier one, and sideways between
// the devices of a group. Reduced motion swaps instantly.
import { AnimatePresence, m } from 'motion/react';
import { useState } from 'react';
import { useLocation, useNavigationType, useOutlet } from 'react-router';
import { easings } from '../../lib/motionTokens';
import { useMotionPreference } from '../../lib/themeCore';
import { railIndex } from './nav';
import { turnOf } from './pageTurn';

const RAIL_PX = 24;
const TURN_PX = 32;

/** The history position React Router keeps, to tell Back from Forward. */
const historyIndex = (): number => (window.history.state as { idx?: number } | null)?.idx ?? 0;

export function RouteTransition() {
  const outlet = useOutlet();
  const location = useLocation();
  const type = useNavigationType();
  const { pathname } = location;
  const { reduced } = useMotionPreference();
  const here = {
    pathname,
    rail: railIndex(location),
    turn: turnOf(location.state),
    at: historyIndex(),
  };
  const [page, setPage] = useState({ ...here, from: { x: 0, y: RAIL_PX } });
  // Set during render (React's "adjust state when a prop changes"): the new page needs it on mount.
  if (page.pathname !== pathname || page.rail !== here.rail) {
    let from = page.from;
    if (page.pathname !== pathname) {
      // Going back over a turn plays it the other way round.
      const back = type === 'POP' && here.at <= page.at;
      const turn = back && page.turn !== 0 ? -page.turn : here.turn;
      from =
        turn !== 0
          ? { x: turn * TURN_PX, y: 0 }
          : { x: 0, y: here.rail < page.rail ? -RAIL_PX : RAIL_PX };
    }
    setPage({ ...here, from });
  }

  if (reduced) return <div className="route-page">{outlet}</div>;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <m.div
        key={pathname}
        className="route-page"
        data-route-transition=""
        data-turn={page.from.x !== 0 ? 'x' : 'y'}
        data-from={page.from.x || page.from.y}
        initial={page.from}
        animate={{ x: 0, y: 0, transition: { duration: 0.28, ease: easings.out } }}
        exit={{ opacity: 0, y: -6, transition: { duration: 0.16, ease: easings.in } }}
      >
        {outlet}
      </m.div>
    </AnimatePresence>
  );
}
