/** UI2-04: Orbit Rail, status capsule preferences, page transitions and the mobile dock. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAIL_PINNED_KEY } from '../../src/components/shell/railState';
import { CALM_FIELD_KEY, MOTION_KEY } from '../../src/lib/themeCore';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { renderApp } from './harness';

installMockApi();

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = '';
});
afterEach(() => {
  vi.restoreAllMocks();
});

function asMember() {
  server.use(
    http.get(api('/auth/me'), () =>
      HttpResponse.json({ ...fixture<object>('MeResponse.basic'), user: fixture('User.member') }),
    ),
  );
}

const rail = () => screen.findByRole('complementary', { name: 'Primary' });

describe('Orbit Rail (UI2-04)', () => {
  it('[UI2-04] lists the destinations in order, with the admin entries after Account', async () => {
    renderApp('/');
    const r = within(await rail());
    const names = r.getAllByRole('link').map((a) => a.getAttribute('aria-label') ?? a.textContent);
    expect(names).toEqual([
      'AIROID home',
      'Overview',
      'Devices',
      'Groups',
      'Activity',
      'Connect a phone',
      'Account',
      'Users',
      'User groups',
    ]);
    expect(r.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('[UI2-04] expands on keyboard focus-within and collapses on blur', async () => {
    renderApp('/');
    const aside = await rail();
    expect(aside).toHaveAttribute('data-expanded', 'false');
    act(() => within(aside).getByRole('link', { name: 'Groups' }).focus());
    await waitFor(() => expect(aside).toHaveAttribute('data-expanded', 'true'));
    act(() => screen.getByRole('button', { name: 'Search' }).focus());
    await waitFor(() => expect(aside).toHaveAttribute('data-expanded', 'false'));
  });

  it('[UI2-04] the pin button keeps it expanded and the choice persists', async () => {
    const first = renderApp('/');
    const aside = await rail();
    const pin = within(aside).getByRole('button', { name: 'Pin navigation open' });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    await first.user.click(pin);
    expect(aside).toHaveAttribute('data-expanded', 'true');
    expect(window.localStorage.getItem(RAIL_PINNED_KEY)).toBe('true');
    first.unmount();

    renderApp('/');
    const again = await rail();
    expect(again).toHaveAttribute('data-pinned', 'true');
    expect(again).toHaveAttribute('data-expanded', 'true');
    expect(within(again).getByRole('button', { name: 'Unpin navigation' })).toBeInTheDocument();
  });

  it('[UI2-04] blocked storage does not break pinning', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { user } = renderApp('/');
    const aside = await rail();
    await user.click(within(aside).getByRole('button', { name: 'Pin navigation open' }));
    expect(aside).toHaveAttribute('data-pinned', 'true');
  });

  it('[UI2-04][ADR-0008] Users and Invites are hidden for members', async () => {
    asMember();
    renderApp('/');
    const aside = await rail();
    await screen.findByRole('button', { name: 'sam' });
    expect(within(aside).getByRole('link', { name: 'Account' })).toBeInTheDocument();
    expect(within(aside).queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(within(aside).queryByRole('link', { name: 'Invites' })).not.toBeInTheDocument();
    expect(within(aside).queryByRole('navigation', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('[UI2-04] the brand slot is wrapped so the Iris can replace it in one line', async () => {
    renderApp('/');
    const aside = await rail();
    expect(aside.querySelector('[data-rail-brand] a.brand')).not.toBeNull();
  });
});

describe('Status capsule preferences (UI2-04)', () => {
  it('[UI2-04] Motion and Calm Field go through the hooks onto <html> and storage', async () => {
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Preferences' }));
    const panel = within(screen.getByRole('group', { name: 'Preferences' }));
    const motion = within(panel.getByRole('radiogroup', { name: 'Motion' }));

    await user.click(motion.getByRole('radio', { name: 'Reduced' }));
    expect(document.documentElement).toHaveClass('motion-reduced');
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('reduced');
    await user.click(motion.getByRole('radio', { name: 'Full' }));
    expect(document.documentElement).not.toHaveClass('motion-reduced');
    expect(motion.getByRole('radio', { name: 'Full' })).toHaveAttribute('aria-checked', 'true');

    const calm = panel.getByRole('switch', { name: 'Calm Field' });
    expect(calm).toHaveAttribute('aria-checked', 'false');
    await user.click(calm);
    expect(calm).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('calm-field');
    expect(window.localStorage.getItem(CALM_FIELD_KEY)).toBe('true');
    await user.click(calm);
    expect(document.documentElement).not.toHaveClass('calm-field');
  });

  it('[UI2-04] Night and Daylight set the class on <html>; Escape closes and returns focus', async () => {
    const { user } = renderApp('/');
    const trigger = await screen.findByRole('button', { name: 'Preferences' });
    await user.click(trigger);
    const theme = within(screen.getByRole('radiogroup', { name: 'Theme' }));
    await user.click(theme.getByRole('radio', { name: 'Daylight' }));
    expect(document.documentElement).toHaveClass('light');
    await user.click(theme.getByRole('radio', { name: 'Night' }));
    expect(document.documentElement).toHaveClass('dark');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Preferences' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('[UI2-04] the sync state opens the panel with Resync now; account and Sign out stay in reach', async () => {
    const { user } = renderApp('/');
    const header = within(
      (await screen.findByRole('button', { name: 'Search' })).closest('header')!,
    );
    await user.click(header.getByRole('button', { name: /^Hub connection:/ }));
    expect(screen.getByRole('button', { name: 'Resync now' })).toBeInTheDocument();
    await user.click(header.getByRole('button', { name: 'admin' }));
    expect(header.getByRole('menuitem', { name: 'Account' })).toHaveAttribute('href', '/account');
    expect(header.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });
});

describe('Page transitions (UI2-04)', () => {
  it('[UI2-04] under reduced motion a route change is an instant swap, with no transition wrapper', async () => {
    const { user } = renderApp('/');
    await screen.findByRole('heading', { name: 'Devices' });
    expect(document.querySelector('[data-route-transition]')).toBeNull();
    await user.click(within(await rail()).getByRole('link', { name: 'Activity' }));
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Devices' })).not.toBeInTheDocument();
  });

  it('[UI2-04] with Motion = Full the page sits in the transition wrapper and is never hidden', async () => {
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Preferences' }));
    await user.click(screen.getByRole('radio', { name: 'Full' }));
    await user.keyboard('{Escape}');
    const wrapper = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-route-transition]');
      if (!el) throw new Error('no wrapper');
      return el;
    });
    expect(wrapper.style.opacity).not.toBe('0');
    expect(within(wrapper).getByRole('heading', { name: 'Devices' })).toBeInTheDocument();
  });
});

describe('Mobile dock (UI2-04)', () => {
  it('[UI2-04] under 1024 px the Rail is replaced by the floating dock and a compact bar', async () => {
    const base = window.matchMedia;
    window.matchMedia = ((q: string) => {
      const mq = base(q);
      return q.includes('max-width') ? { ...mq, matches: true } : mq;
    }) as typeof window.matchMedia;
    renderApp('/');
    const dock = await screen.findByRole('navigation', { name: 'Main' });
    expect(dock).toHaveClass('dock');
    expect(screen.queryByRole('complementary', { name: 'Primary' })).not.toBeInTheDocument();
    const bar = within(document.querySelector<HTMLElement>('header.capsule')!);
    expect(bar.getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(bar.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    expect(within(dock).getByRole('button', { name: 'More' })).toBeInTheDocument();
  });
});
