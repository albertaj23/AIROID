import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Anime.js is replaced by a recorder: these tests check what the helpers ask for, and drive the
// count-up callbacks by hand (jsdom has no animation frames).
const calls: { target: unknown; params: Record<string, unknown> }[] = [];
const revert = vi.fn();
const pause = vi.fn();
const play = vi.fn();
const complete = vi.fn();
vi.mock('animejs', () => ({
  animate: (target: unknown, params: Record<string, unknown>) => {
    calls.push({ target, params });
    return { revert, pause, play, complete };
  },
  utils: { random: () => 0 },
}));

const { breathe, celebrate, countUp, countUpAll, pop, reduced, shake } =
  await import('../../src/lib/motion');

function setReducedMotion(on: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? on : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  calls.length = 0;
  revert.mockClear();
  pause.mockClear();
  play.mockClear();
  complete.mockClear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('motion helpers under reduced motion (UI-001)', () => {
  beforeEach(() => setReducedMotion(true));

  it('[UI-001][NFR-ACC] every helper is a no-op: nothing is animated', () => {
    const el = document.createElement('div');
    document.body.append(el);
    expect(reduced()).toBe(true);
    pop(el);
    shake(el);
    celebrate(el);
    const stop = breathe(el);
    stop();
    expect(calls).toHaveLength(0);
    expect(document.body.children).toHaveLength(1); // no confetti layer
  });

  it('[UI-001] countUp writes the exact final value at once', () => {
    const el = document.createElement('span');
    countUp(el, 42);
    expect(el.textContent).toBe('42');
    countUpAll(el, [3, 1], ([n, on]) => `${n} devices, ${on} online`);
    expect(el.textContent).toBe('3 devices, 1 online');
    expect(calls).toHaveLength(0);
  });
});

describe('motion helpers with motion allowed (UI-001)', () => {
  beforeEach(() => setReducedMotion(false));

  it('[UI-001] count-up animates but always ends on the exact real values', () => {
    const el = document.createElement('p');
    const fmt = ([n = 0, on = 0]: number[]) => `${n} device${n === 1 ? '' : 's'}, ${on} online`;
    countUpAll(el, [7, 3], fmt);
    expect(calls).toHaveLength(1);
    const { target, params } = calls[0]!;
    // Mid-way frames show whole numbers between the start and the end.
    (target as { t: number }).t = 0.5;
    (params.onUpdate as () => void)();
    expect(el.textContent).toMatch(/^\d+ devices?, \d+ online$/);
    (target as { t: number }).t = 1;
    (params.onUpdate as () => void)();
    (params.onComplete as () => void)();
    expect(el.textContent).toBe('7 devices, 3 online');
    // Same values again: no new animation, text unchanged.
    countUpAll(el, [7, 3], fmt);
    expect(calls).toHaveLength(1);
    expect(el.textContent).toBe('7 devices, 3 online');
  });

  it('[UI-001] with no animation frames at all, totals are right and entrances end visible', () => {
    vi.useFakeTimers();
    try {
      // The recorder never runs a frame: like a background tab or a throttled embedded view.
      const el = document.createElement('p');
      countUpAll(el, [4, 2], ([n = 0, on = 0]) => `${n} devices, ${on} online`);
      expect(el.textContent).toBe('4 devices, 2 online'); // written before any frame
      expect(complete).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2000);
      expect(complete).toHaveBeenCalledTimes(1); // the count-up is forced to its end
    } finally {
      vi.useRealTimers();
    }
  });

  it('[UI-001] in a hidden tab nothing animates (content stays as rendered)', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      const el = document.createElement('p');
      countUpAll(el, [9], ([n = 0]) => `${n}`);
      expect(calls).toHaveLength(0);
      expect(el.textContent).toBe('9');
    } finally {
      hidden.mockRestore();
    }
  });

  it('[UI-001] countUp on a missing element does nothing', () => {
    countUp(null, 5);
    expect(calls).toHaveLength(0);
  });

  it('[UI-001] pop and shake stay short and skip empty targets', () => {
    const a = document.createElement('div');
    pop(null);
    shake(undefined);
    expect(calls).toHaveLength(0);
    pop(a);
    shake(a);
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c.params.duration as number).toBeLessThan(900);
  });

  it('[UI-001] breathe loops until stopped, pauses while hidden, and reverts on stop', () => {
    const el = document.createElement('span');
    const stop = breathe(el);
    expect(calls[0]!.params.loop).toBe(true);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledTimes(1);
    stop();
    expect(revert).toHaveBeenCalledTimes(1);
    // After stopping, visibility changes no longer touch the animation.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('[UI-001] celebrate adds a decorative layer that removes itself', () => {
    vi.useFakeTimers();
    const origin = document.createElement('button');
    document.body.append(origin);
    celebrate(origin, 4);
    const layer = document.body.lastElementChild!;
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(layer.children).toHaveLength(4);
    vi.advanceTimersByTime(2000);
    expect(layer.isConnected).toBe(false);
    vi.useRealTimers();
  });

  it('[UI-001] without matchMedia the helpers treat motion as reduced', () => {
    // @ts-expect-error simulate a browser without matchMedia
    window.matchMedia = undefined;
    expect(reduced()).toBe(true);
  });
});
