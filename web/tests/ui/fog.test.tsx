/** UI8-02: when the fog may run, and that it gives its WebGL context back (docs/design 22.3). */
import { act, render, renderHook, screen } from '@testing-library/react';
import { createElement, StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FogBackdrop, SAMPLE_FRAMES } from '../../src/components/ambient/FogBackdrop';
import { condemnFog, resetFogGate, useFogAllowed } from '../../src/components/ambient/fogGate';
import { ThemeCtx, type ThemeValue } from '../../src/lib/themeCore';

const made = vi.hoisted(
  () => [] as Array<{ options: Record<string, unknown>; calls: string[]; set: unknown[] }>,
);
const broken = vi.hoisted(() => ({ throws: false }));
vi.mock('vanta/src/vanta.fog.js', () => ({
  default: (options: { el: HTMLElement } & Record<string, unknown>) => {
    if (broken.throws) throw new Error('no context');
    const canvas = document.createElement('canvas');
    options.el.appendChild(canvas);
    const calls: string[] = [];
    const entry = { options, calls, set: [] as unknown[] };
    made.push(entry);
    return {
      camera: {},
      renderer: {
        domElement: canvas,
        dispose: () => calls.push('dispose'),
        forceContextLoss: () => calls.push('forceContextLoss'),
      },
      setOptions: (o: unknown) => entry.set.push(o),
      destroy: () => calls.push('destroy'),
    };
  },
}));

let frames: FrameRequestCallback[] = [];
const media = new Set<string>();
const listeners = new Set<() => void>();
const nav = navigator as unknown as Record<string, unknown>;

beforeEach(() => {
  made.length = 0;
  broken.throws = false;
  media.clear();
  listeners.clear();
  frames = [];
  resetFogGate();
  window.matchMedia = (query: string) =>
    ({
      get matches() {
        return media.has(query);
      },
      media: query,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    }) as unknown as MediaQueryList;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  vi.stubGlobal('WebGLRenderingContext', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    getExtension: () => null,
  } as never);
  Object.defineProperty(nav, 'hardwareConcurrency', { value: 8, configurable: true });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete nav.connection;
  delete document.documentElement.dataset.field;
});

const theme = (over: Partial<ThemeValue>) =>
  function Wrapper({ children }: { children: ReactNode }) {
    const value = { reduced: false, calmField: false, ...over } as ThemeValue;
    return createElement(ThemeCtx.Provider, { value }, children);
  };
const allowed = (over: Partial<ThemeValue> = {}) =>
  renderHook(() => useFogAllowed(), { wrapper: theme(over) });

const tick = () => act(() => void vi.advanceTimersByTime(1));
/** Runs the queued frames, `gap` ms apart. */
function run(count: number, gap: number, from = 100) {
  for (let i = 0, t = from; i < count; i++, t += gap) {
    const queued = frames;
    frames = [];
    act(() => queued.forEach((f) => f(t)));
  }
}

describe('Fog gate (UI8-02)', () => {
  it('[UI8-02] allows the fog on a capable browser', () => {
    expect(allowed().result.current).toBe(true);
  });

  it.each([
    ['reduced motion (in-app or OS)', () => allowed({ reduced: true })],
    ['Calm Field', () => allowed({ calmField: true })],
    ['OS reduced motion', () => (media.add('(prefers-reduced-motion: reduce)'), allowed())],
    ['higher contrast', () => (media.add('(prefers-contrast: more)'), allowed())],
    ['forced colours', () => (media.add('(forced-colors: active)'), allowed())],
    ['Data Saver', () => ((nav.connection = { saveData: true }), allowed())],
    [
      '4 CPU cores',
      () => (
        Object.defineProperty(nav, 'hardwareConcurrency', { value: 4, configurable: true }),
        allowed()
      ),
    ],
    ['no WebGL', () => (vi.stubGlobal('WebGLRenderingContext', undefined), allowed())],
    [
      'a failed context',
      () => (vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null), allowed()),
    ],
  ])('[UI8-02] does not start it with %s', (_, render) => {
    expect(render().result.current).toBe(false);
  });

  it('[UI8-02] follows a preference that changes while the page is open', () => {
    const hook = allowed();
    act(() => {
      media.add('(prefers-contrast: more)');
      listeners.forEach((l) => l());
    });
    expect(hook.result.current).toBe(false);
  });

  it('[UI8-02] stays off once the fog has been given up', () => {
    const hook = allowed();
    act(() => condemnFog('slow'));
    expect(hook.result.current).toBe(false);
  });
});

describe('FogBackdrop (UI8-02)', () => {
  it('[UI8-02] makes one effect even in strict mode, and rests the Field motes', () => {
    render(createElement(StrictMode, null, createElement(FogBackdrop)));
    tick();
    expect(made).toHaveLength(1);
    expect(made[0]!.options).toMatchObject({
      blurFactor: 0.55,
      zoom: 0.8,
      speed: 0.6,
      scale: 3,
      mouseControls: false,
      touchControls: false,
      gyroControls: false,
    });
    expect(document.documentElement.dataset.field).toBe('off');
    expect(screen.getByTestId('fog')).toHaveAttribute('aria-hidden', 'true');
  });

  it('[UI8-02] 24 mounts each destroy, dispose and force the context away', () => {
    for (let i = 0; i < 24; i++) {
      const view = render(createElement(FogBackdrop));
      tick();
      view.unmount();
    }
    expect(made).toHaveLength(24);
    for (const effect of made)
      expect(effect.calls).toEqual(['destroy', 'dispose', 'forceContextLoss']);
    expect(document.documentElement.dataset.field).toBeUndefined();
  });

  it('[UI8-02] takes new colours when the theme changes, without a new context', async () => {
    const view = render(createElement(FogBackdrop));
    tick();
    await act(async () => {
      document.documentElement.classList.toggle('light');
    });
    expect(made).toHaveLength(1);
    expect(made[0]!.set).toHaveLength(1);
    expect(made[0]!.set[0]).toHaveProperty('highlightColor');
    view.unmount();
    document.documentElement.classList.remove('light');
  });

  const Gated = () => (useFogAllowed() ? createElement(FogBackdrop) : null);
  const gated = () => render(createElement(Gated), { wrapper: theme({}) });

  it('[UI8-02] 60 slow frames remove it for the Field', () => {
    gated();
    tick();
    run(SAMPLE_FRAMES + 4, 40);
    expect(screen.queryByTestId('fog')).not.toBeInTheDocument();
    expect(made[0]!.calls).toEqual(['destroy', 'dispose', 'forceContextLoss']);
  });

  it('[UI8-02] 60 quick frames keep it', () => {
    gated();
    tick();
    run(SAMPLE_FRAMES + 4, 16);
    expect(screen.getByTestId('fog')).toBeInTheDocument();
  });

  it('[UI8-02] a lost WebGL context removes it and frees the Field', () => {
    gated();
    tick();
    act(() => {
      screen
        .getByTestId('fog')
        .querySelector('canvas')!
        .dispatchEvent(new Event('webglcontextlost'));
    });
    expect(screen.queryByTestId('fog')).not.toBeInTheDocument();
    expect(document.documentElement.dataset.field).toBeUndefined();
  });

  it('[UI8-02] a failed start leaves the Field', () => {
    broken.throws = true;
    gated();
    tick();
    expect(screen.queryByTestId('fog')).not.toBeInTheDocument();
    expect(document.documentElement.dataset.field).toBeUndefined();
  });
});
