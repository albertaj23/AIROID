// The Overview's three GSAP pieces (docs/design 22.4): the greeting's words rise, the band panels
// slide up as they are scrolled to, and explorer cards glide to their new places. Transforms only,
// so nothing painted is ever hidden and nothing counts as layout shift; every entrance is forced to
// its end by a timer, because a background tab stops animation frames.
import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';

gsap.registerPlugin(Flip, ScrollTrigger, SplitText);
// A ScrollTrigger "refresh all" jumps the page to the top and back, and page scrolling belongs to
// lib/scroll.ts. So it never runs: nothing is pinned, and each trigger is re-measured by itself.
ScrollTrigger.config({ autoRefreshEvents: 'none' });

export { gsap };

/** Longest an entrance may take before the timer ends it (the design's ceiling is 900 ms). */
const FINISH_MS = 850;
/** How far a greeting word starts below its place: it stays readable all the way up. */
const WORD_DROP = 40;
const RISE = 24;
export const MAX_GLIDES = 24;

function finishBy(animation: gsap.core.Tween): () => void {
  const timer = window.setTimeout(() => animation.progress(1), FINISH_MS);
  return () => window.clearTimeout(timer);
}

let greeted = false;

/**
 * Once per page load. `el` holds only the greeting's text. While its words are apart they are
 * hidden from assistive technology and a plain copy stands in, so the text is read as one.
 */
export function raiseGreeting(el: HTMLElement): (() => void) | undefined {
  if (greeted) return undefined;
  greeted = true;
  const copy = document.createElement('span');
  copy.className = 'visually-hidden';
  copy.textContent = el.textContent;
  const split = new SplitText(el, { type: 'words', tag: 'span', aria: 'hidden' });
  el.before(copy);
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    split.revert();
    copy.remove();
    el.removeAttribute('aria-hidden');
  };
  const tween = gsap.fromTo(
    split.words,
    { yPercent: WORD_DROP },
    { yPercent: 0, duration: 0.6, ease: 'power3.out', stagger: 0.08, onComplete: restore },
  );
  finishBy(tween);
  return restore;
}

/**
 * Targets still below the fold wait 24 px low and slide up when first scrolled to. `page` is
 * watched for size changes, which move the targets without a scroll.
 */
export function revealBelowFold(targets: Element[], page: Element): (() => void) | undefined {
  const below = targets.filter((t) => t.getBoundingClientRect().top >= window.innerHeight);
  if (below.length === 0) return undefined;
  gsap.set(below, { y: RISE });
  const triggers = ScrollTrigger.batch(below, {
    start: 'top bottom',
    end: 'max',
    once: true,
    onEnter: (entered) => {
      finishBy(
        gsap.to(entered, {
          y: 0,
          duration: 0.6,
          ease: 'power3.out',
          stagger: 0.08,
          clearProps: 'transform',
        }),
      );
    },
  });
  let frame = 0;
  const measure = () => {
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(() => {
      triggers.forEach((t) => t.refresh());
      ScrollTrigger.update();
    });
  };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  observer?.observe(page);
  window.addEventListener('resize', measure);
  return () => {
    window.cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener('resize', measure);
  };
}

export type Places = ReturnType<typeof Flip.getState>;

/** Where the cards are now, mid-glide positions included. Cards need a `data-flip-id`. */
export function capturePlaces(cards: Element[]): Places {
  return Flip.getState(cards);
}

/** Set while a card travels: it is drawn solid, so cards crossing each other stay readable. */
const GLIDING = 'data-gliding';

let stopGlideTimer: (() => void) | undefined;

/**
 * After the list has changed, each card that moved travels from its old place to its new one:
 * position only, so no text is stretched. New cards simply appear. At most 24 move, those on
 * screen first; a card with neither place on screen, or one that would cross more than a screen,
 * is left alone.
 */
export function glide(from: Places, cards: HTMLElement[]): void {
  stopGlideTimer?.();
  gsap.killTweensOf(cards);
  gsap.set(cards, { clearProps: 'transform' });
  cards.forEach((card) => card.removeAttribute(GLIDING));
  const before = new Map(from.elementStates.map((s) => [s.id, s.bounds as DOMRect]));
  const height = window.innerHeight;
  const onScreen = (r: DOMRect) => r.bottom > 0 && r.top < height;
  const moves = Flip.getState(cards)
    .elementStates.flatMap((s) => {
      const was = before.get(s.id);
      const now = s.bounds as DOMRect;
      if (!was) return [];
      const x = was.left - now.left;
      const y = was.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return [];
      if (!(onScreen(was) || onScreen(now)) || Math.abs(y) > height) return [];
      return [{ el: s.element as HTMLElement, x, y, seen: onScreen(now) }];
    })
    .sort((a, b) => Number(b.seen) - Number(a.seen))
    .slice(0, MAX_GLIDES);
  if (moves.length === 0) return;
  const els = moves.map((m) => m.el);
  els.forEach((el) => el.setAttribute(GLIDING, ''));
  stopGlideTimer = finishBy(
    gsap.fromTo(
      els,
      { x: (i: number) => moves[i]!.x, y: (i: number) => moves[i]!.y },
      {
        x: 0,
        y: 0,
        duration: 0.5,
        ease: 'power3.out',
        clearProps: 'transform',
        onComplete: () => els.forEach((el) => el.removeAttribute(GLIDING)),
      },
    ),
  );
}
