import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyButton } from '../../src/components/widgets/CopyButton';
import { FeatureTour } from '../../src/components/widgets/FeatureTour';
import { THEME_KEY, initialTheme } from '../../src/lib/themeCore';
import { installMockApi } from '../mocks/server';
import { renderApp } from './harness';

installMockApi();

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = '';
});
afterEach(() => {
  vi.restoreAllMocks();
});

function preferDark(dark: boolean) {
  const base = window.matchMedia;
  window.matchMedia = ((q: string) => {
    if (q.includes('prefers-color-scheme: dark')) return { ...base(q), matches: dark };
    return base(q);
  }) as typeof window.matchMedia;
}

describe('Theme (UI-001)', () => {
  it('[UI-001] follows the OS on first visit, then the preference wins and is remembered', async () => {
    preferDark(true);
    const { user, unmount } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Preferences' }));
    const theme = within(screen.getByRole('radiogroup', { name: 'Theme' }));
    expect(document.documentElement).toHaveClass('dark');
    expect(theme.getByRole('radio', { name: 'Night' })).toHaveAttribute('aria-checked', 'false');
    expect(theme.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    await user.click(theme.getByRole('radio', { name: 'Daylight' }));
    expect(document.documentElement).toHaveClass('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    expect(theme.getByRole('radio', { name: 'Daylight' })).toHaveAttribute('aria-checked', 'true');
    unmount();

    // A new visit keeps the saved choice even though the OS still prefers dark.
    const again = renderApp('/');
    await again.user.click(await screen.findByRole('button', { name: 'Preferences' }));
    expect(
      within(screen.getByRole('radiogroup', { name: 'Theme' })).getByRole('radio', {
        name: 'Daylight',
      }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('light');
  });

  it('[UI-001] blocked storage falls back to the OS theme without throwing', () => {
    preferDark(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(initialTheme()).toBe('light');
  });
});

describe('Command palette (UI-001)', () => {
  it('[UI-001] opens with Ctrl+K, filters, moves with arrows, runs with Enter, restores focus', async () => {
    const { user } = renderApp('/');
    const search = await screen.findByRole('button', { name: 'Search' });
    search.focus();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    const input = within(dialog).getByRole('combobox');
    expect(input).toHaveFocus();

    await user.type(input, 'activ');
    const options = within(dialog).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Activity']);
    expect(input).toHaveAttribute('aria-activedescendant', options[0]!.id);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeInTheDocument();
    expect(search).toHaveFocus();
  });

  it('[UI-001] arrow keys wrap, Escape closes and returns focus to the Search button', async () => {
    const { user } = renderApp('/');
    const search = await screen.findByRole('button', { name: 'Search' });
    await user.click(search);
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    const input = within(dialog).getByRole('combobox');
    const options = within(dialog).getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}');
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', options[1]!.id);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(search).toHaveFocus();
  });

  it('[UI-001][ADR-0008] lists only real destinations; admin pages only for admins', async () => {
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    const names = within(dialog)
      .getAllByRole('option')
      .map((o) => o.textContent);
    for (const n of [
      'Overview',
      'Devices',
      'Add device',
      'Groups',
      'Activity',
      'Connect a phone',
      'Users',
      'Account',
      'Sign out',
    ])
      expect(names).toContain(n);
    await user.type(within(dialog).getByRole('combobox'), 'zzzz-no-match');
    expect(within(dialog).queryAllByRole('option')).toHaveLength(0);
    expect(within(dialog).getByRole('status')).toHaveTextContent('Nothing matches');
  });
});

describe('Feature tour (UI-001)', () => {
  const steps = [
    { target: '#a', title: 'First thing', body: 'About A.' },
    { target: '#b', title: 'Second thing', body: 'About B.' },
  ];

  it('[UI-001] steps with the keyboard, outlines each target, and Escape ends it for good', async () => {
    const user = userEvent.setup();
    const view = render(
      <>
        <div id="a">A</div>
        <div id="b">B</div>
        <FeatureTour steps={steps} storageKey="tour-test" />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Start the tour' }));
    expect(screen.getByRole('heading', { name: 'First thing' })).toHaveFocus();
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    expect(document.getElementById('a')).toHaveClass('tour-target');

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Second thing' })).toHaveFocus();
    expect(document.getElementById('a')).not.toHaveClass('tour-target');
    expect(document.getElementById('b')).toHaveClass('tour-target');

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'First thing' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Feature tour' })).not.toBeInTheDocument();
    expect(document.getElementById('a')).not.toHaveClass('tour-target');
    expect(window.localStorage.getItem('tour-test')).toBe('done');

    view.unmount();
    render(<FeatureTour steps={steps} storageKey="tour-test" />);
    expect(screen.queryByRole('region', { name: 'Feature tour' })).not.toBeInTheDocument();
  });

  it('[UI-001] "No thanks" dismisses it; "Done" on the last step finishes it', async () => {
    const user = userEvent.setup();
    const view = render(<FeatureTour steps={steps} storageKey="tour-a" />);
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(screen.queryByRole('region', { name: 'Feature tour' })).not.toBeInTheDocument();
    view.unmount();

    render(<FeatureTour steps={steps} storageKey="tour-b" />);
    await user.click(screen.getByRole('button', { name: 'Start the tour' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(window.localStorage.getItem('tour-b')).toBe('done');
  });
});

describe('Copy confirm (UI-001)', () => {
  it('[UI-001][FR-UI-07] copies the exact address and confirms it, then resets', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    // After setup: user-event installs its own clipboard stub.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(
      <CopyButton text="http://192.168.1.20:3000" label="Copy address http://192.168.1.20:3000" />,
    );
    const button = screen.getByRole('button', { name: 'Copy address http://192.168.1.20:3000' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(writeText).toHaveBeenCalledWith('http://192.168.1.20:3000');
    expect(await screen.findByRole('status')).toHaveTextContent('Copied to the clipboard.');
    expect(button).toHaveTextContent('Copied');
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(''));
    vi.useRealTimers();
  });

  it('[UI-001] says so plainly when the clipboard is unavailable', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    render(<CopyButton text="x" label="Copy address x" />);
    await user.click(screen.getByRole('button', { name: 'Copy address x' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Couldn’t copy');
  });
});
