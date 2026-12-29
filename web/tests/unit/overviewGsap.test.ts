// @vitest-environment jsdom
/** UI8-03: the Overview's GSAP helpers (lib/gsap/overview.ts), with the real library. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Overview from '../../src/lib/gsap/overview';

let motion: typeof Overview;

beforeAll(async () => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  window.scrollTo = () => undefined;
  motion = await import('../../src/lib/gsap/overview');
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const rect = (top: number, left: number) =>
  ({
    top,
    left,
    bottom: top + 100,
    right: left + 100,
    width: 100,
    height: 100,
    x: left,
    y: top,
  }) as DOMRect;

/** Cards whose place is read from `data-top` / `data-left`, as layout would give it. */
function cards(n: number): HTMLElement[] {
  return Array.from({ length: n }, (_, i) => {
    const el = document.createElement('div');
    el.dataset.flipId = `dev_${i}`;
    el.dataset.top = String(10 + i);
    el.dataset.left = '0';
    el.getBoundingClientRect = () => rect(Number(el.dataset.top), Number(el.dataset.left));
    document.body.append(el);
    return el;
  });
}
const moved = (all: HTMLElement[]) => all.filter((el) => el.style.transform !== '');
/** What a screen reader reads: the text outside aria-hidden subtrees. */
function spoken(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((x) => x.remove());
  return copy.textContent!.trim();
}

describe('Greeting (UI8-03)', () => {
  it('[UI8-03][NFR-ACC] splits once per page load, stays readable, and is put back by the timer', () => {
    vi.useFakeTimers();
    const p = document.createElement('p');
    p.innerHTML = '<span>Good evening</span>';
    document.body.append(p);
    const words = p.firstElementChild as HTMLElement;
    const restore = motion.raiseGreeting(words);
    expect(restore).toBeTypeOf('function');
    expect(words.children).toHaveLength(2);
    expect(spoken(p)).toBe('Good evening');
    // No frame runs in this test: only the timer can end it.
    vi.advanceTimersByTime(900);
    expect(p.innerHTML).toBe('<span>Good evening</span>');
    restore!(); // a second call (context revert) changes nothing
    expect(spoken(p)).toBe('Good evening');

    expect(motion.raiseGreeting(words)).toBeUndefined();
    expect(words.children).toHaveLength(0);
  });
});

describe('Card glide (UI8-03)', () => {
  it('[UI8-03] moves at most 24 cards, position only, and ends clean within 900 ms', () => {
    vi.useFakeTimers();
    const all = cards(30);
    const from = motion.capturePlaces(all);
    all.forEach((el) => (el.dataset.left = '200'));
    motion.glide(from, all);
    expect(moved(all)).toHaveLength(motion.MAX_GLIDES);
    for (const el of moved(all)) {
      expect(el.style.transform).toContain('-200px');
      expect(el.style.transform).not.toContain('scale');
      expect(el.style.width).toBe('');
      expect(el.style.opacity).toBe('');
    }
    expect(all.filter((el) => el.hasAttribute('data-gliding'))).toHaveLength(motion.MAX_GLIDES);
    vi.advanceTimersByTime(900);
    expect(moved(all)).toHaveLength(0);
    expect(all.filter((el) => el.hasAttribute('data-gliding'))).toHaveLength(0);
  });

  it('[UI8-03] leaves still, new, off-screen and very far cards alone', () => {
    const all = cards(4);
    all[2]!.dataset.top = '5000';
    const from = motion.capturePlaces(all.slice(0, 3));
    all[1]!.dataset.top = '9000'; // on screen before, now far below
    all[2]!.dataset.top = '5200'; // off screen before and after
    all[3]!.dataset.left = '300'; // not there before
    motion.glide(from, all);
    expect(moved(all)).toHaveLength(0);
  });

  it('[UI8-03] a second change mid-way takes over from where the cards are', () => {
    vi.useFakeTimers();
    const all = cards(2);
    const first = motion.capturePlaces(all);
    all[0]!.dataset.left = '100';
    motion.glide(first, all);
    const second = motion.capturePlaces(all);
    all[0]!.dataset.left = '40';
    motion.glide(second, all);
    expect(all[0]!.style.transform).toContain('60px');
    vi.advanceTimersByTime(900);
    expect(moved(all)).toHaveLength(0);
  });
});

describe('Reveal (UI8-03)', () => {
  it('[UI8-03] only offsets what is below the fold at load, by transform', () => {
    const [above, below] = cards(2);
    above!.dataset.top = '100';
    below!.dataset.top = String(window.innerHeight + 50);
    const stop = motion.revealBelowFold([above!, below!], document.body);
    expect(above!.style.transform).toBe('');
    expect(below!.style.transform).toContain('24px');
    expect(below!.style.opacity).toBe('');
    stop!();
    expect(motion.revealBelowFold([above!], document.body)).toBeUndefined();
  });
});
