/** UI8-01: SmoothScroll creates Lenis only when motion is allowed, and follows the toggle. */
import { act, render, waitFor } from '@testing-library/react';
import { createElement, useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SmoothScroll } from '../../src/components/shell/SmoothScroll';
import { ThemeProvider } from '../../src/lib/theme';
import { MOTION_KEY, useTheme, type ThemeValue } from '../../src/lib/themeCore';

const lenis = vi.hoisted(() => ({
  imported: 0,
  made: [] as { options: Record<string, unknown>; destroyed: boolean }[],
}));

vi.mock('lenis', () => {
  lenis.imported += 1;
  return {
    default: class {
      record;
      constructor(options: Record<string, unknown>) {
        this.record = { options, destroyed: false };
        lenis.made.push(this.record);
      }
      destroy() {
        this.record.destroyed = true;
      }
      scrollTo() {}
      reset() {}
      stop() {}
      start() {}
    },
  };
});

let theme: ThemeValue;
function Probe() {
  const value = useTheme();
  useEffect(() => {
    theme = value;
  });
  return null;
}
const mount = () =>
  render(
    createElement(ThemeProvider, {
      children: [createElement(SmoothScroll, { key: 's' }), createElement(Probe, { key: 'p' })],
    }),
  );

describe('SmoothScroll (UI8-01)', () => {
  beforeEach(() => {
    localStorage.clear();
    lenis.made.length = 0;
  });

  it('[NFR-PERF] never imports Lenis under the OS reduced-motion setting', async () => {
    mount();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(lenis.imported).toBe(0);
  });

  it('[NFR-PERF] creates and destroys Lenis as the in-app Motion preference changes', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    const view = mount();
    await waitFor(() => expect(lenis.made).toHaveLength(1));
    expect(lenis.made[0]!.options).toMatchObject({ lerp: 0.1, allowNestedScroll: true });
    act(() => theme.setMotion('reduced'));
    expect(lenis.made[0]!.destroyed).toBe(true);
    act(() => theme.setMotion('full'));
    await waitFor(() => expect(lenis.made).toHaveLength(2));
    view.unmount();
    expect(lenis.made[1]!.destroyed).toBe(true);
  });
});
