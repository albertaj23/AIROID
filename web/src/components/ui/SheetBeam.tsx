// A Border Beam around a scrolling container: it follows the scroll position, so it stays on the
// visible edge. Put it directly inside the scroll container (which must be positioned).
import { useEffect, useRef } from 'react';
import { BorderBeam } from './BorderBeam';

export function SheetBeam() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    const scroller = el?.parentElement;
    if (!el || !scroller) return;
    const follow = () => {
      el.style.translate = `0 ${scroller.scrollTop}px`;
    };
    follow();
    scroller.addEventListener('scroll', follow, { passive: true });
    return () => scroller.removeEventListener('scroll', follow);
  }, []);
  return (
    <span ref={ref} className="beam-follow">
      <BorderBeam />
    </span>
  );
}
