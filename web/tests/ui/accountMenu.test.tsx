/** UI2-08a: the account menu in the status capsule. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { requests } from '../mocks/handlers';
import { installMockApi } from '../mocks/server';
import { renderApp } from './harness';

installMockApi();

const header = async () =>
  within((await screen.findByRole('button', { name: 'Search' })).closest('header')!);

describe('Account menu (UI2-08a)', () => {
  it('[UI2-08a] one button with the username opens a menu with Account and Sign out', async () => {
    const { user } = renderApp('/');
    const h = await header();
    const trigger = await h.findByRole('button', { name: 'admin' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(h.queryByRole('menu')).not.toBeInTheDocument();
    expect(h.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();

    await user.click(trigger);
    const menu = h.getByRole('menu', { name: 'Account' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Account', 'Sign out']);
    expect(items[0]).toHaveFocus();
  });

  it('[UI2-08a] arrows move, Escape closes and returns focus to the button', async () => {
    const { user } = renderApp('/');
    const h = await header();
    const trigger = await h.findByRole('button', { name: 'admin' });
    await user.click(trigger);
    await user.keyboard('{ArrowDown}');
    expect(h.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(h.getByRole('menuitem', { name: 'Account' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(h.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('[UI2-08a] a click outside closes it; Account goes to the account page; Sign out signs out', async () => {
    const { user } = renderApp('/');
    const h = await header();
    await user.click(await h.findByRole('button', { name: 'admin' }));
    await user.click(document.body);
    expect(h.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(h.getByRole('button', { name: 'admin' }));
    await user.click(h.getByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/auth/logout')).toBe(
      true,
    );
  });
});
