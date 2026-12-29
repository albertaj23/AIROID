// Value tweens for Object attributes (8.2 "Value changes"): old -> new in 420 ms with Anime.js,
// never on first render, and an instant jump under reduced motion. The animation drives a plain
// number; the Object writes it into SVG attributes. A timer forces the final value, because
// background tabs can stop animation frames.
import { animate } from 'animejs';
import { useEffect, useRef, useState } from 'react';
import { reduced as osReduced } from '../../lib/motion';
import { useMotionPreference } from '../../lib/themeCore';

export const TWEEN_MS = 420;

/** Animates a number from `from` to `to`; returns a cancel function. */
export function tweenNumber(
  from: number,
  to: number,
  onUpdate: (v: number) => void,
  onDone?: () => void,
  duration = TWEEN_MS,
): () => void {
  const proxy = { v: from };
  let done = false;
  let timer = 0;
  const finish = () => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    onUpdate(to);
    onDone?.();
  };
  const anim = animate(proxy, {
    v: to,
    duration,
    ease: 'outExpo',
    onUpdate: () => {
      if (!done) onUpdate(proxy.v);
    },
    onComplete: finish,
  }) as { pause?: () => void } | undefined;
  timer = window.setTimeout(finish, duration + 150);
  return () => {
    done = true;
    window.clearTimeout(timer);
    anim?.pause?.();
  };
}

/** True when decorative and value motion may run (in-app preference and OS setting). */
export function useMotionAllowed(): boolean {
  const { reduced } = useMotionPreference();
  return !reduced && !osReduced();
}

/**
 * The value to draw for `target`: equal to it on first render, and eased from the previously
 * drawn value to each later change. `undefined` (capability missing) passes straight through.
 */
export function useTween(target: number | undefined): number | undefined {
  const allowed = useMotionAllowed();
  const [shown, setShown] = useState(target);
  const drawn = useRef(target);
  const last = useRef(target);
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (target === last.current) return;
    last.current = target;
    cancel.current?.();
    cancel.current = null;
    const from = drawn.current;
    if (!allowed || from === undefined || target === undefined) {
      drawn.current = target;
      setShown(target);
      return;
    }
    cancel.current = tweenNumber(from, target, (v) => {
      drawn.current = v;
      setShown(v);
    });
  }, [target, allowed]);

  useEffect(() => () => cancel.current?.(), []);
  return shown;
}
