// Named Anime.js v4 presets, adapted from PlaySync web/src/lib/motion.ts (owner's repository).
// Rules (docs/plans/FRONTEND_OVERHAUL.md):
// - v4 API only (`animate`, `stagger`); one animation owner per element.
// - Content is visible by default: nothing sets opacity 0 in JSX/CSS, so a paused or failed
//   animation never hides anything.
// - Under prefers-reduced-motion (or where the browser cannot tell us, e.g. jsdom) every helper
//   is a no-op or jumps straight to the final state.
// - Entrances stay under 900 ms; loops return a stop function.
import { animate, utils } from 'animejs';

/**
 * Browsers throttle or stop animation frames in background tabs (and some embedded views), so an
 * entrance that starts at opacity 0 could stay invisible. Every entrance is forced to its final
 * state by a timer (timers keep running when frames don't) shortly after it should have ended.
 */
function finishBy(anim: { complete: () => unknown }, ms: number): void {
  window.setTimeout(() => {
    try {
      anim.complete();
    } catch {
      /* already finished or reverted */
    }
  }, ms + 150);
}

const hiddenTab = (): boolean => typeof document !== 'undefined' && document.hidden;

export const reduced = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

/** Short confirmation bounce, used when a command reaches `succeeded`. */
export function pop(target: Element | null | undefined): void {
  if (reduced() || !target) return;
  animate(target, { scale: [0.9, 1.06, 1], duration: 420, ease: 'outBack' });
}

/** One restrained shake on a visible error message. Never the only signal. */
export function shake(target: Element | null | undefined): void {
  if (reduced() || !target) return;
  animate(target, { translateX: [0, -6, 6, -4, 4, 0], duration: 360, ease: 'inOutSine' });
}

/**
 * Counts one or more numbers from their last shown values to `to`, writing `format(values)` into
 * `el` on each frame. The element always ends on exactly `format(to)`; under reduced motion (or
 * when nothing changed) it is written immediately.
 */
export function countUpAll(
  el: HTMLElement | null,
  to: readonly number[],
  format: (values: number[]) => string,
): void {
  if (!el) return;
  let from: number[] = [];
  try {
    from = JSON.parse(el.dataset.v ?? '[]') as number[];
  } catch {
    from = [];
  }
  el.dataset.v = JSON.stringify(to);
  const target = [...to];
  const start = target.map((_, i) => (Number.isFinite(from[i]) ? Number(from[i]) : 0));
  // The real numbers are written first, so the text is right even if no frame ever runs.
  el.textContent = format(target);
  if (reduced() || hiddenTab() || start.every((v, i) => v === target[i])) return;
  const state = { t: 0 };
  const a = animate(state, {
    t: 1,
    duration: 650,
    ease: 'outExpo',
    onUpdate: () => {
      el.textContent = format(start.map((s0, i) => Math.round(s0 + (target[i]! - s0) * state.t)));
    },
    onComplete: () => {
      el.textContent = format(target);
    },
  });
  finishBy(a, 650);
}

/** Single-number form of `countUpAll`. */
export function countUp(
  el: HTMLElement | null,
  to: number,
  format: (n: number) => string = (n) => String(Math.round(n)),
): void {
  countUpAll(el, [to], ([n]) => format(n ?? to));
}

const CONFETTI = ['#e8466a', '#1f9d74', '#d98a0b', '#2b87c2', '#8a5cc7'];

/** Small particle burst from `origin`; the layer removes itself. Decorative only. */
export function celebrate(origin: Element | null, count = 14): void {
  if (reduced() || !origin) return;
  const box = origin.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:70;overflow:hidden';
  document.body.appendChild(layer);
  const bits: HTMLElement[] = [];
  for (let i = 0; i < count; i++) {
    const b = document.createElement('i');
    b.style.cssText = `position:absolute;left:${box.left + box.width / 2}px;top:${box.top + box.height / 2}px;width:8px;height:8px;border-radius:${i % 2 ? '50%' : '2px'};background:${CONFETTI[i % CONFETTI.length]}`;
    layer.appendChild(b);
    bits.push(b);
  }
  animate(bits, {
    translateX: () => utils.random(-120, 120),
    translateY: () => utils.random(-140, 40),
    rotate: () => utils.random(-220, 220),
    scale: [1, 0.4],
    opacity: [1, 0],
    duration: 850,
    ease: 'outCubic',
    onComplete: () => layer.remove(),
  });
  window.setTimeout(() => layer.remove(), 2000);
}

/**
 * Gentle idle loop for the connecting/reconnecting indicator. Returns a stop function that
 * reverts the element. Pauses while the tab is hidden.
 */
export function breathe(el: Element | null): () => void {
  if (reduced() || !el) return () => undefined;
  const a = animate(el, {
    scale: [1, 1.04, 1],
    opacity: [1, 0.75, 1],
    duration: 1600,
    loop: true,
    ease: 'inOutSine',
  });
  const onVis = () => {
    if (document.hidden) a.pause();
    else a.play();
  };
  document.addEventListener('visibilitychange', onVis);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    a.revert();
  };
}
