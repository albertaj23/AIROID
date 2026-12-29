// The effects primitives (design §20): reduced motion, ripple lifecycle, NavButton semantics and
// the warp controller's rules.
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BorderBeam } from '../../src/components/ui/BorderBeam';
import { NavButton } from '../../src/components/ui/NavButton';
import { RippleLink } from '../../src/components/ui/RippleLink';
import { RippleRings } from '../../src/components/ui/RippleRings';
import { attachRipple, delegateRipples, RIPPLE_FALLBACK_MS } from '../../src/components/ui/ripple';
import { beamsFor } from '../../src/components/ui/warpBeams';
import { WarpBurst } from '../../src/components/ui/WarpBurst';
import {
  ACTIVITY_GAP_MS,
  ACTIVITY_MS,
  DRAG_ATTR,
  resetWarpThrottle,
  useWarpBurst,
  WARP_FADE_MS,
} from '../../src/components/ui/useWarpBurst';
import { ThemeProvider } from '../../src/lib/theme';
import { CALM_FIELD_KEY, MOTION_KEY } from '../../src/lib/themeCore';

function full() {
  localStorage.setItem(MOTION_KEY, 'full');
}
const themed = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  resetWarpThrottle();
});
afterEach(() => {
  setHidden(false);
  document.documentElement.removeAttribute(DRAG_ATTR);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('NavButton (§20.3)', () => {
  it('[UI5-02] is a link named by its label alone, with decoration hidden', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<NavButton to="/next">All events</NavButton>} />
          <Route path="/next" element={<p>arrived</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'All events' });
    expect(link).toHaveAccessibleName('All events');
    expect(link).toHaveAttribute('href', '/next');
    expect(link.querySelector('.navbtn__over')).toHaveAttribute('aria-hidden', 'true');
    await user.click(link);
    expect(screen.getByText('arrived')).toBeInTheDocument();
  });

  it('[UI5-02] is a plain button without `to`', async () => {
    const onClick = vi.fn();
    render(<NavButton onClick={onClick}>Open</NavButton>);
    const button = screen.getByRole('button', { name: 'Open' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('ripple (§20.4)', () => {
  const fxIn = (el: Element) => el.querySelectorAll('.ripple-fx');

  it('[UI5-02] adds a clipped span per pointer press and removes it when the animation ends', () => {
    render(<button type="button">Press</button>);
    const el = screen.getByRole('button');
    const detach = attachRipple(el);
    fireEvent.pointerDown(el, { button: 0, clientX: 4, clientY: 4 });
    fireEvent.pointerDown(el, { button: 0, clientX: 5, clientY: 5 });
    expect(el.querySelectorAll('.ripple-clip')).toHaveLength(1);
    expect(fxIn(el)).toHaveLength(2);
    expect(el).toHaveAccessibleName('Press');
    fireEvent.animationEnd(fxIn(el)[0]!);
    expect(fxIn(el)).toHaveLength(1);
    fireEvent.animationEnd(fxIn(el)[0]!);
    expect(el.querySelector('.ripple-clip')).toBeNull();
    detach();
    fireEvent.pointerDown(el, { button: 0 });
    expect(fxIn(el)).toHaveLength(0);
  });

  it('[UI5-02] removes a ripple whose animation never ends, and ignores keys and right clicks', () => {
    vi.useFakeTimers();
    render(<button type="button">Press</button>);
    const el = screen.getByRole('button');
    attachRipple(el);
    fireEvent.keyDown(el, { key: 'Enter' });
    fireEvent.click(el);
    fireEvent.pointerDown(el, { button: 2 });
    expect(fxIn(el)).toHaveLength(0);
    fireEvent.pointerDown(el, { button: 0 });
    vi.advanceTimersByTime(RIPPLE_FALLBACK_MS);
    expect(fxIn(el)).toHaveLength(0);
  });

  it('[UI5-02] does nothing with reduced motion', () => {
    document.documentElement.classList.add('motion-reduced');
    render(<button type="button">Press</button>);
    const el = screen.getByRole('button');
    attachRipple(el);
    fireEvent.pointerDown(el, { button: 0 });
    expect(fxIn(el)).toHaveLength(0);
  });

  it('[UI5-02] the delegated listener covers .btn but not disabled ones', () => {
    render(
      <>
        <button type="button" className="btn">
          <span>Inner</span>
        </button>
        <button type="button" className="btn-primary" disabled>
          Off
        </button>
      </>,
    );
    const off = delegateRipples();
    fireEvent.pointerDown(screen.getByText('Inner'), { button: 0 });
    fireEvent.pointerDown(screen.getByText('Off'), { button: 0 });
    expect(document.querySelectorAll('.ripple-fx')).toHaveLength(1);
    off();
  });

  it('[UI5-02] RippleLink keeps client-side navigation', async () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<RippleLink to="/x">Porch light</RippleLink>} />
          <Route path="/x" element={<p>device page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Porch light' }));
    expect(screen.getByText('device page')).toBeInTheDocument();
  });
});

describe('BorderBeam and RippleRings', () => {
  it('[UI5-02] the beam moves only with motion on and offset-path support', () => {
    full();
    vi.stubGlobal('CSS', { supports: () => true });
    const { unmount } = render(<BorderBeam />, { wrapper: themed });
    expect(screen.getByTestId('border-beam')).not.toHaveAttribute('data-static');
    unmount();
    vi.stubGlobal('CSS', { supports: () => false });
    render(<BorderBeam />, { wrapper: themed });
    expect(screen.getByTestId('border-beam')).toHaveAttribute('data-static');
  });

  it('[UI5-02] the beam and the rings are static with reduced motion', () => {
    localStorage.setItem(MOTION_KEY, 'reduced');
    vi.stubGlobal('CSS', { supports: () => true });
    render(
      <>
        <BorderBeam />
        <RippleRings />
      </>,
      { wrapper: themed },
    );
    expect(screen.getByTestId('border-beam')).toHaveAttribute('data-static');
    expect(screen.getByTestId('ripple-rings')).toHaveAttribute('data-static');
  });

  it('[UI5-02] at most six rings, paused while the tab is hidden', () => {
    full();
    render(<RippleRings count={9} />, { wrapper: themed });
    const rings = screen.getByTestId('ripple-rings');
    expect(rings.querySelectorAll('.rings__ring')).toHaveLength(6);
    expect(rings).not.toHaveAttribute('data-paused');
    setHidden(true);
    expect(rings).toHaveAttribute('data-paused');
    setHidden(false);
    expect(rings).not.toHaveAttribute('data-paused');
  });
});

describe('warp burst (§20.2)', () => {
  function start(opts?: Parameters<typeof useWarpBurst>[0]) {
    vi.useFakeTimers();
    return renderHook(() => useWarpBurst(opts), { wrapper: themed });
  }
  const run = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it('[UI5-02] plays, fades and unmounts', () => {
    full();
    const { result } = start();
    act(() => result.current.play());
    run(200);
    expect(result.current.burst).toMatchObject({ leaving: false });
    run(ACTIVITY_MS);
    expect(result.current.burst).toMatchObject({ leaving: true });
    run(WARP_FADE_MS);
    expect(result.current.burst).toBeNull();
  });

  it('[UI5-02] plays at most once per 15 s', () => {
    full();
    const { result } = start();
    act(() => result.current.play());
    run(5000);
    act(() => result.current.play());
    run(200);
    expect(result.current.burst).toBeNull();
    run(ACTIVITY_GAP_MS);
    act(() => result.current.play());
    run(200);
    expect(result.current.burst).not.toBeNull();
  });

  it.each([
    ['reduced motion', () => localStorage.setItem(MOTION_KEY, 'reduced')],
    [
      'the calm field',
      () => {
        full();
        localStorage.setItem(CALM_FIELD_KEY, 'true');
      },
    ],
    [
      'a drag',
      () => {
        full();
        document.documentElement.setAttribute(DRAG_ATTR, '');
      },
    ],
  ])('[UI5-02] never plays with %s', (_name, setup) => {
    setup();
    const { result } = start();
    act(() => result.current.play());
    run(500);
    expect(result.current.burst).toBeNull();
  });

  it('[UI5-02] never plays in a hidden tab and ends when the tab hides', () => {
    full();
    const { result } = start();
    setHidden(true);
    act(() => result.current.play());
    run(500);
    expect(result.current.burst).toBeNull();
    setHidden(false);
    act(() => result.current.play());
    run(200);
    expect(result.current.burst).not.toBeNull();
    setHidden(true);
    expect(result.current.burst).toBeNull();
  });

  it('[UI5-02] waits for skeletons to go', () => {
    full();
    const skeleton = document.body.appendChild(document.createElement('div'));
    skeleton.className = 'skeleton';
    const { result } = start();
    act(() => result.current.play());
    run(1000);
    expect(result.current.burst).toBeNull();
    skeleton.remove();
    run(200);
    expect(result.current.burst).not.toBeNull();
  });

  it('[UI5-02] the layer is decorative, with at most three deterministic beams per side', () => {
    render(<WarpBurst burst={{ id: 1, leaving: false }} variant="page" />);
    const layer = screen.getByTestId('warp-page');
    expect(layer).toHaveAttribute('aria-hidden', 'true');
    expect(layer.querySelectorAll('.warp__beam')).toHaveLength(12);
    expect(beamsFor(1, 9, 5)).toEqual(beamsFor(1, 9, 5));
    expect(beamsFor(0, 9, 5)).toHaveLength(3);
  });
});
