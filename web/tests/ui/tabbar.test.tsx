/** UI-001 follow-up: keyboard use of the phone tab bar and its More sheet. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { TabBar } from '../../src/components/shell/TabBar';

function renderTabBar(opts: { isAdmin?: boolean; path?: string } = {}) {
  const onSignOut = vi.fn();
  render(
    <MemoryRouter initialEntries={[opts.path ?? '/']}>
      <button type="button">before</button>
      <TabBar isAdmin={opts.isAdmin ?? false} username="sam" onSignOut={onSignOut} />
    </MemoryRouter>,
  );
  return { onSignOut, user: userEvent.setup() };
}

describe('phone tab bar (UI-001)', () => {
  it('[UI-001][NFR-ACC] every tab and More are reachable with Tab, in order', async () => {
    const { user } = renderTabBar();
    screen.getByRole('button', { name: 'before' }).focus();
    const tabs = within(screen.getByRole('navigation', { name: 'Main' }));
    const order = [...tabs.getAllByRole('link'), tabs.getByRole('button', { name: 'More' })];
    expect(order.length).toBeGreaterThanOrEqual(3);
    for (const el of order) {
      await user.tab();
      expect(el).toHaveFocus();
    }
  });

  it('[UI-001][NFR-ACC] Enter opens More, focus moves into the sheet, Escape closes it and returns focus', async () => {
    const { user } = renderTabBar();
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    more.focus();
    await user.keyboard('{Enter}');
    const sheet = screen.getByRole('dialog', { name: 'More' });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(sheet.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
    expect(more).toHaveFocus();
  });

  it('[UI-001] the sheet lists Connect a phone, the account and Sign out; Admin only for admins', async () => {
    const member = renderTabBar();
    await member.user.click(screen.getByRole('button', { name: 'More' }));
    const sheet = within(screen.getByRole('dialog', { name: 'More' }));
    expect(sheet.getByRole('link', { name: /connect a phone/i })).toBeInTheDocument();
    expect(sheet.getByRole('link', { name: 'sam' })).toBeInTheDocument();
    expect(sheet.queryByRole('navigation', { name: 'Admin' })).toBeNull();
    await member.user.click(sheet.getByRole('button', { name: 'Sign out' }));
    expect(member.onSignOut).toHaveBeenCalledOnce();
  });

  it('[UI-001] an admin sees Users in the sheet; choosing a link closes it', async () => {
    const { user } = renderTabBar({ isAdmin: true });
    await user.click(screen.getByRole('button', { name: 'More' }));
    const admin = within(screen.getByRole('navigation', { name: 'Admin' }));
    expect(admin.getByRole('link', { name: 'Users' })).toBeInTheDocument();
    expect(admin.queryByRole('link', { name: 'Invites' })).toBeNull();
    await user.click(admin.getByRole('link', { name: 'Users' }));
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
  });

  it('[UI-001] More is marked active while on a page that lives in the sheet', () => {
    renderTabBar({ path: '/account' });
    expect(screen.getByRole('button', { name: 'More' })).toHaveClass('active');
  });
});
