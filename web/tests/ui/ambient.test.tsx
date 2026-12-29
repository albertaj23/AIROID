import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../../src/app/AppProviders';
import { AmbientField } from '../../src/components/ambient/AmbientField';
import {
  emitRipple,
  emitWave,
  resetFieldBus,
  subscribeField,
  type FieldEvent,
} from '../../src/components/ambient/fieldBus';
import { CALM_FIELD_KEY, MOTION_KEY } from '../../src/lib/themeCore';
import { makeServices } from './harness';

function fakeCtx() {
  return {
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    setTransform: vi.fn(),
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
  };
}

let ctx: ReturnType<typeof fakeCtx>;
let rafSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetFieldBus();
  localStorage.clear();
  ctx = fakeCtx();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ctx as unknown as CanvasRenderingContext2D,
  );
  rafSpy = vi.fn(() => 1);
  vi.stubGlobal('requestAnimationFrame', rafSpy);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.className = '';
});

function mount(services = makeServices(), children: ReactNode = null) {
  const view = render(
    createElement(AppProviders, {
      services,
      children: createElement('div', null, createElement(AmbientField), children),
    }),
  );
  return { services, ...view };
}

describe('AmbientField', () => {
  it('renders the canvas, the aurora pools and the grain, hidden from assistive tech', () => {
    const { container } = mount();
    const root = container.querySelector('.ambient');
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(root?.querySelector('canvas')).toBeInTheDocument();
    expect(root?.querySelectorAll('.ambient__aurora')).toHaveLength(2);
    expect(root?.querySelector('.ambient__grain')).toBeInTheDocument();
  });

  it('draws one still frame under reduced motion and schedules no loop', () => {
    // tests/setup.ts makes matchMedia report prefers-reduced-motion: reduce
    mount();
    expect(ctx.arc).toHaveBeenCalled(); // motes were drawn
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('draws one still frame under Calm Field, with full motion otherwise', () => {
    localStorage.setItem(MOTION_KEY, 'full');
    localStorage.setItem(CALM_FIELD_KEY, 'true');
    mount();
    expect(ctx.arc).toHaveBeenCalled();
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('runs the loop when motion is full and Calm Field is off', () => {
    localStorage.setItem(MOTION_KEY, 'full');
    mount();
    expect(rafSpy).toHaveBeenCalled();
  });

  it('redraws when the theme class on <html> changes', async () => {
    mount();
    ctx.clearRect.mockClear();
    await act(async () => {
      document.documentElement.classList.toggle('light');
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(ctx.clearRect).toHaveBeenCalled());
  });

  it('slows the motes when the sync store goes to Reconnecting and recovers when Live', () => {
    const services = makeServices();
    const { container } = mount(services);
    const canvas = container.querySelector('canvas')!;
    expect(canvas.dataset.speed).toBe('1');
    act(() => services.sync.setConnection('reconnecting'));
    expect(canvas.dataset.speed).toBe('0.3');
    act(() => services.sync.setConnection('online'));
    expect(canvas.dataset.speed).toBe('1');
  });

  it('emits one wave when Live returns after a reconnect, and none for a first connect', () => {
    const events: FieldEvent[] = [];
    const off = subscribeField((e) => events.push(e));
    const services = makeServices();
    mount(services);
    act(() => services.sync.setConnection('online'));
    expect(events).toHaveLength(0);
    act(() => services.sync.setConnection('offline'));
    act(() => services.sync.setConnection('online'));
    expect(events.filter((e) => e.kind === 'wave')).toHaveLength(1);
    off();
  });
});

describe('fieldBus', () => {
  it('delivers ripples and waves, rate limited per device', () => {
    const events: FieldEvent[] = [];
    const off = subscribeField((e) => events.push(e));
    expect(emitRipple({ x: 1, y: 2, tone: 'ok', key: 'd1' })).toBe(true);
    expect(emitRipple({ x: 1, y: 2, tone: 'ok', key: 'd1' })).toBe(false);
    expect(emitWave('info')).toBe(true);
    expect(events.map((e) => e.kind)).toEqual(['ripple', 'wave']);
    off();
  });
});
