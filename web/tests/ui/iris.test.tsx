import type * as AnimeJs from 'animejs';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const animateSpy = vi.hoisted(() => vi.fn());
vi.mock('animejs', async () => {
  const actual = await vi.importActual<typeof AnimeJs>('animejs');
  return {
    ...actual,
    animate: (...a: Parameters<typeof actual.animate>) => {
      animateSpy(...a);
      return actual.animate(...a);
    },
  };
});

import { Wordmark } from '../../src/components/brand/Wordmark';
import { Iris, type IrisSize } from '../../src/components/brand/Iris';
import { IrisProvider, usePasswordPrivacy } from '../../src/components/brand/IrisContext';
import { PasswordFields } from '../../src/components/PasswordFields';
import { ThemeProvider } from '../../src/lib/theme';
import { MOTION_KEY } from '../../src/lib/themeCore';

const online = { sync: 'online' as const, onlineCount: 4 };

function Field() {
  const p = usePasswordPrivacy();
  const ref = useRef<HTMLInputElement>(null);
  return <input aria-label="secret" type="password" ref={ref} {...p} />;
}

beforeEach(() => {
  animateSpy.mockClear();
  localStorage.clear();
});

describe('Iris (UI2-03)', () => {
  it.each([
    ['xl', 160],
    ['lg', 96],
    ['md', 40],
    ['sm', 28],
  ] as [IrisSize, number][])('renders at size %s with its class and anchor', (size) => {
    const { container } = render(<Iris size={size} data={online} />);
    const root = container.querySelector('[data-iris-anchor]');
    expect(root).toHaveClass(`iris--${size}`);
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 64 64');
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows one satellite per online device (max 12), none at xl', () => {
    const { container, rerender } = render(
      <Iris size="lg" data={{ sync: 'online', onlineCount: 5 }} />,
    );
    expect(container.querySelectorAll('.iris__sat')).toHaveLength(5);
    rerender(<Iris size="lg" data={{ sync: 'online', onlineCount: 30 }} />);
    expect(container.querySelectorAll('.iris__sat')).toHaveLength(12);
    rerender(<Iris size="xl" data={{ sync: 'online', onlineCount: 5 }} />);
    expect(container.querySelectorAll('.iris__sat')).toHaveLength(0);
  });

  it('colours satellites by device category', () => {
    const { container } = render(
      <Iris
        size="lg"
        data={{ sync: 'online', onlineCount: 2, categories: ['light', 'speaker'] }}
      />,
    );
    expect(container.querySelector('.iris__sat--light')).not.toBeNull();
    expect(container.querySelector('.iris__sat--speaker')).not.toBeNull();
  });

  it('reflects the sync state on the ring', () => {
    const { container } = render(
      <Iris size="md" data={{ sync: 'reconnecting', onlineCount: 2 }} />,
    );
    expect(container.querySelector('[data-iris-ring]')).toHaveAttribute(
      'data-iris-ring',
      'saffron',
    );
  });

  it('the button is labelled and calls onActivate', async () => {
    const onActivate = vi.fn();
    render(<Iris size="md" data={online} onActivate={onActivate} />);
    const btn = screen.getByRole('button', { name: 'AIROID — open command palette (⌘K)' });
    await userEvent.setup().click(btn);
    btn.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('is not a button when not interactive', () => {
    render(<Iris size="md" interactive={false} data={online} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the wordmark is readable text, not an image', () => {
    render(<Iris size="lg" data={online} />);
    expect(screen.getByText('AIROID')).toBeInTheDocument();
    expect(document.querySelectorAll('.wordmark__i')).toHaveLength(2);
    expect(document.querySelector('img')).toBeNull();
  });

  it('[UI2-09] the thin I weight is size-aware: 300 from 40 px, 450 below', () => {
    const { rerender } = render(<Wordmark px={28} />);
    expect(document.querySelector('.wordmark')).toHaveAttribute('data-weight', 'regular');
    rerender(<Wordmark px={40} />);
    expect(document.querySelector('.wordmark')).toHaveAttribute('data-weight', 'thin');
    rerender(<Wordmark px={160} />);
    expect(document.querySelector('.wordmark')).toHaveAttribute('data-weight', 'thin');
  });

  it('no wordmark at sm by default', () => {
    const { container } = render(<Iris size="sm" data={online} />);
    expect(container.querySelector('.wordmark')).toBeNull();
  });

  it('password privacy closes the lids while a filled password field is focused, and reopens on blur', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <IrisProvider>
        <Iris size="lg" data={online} />
        <Field />
      </IrisProvider>,
    );
    const root = container.querySelector('[data-iris-anchor]')!;
    expect(root).toHaveAttribute('data-iris-lids', 'open');
    const input = screen.getByLabelText('secret');
    await user.click(input);
    expect(root).toHaveAttribute('data-iris-lids', 'open'); // focused but still empty
    await user.keyboard('hunter2');
    expect(root).toHaveAttribute('data-iris-lids', 'closed');
    await user.tab();
    expect(root).toHaveAttribute('data-iris-lids', 'open');
  });

  it('PasswordFields reports through the same hook', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <IrisProvider>
        <Iris size="lg" data={online} />
        <PasswordFields password="" confirm="" onPassword={() => {}} onConfirm={() => {}} />
      </IrisProvider>,
    );
    const root = container.querySelector('[data-iris-anchor]')!;
    await user.type(screen.getByLabelText('Password'), 'x');
    expect(root).toHaveAttribute('data-iris-lids', 'closed');
  });

  it('under reduced motion no animation is scheduled, yet lids still close', async () => {
    localStorage.setItem(MOTION_KEY, 'reduced');
    const user = userEvent.setup();
    const { container } = render(
      <ThemeProvider>
        <IrisProvider>
          <Iris size="lg" data={online} />
          <Field />
        </IrisProvider>
      </ThemeProvider>,
    );
    await user.type(screen.getByLabelText('secret'), 'abc');
    expect(container.querySelector('[data-iris-anchor]')).toHaveAttribute(
      'data-iris-lids',
      'closed',
    );
    await act(async () => {});
    expect(animateSpy).not.toHaveBeenCalled();
  });
});
