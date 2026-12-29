import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe as suite, expect, it, vi } from 'vitest';
import type { UiDevice } from '../../src/api/tolerant';
import { describe } from '../../src/components/objects/describe';
import { DeviceObject } from '../../src/components/objects/DeviceObject';
import {
  sampleDevice,
  type SampleType,
  type State,
} from '../../src/components/objects/sampleDevices';
import { SIZE_PX, type ObjectSize } from '../../src/components/objects/types';

// Anime.js is replaced by a recorder (jsdom has no animation frames): the tests check when a
// tween is requested, and finish it by hand.
const calls: { target: unknown; params: Record<string, unknown> }[] = [];
vi.mock('animejs', () => ({
  animate: (target: unknown, params: Record<string, unknown>) => {
    calls.push({ target, params });
    return { pause: () => undefined, complete: () => undefined };
  },
  stagger: () => 0,
  utils: { random: () => 0 },
  createScope: () => ({ execute: (f: () => unknown) => f(), revert: () => undefined }),
}));

/** The setup file makes every query report reduced motion; these tests choose. */
function setReduced(on: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? on : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

type IOCallback = (entries: { isIntersecting: boolean }[]) => void;
const observers: IOCallback[] = [];
function installIO() {
  class FakeIO {
    constructor(cb: IOCallback) {
      observers.push(cb);
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  vi.stubGlobal('IntersectionObserver', FakeIO);
}
const setVisible = (v: boolean) =>
  act(() => {
    observers.forEach((cb) => cb([{ isIntersecting: v }]));
  });

beforeEach(() => {
  calls.length = 0;
  observers.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const ON: Record<SampleType, State> = {
  light: { power: true, brightness: 60, color_temp: 3000 },
  plug: { power: true, power_w: 1180 },
  thermostat: { target_c: 21, current_c: 19, mode: 'heat' },
  sensor: { temperature_c: 21.4, humidity_pct: 45 },
  speaker: { power: true, volume: 40, muted: false },
  generic: { level: 62, label: 'door' },
};
const OFF: Record<SampleType, State> = {
  light: { power: false, brightness: 60, color_temp: 3000 },
  plug: { power: false, power_w: 0 },
  thermostat: { target_c: 21, current_c: 19, mode: 'off' },
  sensor: { temperature_c: -3, humidity_pct: 90 },
  speaker: { power: false, volume: 40, muted: false },
  generic: { level: 0, label: 'idle' },
};
const DESIRED: Record<SampleType, State> = {
  light: { brightness: 90 },
  plug: { power: false },
  thermostat: { target_c: 23 },
  sensor: { temperature_c: 22 },
  speaker: { volume: 90 },
  generic: { level: 80 },
};
const TYPES = Object.keys(ON) as SampleType[];
const SIZES: ObjectSize[] = ['dock', 'card', 'stage', 'focus'];

const STATES: [string, (t: SampleType) => UiDevice][] = [
  ['on', (t) => sampleDevice(t, 'a', ON[t])],
  ['off', (t) => sampleDevice(t, 'a', OFF[t])],
  ['offline', (t) => sampleDevice(t, 'a', ON[t], 'offline')],
  ['unknown', (t) => sampleDevice(t, 'a', ON[t], 'unknown')],
  ['pending', (t) => sampleDevice(t, 'a', ON[t], 'online', DESIRED[t])],
];

suite('every Object renders every state at every size', () => {
  for (const type of TYPES) {
    for (const [state, make] of STATES) {
      for (const size of SIZES) {
        it(`${type} / ${state} / ${size}`, () => {
          const device = make(type);
          const { container } = render(<DeviceObject device={device} size={size} />);
          const img = screen.getByRole('img');
          expect(img.tagName.toLowerCase()).toBe('svg');
          expect(img).toHaveAccessibleName(describe(device));
          expect(img).toHaveAttribute('data-object-id', device.id);
          expect(img).toHaveAttribute('viewBox', '0 0 120 120');
          expect(img).toHaveAttribute('width', String(SIZE_PX[size]));
          expect(img).toHaveAttribute('data-status', device.status);
          if (state === 'pending') {
            expect(img).toHaveAccessibleName(/sending$/);
            // A sensor has nothing writable, so there is no desired look to draw as a ghost.
            if (type !== 'sensor') expect(container.querySelector('.obj__ghost')).not.toBeNull();
            if (size === 'dock') expect(img).not.toHaveTextContent('Sending');
            else expect(img).toHaveTextContent('Sending…');
          } else {
            expect(container.querySelector('.obj__ghost')).toBeNull();
          }
          if (state === 'unknown') expect(container.querySelector('.obj__unknown')).not.toBeNull();
          // Offline and unknown never draw light, glow or waves.
          if (state === 'offline' || state === 'unknown') {
            expect(container.querySelector('[data-testid="light-cone"]')).toBeNull();
            expect(container.querySelectorAll('[data-testid="speaker-wave"]')).toHaveLength(0);
            expect(img).not.toHaveAttribute('data-loop', 'running');
          }
        });
      }
    }
  }
});

suite('state to drawing', () => {
  it('light cone follows brightness; off draws none', () => {
    const { container, rerender } = render(
      <DeviceObject device={sampleDevice('light', 'a', ON.light)} />,
    );
    expect(container.querySelector('[data-testid="light-cone"]')).toHaveAttribute(
      'opacity',
      String(0.6 * 0.9),
    );
    rerender(<DeviceObject device={sampleDevice('light', 'a', OFF.light)} />);
    expect(container.querySelector('[data-testid="light-cone"]')).toBeNull();
  });
  it('plug shows watts and a flow line only while on and drawing', () => {
    const { container, rerender } = render(
      <DeviceObject device={sampleDevice('plug', 'a', ON.plug)} />,
    );
    expect(screen.getByText('1,180 W')).toBeInTheDocument();
    expect(container.querySelector('[data-testid="plug-flow"]')).not.toBeNull();
    rerender(<DeviceObject device={sampleDevice('plug', 'a', { power: true, power_w: 0 })} />);
    expect(container.querySelector('[data-testid="plug-flow"]')).toBeNull();
    const base = sampleDevice('plug', 'a', ON.plug);
    rerender(
      <DeviceObject
        device={{ ...base, capabilities: base.capabilities.filter((c) => c.name !== 'power_w') }}
      />,
    );
    expect(container.querySelector('[data-testid="plug-flow"]')).toBeNull();
    expect(screen.queryByTestId('plug-watts')).toBeNull();
  });
  it('speaker draws 1 to 3 waves, a slash when muted, none when off', () => {
    const waves = (s: State) => {
      const { container, unmount } = render(
        <DeviceObject device={sampleDevice('speaker', 'a', s)} />,
      );
      const n = container.querySelectorAll('[data-testid="speaker-wave"]').length;
      const slash = container.querySelector('[data-testid="speaker-mute-slash"]') !== null;
      unmount();
      return { n, slash };
    };
    expect(waves({ power: true, volume: 20, muted: false })).toEqual({ n: 1, slash: false });
    expect(waves({ power: true, volume: 50, muted: false })).toEqual({ n: 2, slash: false });
    expect(waves({ power: true, volume: 90, muted: false })).toEqual({ n: 3, slash: false });
    expect(waves({ power: true, volume: 90, muted: true })).toEqual({ n: 0, slash: true });
    expect(waves({ power: false, volume: 90, muted: false })).toEqual({ n: 0, slash: false });
  });
  it('thermostat and sensor show their readouts', () => {
    render(<DeviceObject device={sampleDevice('thermostat', 'a', ON.thermostat)} size="stage" />);
    expect(screen.getByRole('img')).toHaveTextContent('21');
    expect(screen.getByRole('img')).toHaveTextContent('now 19°');
    expect(screen.getByRole('img')).toHaveTextContent('heat');
  });
  it('sensor rings are the real fractions', () => {
    render(
      <DeviceObject
        device={sampleDevice('sensor', 'a', { temperature_c: 15, humidity_pct: 50 })}
      />,
    );
    const inner = screen.getByTestId('ring-inner').getAttribute('stroke-dasharray')!;
    const outer = screen.getByTestId('ring-outer').getAttribute('stroke-dasharray')!;
    const frac = (s: string) => Number(s.split(' ')[0]) / Number(s.split(' ')[1]);
    expect(frac(inner)).toBeCloseTo(0.5);
    expect(frac(outer)).toBeCloseTo(0.5);
  });
});

suite('forward compatibility', () => {
  it('an unknown device type renders the Generic module', () => {
    const door = {
      ...sampleDevice('generic', 'd', { level: 3, label: 'ajar' }),
      type: 'door',
    } as unknown as UiDevice;
    render(<DeviceObject device={door} />);
    expect(screen.getByRole('img')).toBeInTheDocument();
    expect(screen.getByTestId('generic-led')).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveTextContent('level');
  });
  it('generic shows at most two readouts and ignores unsupported capabilities', () => {
    const base = sampleDevice('generic', 'd', { level: 3, label: 'ajar', extra: 5 });
    const device = {
      ...base,
      capabilities: [
        { type: 'unsupported', name: 'extra', writable: false, originalType: 'action' },
        ...base.capabilities,
        { name: 'third', type: 'boolean', writable: false },
      ],
    } as UiDevice;
    render(<DeviceObject device={device} />);
    const text = screen.getByRole('img').textContent!;
    expect(text).toContain('level');
    expect(text).toContain('label');
    expect(text).not.toContain('extra');
  });
});

suite('value tweens', () => {
  it('does not tween on first render, and starts one on a later change', () => {
    setReduced(false);
    const { rerender } = render(<DeviceObject device={sampleDevice('light', 'a', ON.light)} />);
    expect(calls).toHaveLength(0);
    rerender(<DeviceObject device={sampleDevice('light', 'a', { ...ON.light, brightness: 90 })} />);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.target).toEqual({ v: 60 });
    expect(calls[0]!.params).toMatchObject({ v: 90, duration: 420 });
    // finishing the tween leaves the Object on the real value
    act(() => (calls[0]!.params.onComplete as () => void)());
    expect(screen.getByRole('img')).toHaveAccessibleName(/brightness 90 percent/);
  });
  it('an unchanged re-render does not tween', () => {
    setReduced(false);
    const d = sampleDevice('thermostat', 'a', ON.thermostat);
    const { rerender } = render(<DeviceObject device={d} />);
    rerender(<DeviceObject device={sampleDevice('thermostat', 'a', ON.thermostat)} size="stage" />);
    expect(calls).toHaveLength(0);
  });
  it('jumps straight to the new value under reduced motion', () => {
    setReduced(true);
    const { container, rerender } = render(
      <DeviceObject device={sampleDevice('light', 'a', ON.light)} />,
    );
    rerender(<DeviceObject device={sampleDevice('light', 'a', { ...ON.light, brightness: 90 })} />);
    expect(calls).toHaveLength(0);
    expect(container.querySelector('[data-testid="light-cone"]')).toHaveAttribute(
      'opacity',
      String(0.9 * 0.9),
    );
  });
  it('sensor: one shimmer per new reading, not on first render', () => {
    setReduced(false);
    const { rerender } = render(<DeviceObject device={sampleDevice('sensor', 'a', ON.sensor)} />);
    expect(calls).toHaveLength(0);
    rerender(
      <DeviceObject
        device={sampleDevice('sensor', 'a', { temperature_c: 22.4, humidity_pct: 45 })}
      />,
    );
    expect(calls.filter((c) => c.params.duration === 900)).toHaveLength(1);
  });
});

suite('loops are gated by visibility, tab and motion preference', () => {
  it('speaker waves run only while visible and motion is allowed', () => {
    setReduced(false);
    installIO();
    render(<DeviceObject device={sampleDevice('speaker', 'a', ON.speaker)} />);
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('data-loop', 'idle'); // observer has not reported yet
    setVisible(true);
    expect(img).toHaveAttribute('data-loop', 'running');
    setVisible(false);
    expect(img).toHaveAttribute('data-loop', 'idle');
  });
  it('stays idle when the tab is hidden', () => {
    setReduced(false);
    installIO();
    render(<DeviceObject device={sampleDevice('plug', 'a', ON.plug)} />);
    setVisible(true);
    expect(screen.getByRole('img')).toHaveAttribute('data-loop', 'running');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByRole('img')).toHaveAttribute('data-loop', 'idle');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
  it('never starts under reduced motion, even when visible', () => {
    setReduced(true);
    installIO();
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    render(<DeviceObject device={sampleDevice('speaker', 'a', ON.speaker)} />);
    setVisible(true);
    expect(screen.getByRole('img')).toHaveAttribute('data-loop', 'idle');
    expect(raf).not.toHaveBeenCalled();
    raf.mockRestore();
  });
  it('offline devices and idle plugs have no loop at all', () => {
    setReduced(false);
    installIO();
    const { rerender } = render(
      <DeviceObject device={sampleDevice('speaker', 'a', ON.speaker, 'offline')} />,
    );
    setVisible(true);
    expect(screen.getByRole('img')).not.toHaveAttribute('data-loop');
    rerender(<DeviceObject device={sampleDevice('plug', 'a', { power: true, power_w: 0 })} />);
    expect(screen.getByRole('img')).not.toHaveAttribute('data-loop');
  });
  it('only runs the frame loop while running', () => {
    setReduced(false);
    installIO();
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    render(<DeviceObject device={sampleDevice('speaker', 'a', ON.speaker)} />);
    expect(raf).not.toHaveBeenCalled();
    setVisible(true);
    expect(raf).toHaveBeenCalled();
    raf.mockRestore();
  });
});

suite('direct manipulation', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 120,
      bottom: 120,
      width: 120,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });
  afterEach(() => vi.restoreAllMocks());

  const down = (el: Element, x: number, y: number) =>
    fireEvent.pointerDown(el, { clientX: x, clientY: y, pointerId: 1, button: 0 });
  const move = (el: Element, x: number, y: number) =>
    fireEvent.pointerMove(el, { clientX: x, clientY: y, pointerId: 1 });
  const up = (el: Element) => fireEvent.pointerUp(el, { pointerId: 1 });

  it('light: vertical drag sends brightness once, on release', () => {
    const onCommand = vi.fn();
    render(
      <DeviceObject
        device={sampleDevice('light', 'a', ON.light)}
        interactive
        onCommand={onCommand}
        size="focus"
      />,
    );
    const img = screen.getByRole('img');
    down(img, 60, 100);
    move(img, 60, 60);
    move(img, 60, 20);
    expect(onCommand).not.toHaveBeenCalled();
    expect(img).toHaveAttribute('data-pending', 'true'); // draft is drawn as the ghost
    up(img);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('brightness', 100);
  });

  it('thermostat: dragging on the dial sends target_c once, snapped to the step', () => {
    const onCommand = vi.fn();
    render(
      <DeviceObject
        device={sampleDevice('thermostat', 'a', ON.thermostat)}
        interactive
        onCommand={onCommand}
      />,
    );
    const img = screen.getByRole('img');
    down(img, 60, 110);
    move(img, 60, 10); // straight up = 17.5 C
    up(img);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('target_c', 17.5);
  });

  it('speaker: dragging the waves sets volume; tapping the cone toggles mute', () => {
    const onCommand = vi.fn();
    const { container } = render(
      <DeviceObject
        device={sampleDevice('speaker', 'a', ON.speaker)}
        interactive
        onCommand={onCommand}
      />,
    );
    const img = screen.getByRole('img');
    const waves = container.querySelector('[data-zone="waves"] rect')!;
    down(waves, 75, 60);
    move(waves, 112, 60);
    up(waves);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('volume', 100);

    onCommand.mockClear();
    const cone = container.querySelector('[data-zone="cone"] circle')!;
    down(cone, 41, 72);
    up(cone);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('muted', true);
    expect(img).toBeInTheDocument();
  });

  it('plug: tapping the socket toggles power', () => {
    const onCommand = vi.fn();
    const { container } = render(
      <DeviceObject
        device={sampleDevice('plug', 'a', ON.plug)}
        interactive
        onCommand={onCommand}
      />,
    );
    const socket = container.querySelector('[data-zone="socket"] rect')!;
    down(socket, 60, 40);
    up(socket);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('power', false);
  });

  it('keyboard: arrows adjust on release with the capability step; Enter and Space toggle power', async () => {
    const user = userEvent.setup();
    const onCommand = vi.fn();
    render(
      <DeviceObject
        device={sampleDevice('light', 'a', ON.light)}
        interactive
        onCommand={onCommand}
      />,
    );
    const img = screen.getByRole('img');
    img.focus();
    expect(img).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenLastCalledWith('brightness', 61);
    await user.keyboard('{ArrowDown}');
    expect(onCommand).toHaveBeenLastCalledWith('brightness', 59);
    await user.keyboard('{Enter}');
    expect(onCommand).toHaveBeenLastCalledWith('power', false);
    await user.keyboard(' ');
    expect(onCommand).toHaveBeenLastCalledWith('power', false);
    expect(onCommand).toHaveBeenCalledTimes(4);
  });

  it('keyboard: a held arrow key sends once, when released', () => {
    const onCommand = vi.fn();
    render(
      <DeviceObject
        device={sampleDevice('thermostat', 'a', ON.thermostat)}
        interactive
        onCommand={onCommand}
      />,
    );
    const img = screen.getByRole('img');
    img.focus();
    for (let i = 0; i < 4; i++) fireEvent.keyDown(img, { key: 'ArrowUp', repeat: i > 0 });
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.keyUp(img, { key: 'ArrowUp' });
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('target_c', 23); // 21 + 4 x 0.5
  });

  it('is inert when not interactive, offline, or the capability is read-only', () => {
    const onCommand = vi.fn();
    const { rerender } = render(
      <DeviceObject device={sampleDevice('light', 'a', ON.light)} onCommand={onCommand} />,
    );
    let img = screen.getByRole('img');
    expect(img).not.toHaveAttribute('tabindex');
    down(img, 60, 100);
    move(img, 60, 20);
    up(img);
    fireEvent.keyDown(img, { key: 'Enter' });
    rerender(
      <DeviceObject
        device={sampleDevice('light', 'a', ON.light, 'offline')}
        interactive
        onCommand={onCommand}
      />,
    );
    img = screen.getByRole('img');
    expect(img).not.toHaveAttribute('tabindex');
    down(img, 60, 100);
    move(img, 60, 20);
    up(img);
    rerender(
      <DeviceObject
        device={sampleDevice('sensor', 'a', ON.sensor)}
        interactive
        onCommand={onCommand}
      />,
    );
    img = screen.getByRole('img');
    down(img, 60, 100);
    move(img, 60, 20);
    up(img);
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('a cancelled drag sends nothing', () => {
    const onCommand = vi.fn();
    render(
      <DeviceObject
        device={sampleDevice('light', 'a', ON.light)}
        interactive
        onCommand={onCommand}
      />,
    );
    const img = screen.getByRole('img');
    down(img, 60, 100);
    move(img, 60, 20);
    fireEvent.pointerCancel(img, { pointerId: 1 });
    up(img);
    expect(onCommand).not.toHaveBeenCalled();
  });
});
