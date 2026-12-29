import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Timers } from '../../src/realtime/RealtimeClient';
import { clockTime } from '../../src/realtime/syncStatus';
import { BOOT_A, BOOT_B, envelope, hello, stateAt, LIGHT_ID } from '../mocks/factories';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { requests } from '../mocks/handlers';
import { installMockApi } from '../mocks/server';
import { NOW, renderApp } from './harness';

installMockApi();

/** Timers and a clock the test moves by hand (realtime backoff, stale mark, notice, toasts). */
class ManualClock implements Timers {
  t = NOW;
  private next = 1;
  private due = new Map<number, { at: number; fn: () => void }>();
  now = () => this.t;
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.next++;
    this.due.set(id, { at: this.t + ms, fn });
    return id;
  }
  clearTimeout(h: unknown): void {
    this.due.delete(h as number);
  }
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      const [id, d] = [...this.due.entries()].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
      if (id === undefined || !d || d.at > end) break;
      this.due.delete(id);
      this.t = d.at;
      await act(async () => d.fn());
    }
    this.t = end;
  }
}

const indicator = () => document.querySelector('[data-status]') as HTMLElement;
const snapshots = () =>
  requests.filter((r) => r.method === 'GET' && r.path === '/api/v1/devices').length;

function setup(route = '/') {
  const clock = new ManualClock();
  const app = renderApp(route, {
    timers: clock,
    now: clock.now,
  });
  return { clock, ...app };
}

/** Opens the latest socket and completes hello → subscribe → snapshot. */
async function handshake(bootId = BOOT_A) {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.last();
  const before = snapshots();
  await act(async () => {
    ws.open();
    ws.serverSend(hello(1, bootId));
  });
  await waitFor(() => expect(snapshots()).toBe(before + 1));
  await waitFor(() => expect(indicator()).toHaveAttribute('data-status', 'online'));
  return ws;
}

