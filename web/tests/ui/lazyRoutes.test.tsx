/** UI6-02: a lazy page that fails to load shows an inline error inside the shell and recovers. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { installMockApi } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const hub = vi.hoisted(() => ({ up: false, attempts: 0 }));

/** The real module, whose export throws like a failed import while the "hub" is down. */
const flaky = vi.hoisted(() => (real: object, name: string) => ({
  get [name]() {
    hub.attempts += 1;
    if (!hub.up) throw new TypeError('Failed to fetch dynamically imported module: x');
    return (real as Record<string, unknown>)[name];
  },
}));

// One page per test: a lazy page that loaded once stays loaded for the rest of the file.
vi.mock('../../src/pages/EventsPage', async (original) => flaky(await original(), 'EventsPage'));
vi.mock('../../src/pages/GroupsPage', async (original) => flaky(await original(), 'GroupsPage'));
vi.mock('../../src/pages/ConnectPage', async (original) => flaky(await original(), 'ConnectPage'));

const title = { name: "This part of AIROID couldn't load" };
/** Text queries for the waits: role queries over the whole app are slow on a loaded machine. */
const shown = () => screen.findByText(title.name);

describe('Lazy routes that fail to load (UI6-02)', () => {
  // The mocks load the real pages on first import. On a busy machine that alone can outlast the 5 s
  // the queries wait, so it happens here; reading the export (one "attempt") is left to the tests.
  beforeAll(async () => {
    await Promise.all([
      import('../../src/pages/EventsPage'),
      import('../../src/pages/GroupsPage'),
      import('../../src/pages/ConnectPage'),
    ]);
    expect(hub.attempts).toBe(0);
  }, 60_000);

  beforeEach(() => {
    hub.up = false;
    hub.attempts = 0;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('keeps the shell, focuses the message and loads the page on "Try again"', async () => {
    const { user } = renderApp('/events');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', title)).toBeInTheDocument();
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getAllByRole('link', { name: 'Overview' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Hub connection/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument();

    // Still down: the error comes back, now with a reload as the other way out.
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Reload page' })).toBeInTheDocument();

    hub.up = true;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', title)).not.toBeInTheDocument();
  });

  it('clears the error on another page and imports again on the way back', async () => {
    const { user } = renderApp('/groups');
    await shown();
    await user.click(screen.getByRole('link', { name: 'Overview' }));
    await waitFor(() => expect(screen.queryByRole('heading', title)).not.toBeInTheDocument());
    hub.up = true;
    await user.click(screen.getByRole('link', { name: 'Groups' }));
    expect(await screen.findByRole('heading', { name: 'Groups', level: 1 })).toBeInTheDocument();
  });

  it('retries once by itself each time the hub connection comes back', async () => {
    const { services } = renderApp('/connect');
    // How often the connection was lost and came back, as the boundary sees it.
    let lost = false;
    let returns = 0;
    services.sync.subscribe(() => {
      const { connection } = services.sync.getSnapshot();
      if (connection === 'reconnecting') lost = true;
      else if (connection === 'online' && lost) {
        lost = false;
        returns += 1;
      }
    });
    const first = await connectRealtime();
    await shown();
    await act(async () => first.serverClose(1012));
    expect(await screen.findByText('The hub is unreachable.')).toBeInTheDocument();

    // Back, but the chunk still fails: one more attempt per return, and no loop.
    const before = hub.attempts;
    await waitFor(() => expect(FakeWebSocket.last()).not.toBe(first));
    const second = await connectRealtime();
    await screen.findByRole('button', { name: 'Reload page' });
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(returns).toBeGreaterThan(0);
    expect(hub.attempts).toBe(before + returns);

    await act(async () => second.serverClose(1012));
    hub.up = true;
    await waitFor(() => expect(FakeWebSocket.last()).not.toBe(second));
    await connectRealtime();
    expect(await screen.findByRole('heading', { name: /connect/i, level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', title)).not.toBeInTheDocument();
  });
});
