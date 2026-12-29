// The one owner of page scrolling (docs/design/AIROID_DESIGN.md 22.2). While SmoothScroll has
// Lenis attached, every programmatic scroll has to go through it: a glide in progress ignores
// window.scrollTo. Without Lenis (reduced motion, tests, a chunk that never loaded) each helper
// makes the native call. Nothing else may call window.scrollTo or window.scrollBy (ESLint).

/** The part of a Lenis instance used here, so this module never imports the library. */
export interface LenisLike {
  scrollTo(
    target: number | HTMLElement,
    options?: { immediate?: boolean; force?: boolean; offset?: number },
  ): void;
  /** Ends a glide where it is. */
  reset(): void;
  stop(): void;
  start(): void;
}

export interface ScrollOptions {
  /** `true` glides, `false` jumps. Left out, the native call follows the CSS scroll-behavior. */
  smooth?: boolean;
}

const LOCKED = 'scroll-locked';

let lenis: LenisLike | null = null;
let locks = 0;

const behaviour = (smooth: boolean): ScrollBehavior => (smooth ? 'smooth' : 'instant');

/** Only SmoothScroll.tsx calls this. */
export function attachLenis(next: LenisLike | null): void {
  lenis = next;
  if (locks > 0) lenis?.stop();
}

/** Ends a glide in progress, e.g. when the page under it is being replaced. */
export function stopGlide(): void {
  lenis?.reset();
}

/** Lenis holds its own target: drop it (and any glide) before asking it to move. */
function move(target: number | HTMLElement, smooth: boolean, offset = 0): void {
  lenis!.reset();
  lenis!.scrollTo(target, { immediate: !smooth, force: true, offset });
}

export function scrollToY(y: number, o: ScrollOptions = {}): void {
  if (lenis) move(y, o.smooth === true);
  else if (typeof window.scrollTo !== 'function') return;
  else if (o.smooth === undefined) window.scrollTo(0, y);
  else window.scrollTo({ top: y, behavior: behaviour(o.smooth) });
}

/** Brings the element's top to the top of the page, honouring its `scroll-margin-top`. */
export function scrollToElement(el: Element, o: ScrollOptions & { offset?: number } = {}): void {
  const offset = o.offset ?? 0;
  if (lenis) move(el as HTMLElement, o.smooth === true, offset);
  else if (offset) {
    const margin = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    scrollToY(el.getBoundingClientRect().top + window.scrollY - margin + offset, o);
  } else if (o.smooth === undefined) el.scrollIntoView?.();
  else el.scrollIntoView?.({ behavior: behaviour(o.smooth), block: 'start' });
}

/** One step of drag auto-scroll. */
export function scrollByNow(dx: number, dy: number): void {
  lenis?.reset();
  window.scrollBy(dx, dy);
}

/**
 * Keeps the page still behind a modal until every holder has released it. Inner scrollers still
 * scroll, and so do the helpers above. Calling a release twice counts once.
 */
export function lockScroll(): () => void {
  const root = document.documentElement;
  if (locks++ === 0) {
    // Keep the scrollbar's place, so hiding it does not shift the layout.
    if (window.innerWidth > root.clientWidth && root.clientWidth > 0) {
      root.style.scrollbarGutter = 'stable';
    }
    root.classList.add(LOCKED);
    lenis?.stop();
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--locks > 0) return;
    root.classList.remove(LOCKED);
    root.style.scrollbarGutter = '';
    lenis?.start();
  };
}

/** Calls `fn` on every page scroll, with or without Lenis. Returns the unsubscribe. */
export function onScroll(fn: () => void): () => void {
  window.addEventListener('scroll', fn, { passive: true });
  return () => window.removeEventListener('scroll', fn);
}
