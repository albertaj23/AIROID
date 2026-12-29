import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PulseLayer } from '../../src/components/ambient/PulseLayer';
import { makePulse, pointAt, pulseDuration } from '../../src/components/overview/pulseMath';
import { findPulseTarget, pulseBus } from '../../src/components/ambient/pulseBus';
import { ThemeCtx } from '../../src/lib/themeCore';
import { createElement, type ReactNode } from 'react';

const rect = (x: number, y: number, w = 20, h = 20) =>
  ({
    x,
    y,
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
    width: w,
    height: h,
    toJSON: () => ({}),
  }) as DOMRect;

const themed = (reduced: boolean, children: ReactNode) =>
  createElement(
    ThemeCtx.Provider,
    {
      value: {
        theme: 'dark',
        themeName: 'night',
        toggle: () => undefined,
        setTheme: () => undefined,
        motion: reduced ? 'reduced' : 'full',
        setMotion: () => undefined,
        reduced,
        calmField: false,
        setCalmField: () => undefined,
      },
    },
    children,
  );

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('Pulse maths (UI2-06, design 7.4)', () => {
  it('[UI2-06] travels 450 ms + distance / 4, at most 700 ms', () => {
    expect(pulseDuration(0)).toBe(450);
    expect(pulseDuration(400)).toBe(550);
    expect(pulseDuration(5000)).toBe(700);
  });

  it('[UI2-06] curves through a control point 30% of the distance above the midpoint', () => {
    const p = makePulse('c', rect(0, 100, 0, 0), rect(300, 100, 0, 0));
    expect(p.dist).toBe(300);
    expect(p.c).toEqual({ x: 150, y: 100 - 90 });
    expect(pointAt(p, 0)).toEqual({ x: 0, y: 100 });
    expect(pointAt(p, 1)).toEqual({ x: 300, y: 100 });
    expect(pointAt(p, 0.5).y).toBeLessThan(100); // it arcs upwards
  });
});

describe('PulseLayer (UI2-06)', () => {
  it('[UI2-06] is a click-through, aria-hidden overlay', () => {
    const { container } = render(themed(false, createElement(PulseLayer)));
    const svg = container.querySelector('svg.pulse')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });

  it('[UI2-06] send draws the path and the dot; success draws nothing more and the Pulse ends', async () => {
    const { container } = render(themed(false, createElement(PulseLayer)));
    act(() => pulseBus.send({ from: rect(0, 0), to: rect(300, 0), commandId: 'c1' }));
    const g = container.querySelector('[data-pulse="c1"]')!;
    expect(g).toBeInTheDocument();
    expect(g.querySelector('[data-pulse-path]')!.getAttribute('d')).toMatch(/^M 10 10 Q 160 /);
    expect(g.querySelector('[data-pulse-dot]')).toBeInTheDocument();
    act(() => pulseBus.resolve('c1', 'ok'));
    // Arrival shows nothing extra (no return dot), then the Pulse is removed.
    await waitFor(() => expect(container.querySelector('[data-pulse="c1"]')).toBeNull());
    expect(container.querySelector('[data-pulse-return]')).toBeNull();
  });

  it('[UI2-06] a failed command sends a rose dot back along the path', async () => {
    const { container } = render(themed(false, createElement(PulseLayer)));
    act(() => pulseBus.send({ from: rect(0, 0), to: rect(200, 80), commandId: 'c2' }));
    act(() => pulseBus.resolve('c2', 'fail'));
    await waitFor(() => expect(container.querySelector('[data-pulse-return]')).not.toBeNull());
    expect(container.querySelector('[data-pulse="c2"]')).toHaveAttribute(
      'data-pulse-phase',
      'back',
    );
    await waitFor(() => expect(container.querySelector('[data-pulse="c2"]')).toBeNull());
  });

  it('[UI2-06] a failure that arrives after the dot has landed still returns', async () => {
    const { container } = render(themed(false, createElement(PulseLayer)));
    act(() => pulseBus.send({ from: rect(0, 0), to: rect(40, 0), commandId: 'c3' }));
    await waitFor(() =>
      expect(container.querySelector('[data-pulse="c3"]')).toHaveAttribute(
        'data-pulse-phase',
        'waiting',
      ),
    );
    act(() => pulseBus.resolve('c3', 'fail'));
    await waitFor(() => expect(container.querySelector('[data-pulse-return]')).not.toBeNull());
  });

  it('[UI2-06] reduced motion draws no Pulse at all', () => {
    const { container } = render(themed(true, createElement(PulseLayer)));
    act(() => pulseBus.send({ from: rect(0, 0), to: rect(300, 0), commandId: 'c4' }));
    act(() => pulseBus.resolve('c4', 'fail'));
    expect(container.querySelector('[data-pulse]')).toBeNull();
  });
});

describe('pulseBus targets (UI2-06)', () => {
  const place = (html: string) => {
    document.body.innerHTML = html;
  };

  it('[UI2-06] missing anchors are handled: no target means no Pulse, no Iris means the corner', () => {
    const seen: unknown[] = [];
    const off = pulseBus.subscribe((e) => seen.push(e));
    place('<div></div>');
    expect(pulseBus.sendToDevice('dev_x', 'k1')).toBe(false);
    expect(seen).toEqual([]);

    place('<svg data-object-id="dev_x"></svg>');
    const obj = document.querySelector('svg')!;
    obj.getBoundingClientRect = () => rect(300, 200, 40, 40);
    expect(pulseBus.sendToDevice('dev_x', 'k2')).toBe(true);
    const e = seen[0] as { kind: string; from: DOMRect; to: DOMRect; commandId: string };
    expect(e).toMatchObject({ kind: 'send', commandId: 'k2' });
    expect(e.from.left).toBe(40); // no Iris on screen: the top-left corner
    expect(e.to.left).toBe(300);
    off();
  });

  it('[UI2-06] starts at the Iris and prefers the Object, then the Dock chip', () => {
    place(
      '<div data-iris-anchor></div><svg data-object-id="dev_y"></svg><button data-dock-chip="dev_y"></button>',
    );
    const [iris, obj, chip] = [
      document.querySelector('[data-iris-anchor]')!,
      document.querySelector('svg')!,
      document.querySelector('button')!,
    ];
    iris.getBoundingClientRect = () => rect(10, 10, 30, 30);
    obj.getBoundingClientRect = () => rect(400, 300, 100, 100);
    chip.getBoundingClientRect = () => rect(100, 70, 44, 44);
    expect(findPulseTarget('dev_y')!.left).toBe(400);
    // Off screen (scrolled away): the Dock chip is the target.
    obj.getBoundingClientRect = () => rect(400, -900, 100, 100);
    expect(findPulseTarget('dev_y')!.left).toBe(100);
    // Neither on screen: skipped.
    chip.getBoundingClientRect = () => rect(0, 0, 0, 0);
    expect(findPulseTarget('dev_y')).toBeUndefined();
  });
});