describe('Sync status indicator (WEB-007, ADR-0008)', () => {
  it('[FR-UI-07] one indicator: Live with "synced HH:MM:SS"; the panel shows details', async () => {
    const { user } = setup();
    await screen.findByRole('heading', { name: 'Devices' });
    expect(document.querySelectorAll('.sync[data-status]')).toHaveLength(1);
    await handshake();
    expect(indicator()).toHaveTextContent(`Live · synced ${clockTime(NOW)}`);
    const button = within(indicator()).getByRole('button', { name: /Hub connection: Live/ });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('group', { name: 'Sync status' });
    expect(panel).toHaveTextContent('Connected to the hub; updates are live.');
    expect(panel).toHaveTextContent(`Last synced${clockTime(NOW)}`);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Sync status' })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('[FR-RT-03][FR-UI-07] Reconnecting shows the attempt and next retry; stale after 10 s with Resync now', async () => {
    const { clock, user } = setup();
    await screen.findByRole('heading', { name: 'Devices' });
    const ws = await handshake();
    await act(async () => ws.serverClose(1006));
    expect(indicator()).toHaveAttribute('data-status', 'reconnecting');
    expect(indicator()).toHaveTextContent('Reconnecting… · attempt 1');
    await user.click(within(indicator()).getByRole('button'));
    const panel = screen.getByRole('group', { name: 'Sync status' });
    expect(panel).toHaveTextContent('Reconnect attempt1');
    expect(panel).toHaveTextContent(`Next retry${clockTime(NOW + 500)}`);
    expect(panel).toHaveTextContent(`Not live since${clockTime(NOW)}`);
    await user.click(within(indicator()).getByRole('button', { name: /Hub connection/ }));

    // Attempts keep failing; after 10 s the data is marked stale.
    for (const wait of [500, 1_000, 2_000, 4_000]) {
      await clock.advance(wait);
      await act(async () => FakeWebSocket.last().serverClose(1006));
    }
    expect(clock.t - NOW).toBe(7_500);
    expect(document.querySelector('main')).not.toHaveAttribute('data-stale');
    await clock.advance(2_500);
    expect(indicator()).toHaveTextContent('Reconnecting… · attempt 5 · stale');
    expect(document.querySelector('main')).toHaveAttribute('data-stale', 'true');
    const banner = await screen.findByText(/Not connected to the hub since/);
    expect(banner).toHaveTextContent(`since ${clockTime(NOW)}`);
    expect(banner).toHaveTextContent('The data on screen may be out of date.');

    // Resync now from the banner: skips the 8 s backoff wait.
    const sockets = FakeWebSocket.instances.length;
    await user.click(screen.getByRole('button', { name: 'Resync now' }));
    expect(FakeWebSocket.instances.length).toBe(sockets + 1);
    await handshake();
    expect(indicator()).toHaveTextContent(`Live · synced ${clockTime(clock.t)}`);
    expect(document.querySelector('main')).not.toHaveAttribute('data-stale');
    expect(screen.queryByText(/Not connected to the hub since/)).not.toBeInTheDocument();
  });

  it('[FR-UI-07] Resync now while Live: reconnect + subscribe + snapshot, no "connection lost" toast', async () => {
    const { clock, user } = setup();
    await screen.findByRole('heading', { name: 'Devices' });
    const first = await handshake();
    await clock.advance(5_000);
    await user.click(within(indicator()).getByRole('button'));
    await user.click(screen.getByRole('button', { name: 'Resync now' }));
    expect(first.closedByClient).toEqual({ code: 4000, reason: 'resync' });
    expect(screen.getByRole('button', { name: 'Resyncing…' })).toBeDisabled();
    const second = await handshake();
    expect(second).not.toBe(first);
    expect(second.sentTypes()).toEqual(['client:subscribe']);
    expect(indicator()).toHaveTextContent(`synced ${clockTime(NOW + 5_000)}`);
    expect(screen.getByRole('button', { name: 'Resync now' })).toBeEnabled();
    expect(screen.queryByText('Connection to the hub lost. Reconnecting…')).not.toBeInTheDocument();
    expect(screen.queryByText(/Resynced:/)).not.toBeInTheDocument();
  });

  it('[FR-RT-04] after a hub restart (new bootId): "Resynced: the hub restarted" for a short time', async () => {
    const { clock, user } = setup();
    await screen.findByRole('heading', { name: 'Devices' });
    const ws = await handshake(BOOT_A);
    await act(async () => ws.serverClose(1001));
    await clock.advance(500);
    await handshake(BOOT_B);
    expect(await screen.findByText('Resynced: the hub restarted')).toBeInTheDocument();
    await clock.advance(10_000);
    expect(screen.queryByText('Resynced: the hub restarted')).not.toBeInTheDocument();
    // A second restart notice can be dismissed by hand.
    await act(async () => FakeWebSocket.last().serverClose(1001));
    await clock.advance(500);
    await handshake(BOOT_A);
    await user.click(await screen.findByRole('button', { name: 'Dismiss resync notice' }));
    expect(screen.queryByText('Resynced: the hub restarted')).not.toBeInTheDocument();
  });

  it('[FR-RT-04] after a sequence gap: "Resynced: some updates were missed"', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Devices' });
    const ws = await handshake();
    const before = snapshots();
    await act(async () =>
      ws.serverSend(
        envelope('DeviceUpdatedMessage.brightness', 5, {
          state: stateAt(LIGHT_ID, 99, { power: true }),
          changed: ['power'],
        }),
      ),
    );
    await waitFor(() => expect(snapshots()).toBe(before + 1));
    expect(await screen.findByText('Resynced: some updates were missed')).toBeInTheDocument();
  });

  it('[FR-UI-07] Offline when the browser has no network', async () => {
    const clock = new ManualClock();
    renderApp('/', {
      timers: clock,
      now: clock.now,
      env: {
        isOnline: () => false,
        onOnline: () => () => {},
        onOffline: () => () => {},
        onVisible: () => () => {},
      },
    });
    await screen.findByRole('heading', { name: 'Devices' });
    await waitFor(() => expect(indicator()).toHaveAttribute('data-status', 'offline'));
    expect(indicator()).toHaveTextContent('Offline');
  });
});
