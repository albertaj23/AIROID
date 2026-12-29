// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachLenis,
  lockScroll,
  onScroll,
  scrollByNow,
  scrollToElement,
  scrollToY,
  stopGlide,
  type LenisLike,
} from '../../src/lib/scroll';

function fakeLenis() {
  const calls: string[] = [];
  const lenis = {
    scrollTo: vi.fn(() => void calls.push('scrollTo')),
    reset: vi.fn(() => void calls.push('reset')),
    stop: vi.fn(),
    start: vi.fn(),
  } satisfies LenisLike;
  return { lenis, calls };
}

let scrollTo: ReturnType<typeof vi.fn>;
let scrollBy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  scrollTo = vi.fn();
  scrollBy = vi.fn();
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
});
afterEach(() => attachLenis(null));

describe('lib/scroll without Lenis (design 22.2)', () => {
  it('[NFR-PERF] scrollToY makes the native call', () => {
    scrollToY(120);
    scrollToY(0, { smooth: true });
    scrollToY(40, { smooth: false });
    expect(scrollTo.mock.calls).toEqual([
      [0, 120],
      [{ top: 0, behavior: 'smooth' }],
      [{ top: 40, behavior: 'instant' }],
    ]);
  });

  it('[NFR-PERF] scrollToElement uses scrollIntoView, and scrollToY for an offset', () => {
    const el = document.createElement('div');
    const into = vi.fn();
    el.scrollIntoView = into;
    el.getBoundingClientRect = () => ({ top: 300 }) as DOMRect;
    scrollToElement(el);
    scrollToElement(el, { smooth: true });
    expect(into.mock.calls).toEqual([[], [{ behavior: 'smooth', block: 'start' }]]);
    scrollToElement(el, { offset: -20 });
    expect(scrollTo).toHaveBeenCalledWith(0, 280);
  });

  it('[NFR-PERF] scrollByNow is window.scrollBy', () => {
    scrollByNow(3, -7);
    expect(scrollBy).toHaveBeenCalledWith(3, -7);
  });
});

describe('lib/scroll with Lenis attached', () => {
  it('[NFR-PERF] scrollToY and scrollToElement end a glide, then force the move', () => {
    const { lenis, calls } = fakeLenis();
    attachLenis(lenis);
    scrollToY(100);
    expect(calls).toEqual(['reset', 'scrollTo']);
    expect(lenis.scrollTo).toHaveBeenLastCalledWith(100, {
      immediate: true,
      force: true,
      offset: 0,
    });
    const el = document.createElement('div');
    scrollToElement(el, { smooth: true, offset: 8 });
    expect(lenis.scrollTo).toHaveBeenLastCalledWith(el, {
      immediate: false,
      force: true,
      offset: 8,
    });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('[NFR-PERF] scrollByNow and stopGlide end a glide first', () => {
    const { lenis } = fakeLenis();
    attachLenis(lenis);
    scrollByNow(0, 12);
    expect(lenis.reset).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenCalledWith(0, 12);
    stopGlide();
    expect(lenis.reset).toHaveBeenCalledTimes(2);
  });
});

describe('lib/scroll lock and listeners', () => {
  const locked = () => document.documentElement.classList.contains('scroll-locked');

  it('[NFR-PERF] the lock is counted, and a release works once', () => {
    const { lenis } = fakeLenis();
    attachLenis(lenis);
    const a = lockScroll();
    const b = lockScroll();
    expect(locked()).toBe(true);
    expect(lenis.stop).toHaveBeenCalledTimes(1);
    a();
    a();
    expect(locked()).toBe(true);
    expect(lenis.start).not.toHaveBeenCalled();
    b();
    expect(locked()).toBe(false);
    expect(lenis.start).toHaveBeenCalledTimes(1);
  });

  it('[NFR-PERF] a Lenis that arrives while locked is stopped at once', () => {
    const release = lockScroll();
    const { lenis } = fakeLenis();
    attachLenis(lenis);
    expect(lenis.stop).toHaveBeenCalledTimes(1);
    release();
  });

  it('[NFR-PERF] onScroll reports page scrolls until unsubscribed', () => {
    const fn = vi.fn();
    const off = onScroll(fn);
    window.dispatchEvent(new Event('scroll'));
    off();
    window.dispatchEvent(new Event('scroll'));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
