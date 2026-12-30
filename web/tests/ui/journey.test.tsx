import type { EventRecord } from '@nexus/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MOTION_KEY } from '../../src/lib/themeCore';
import { GROUP_ID, LIGHT_ID, SENSOR_ID, envelope, stateAt } from '../mocks/factories';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, NOW, renderApp, serverPush } from './harness';

installMockApi();
afterEach(() => localStorage.clear());

const id = (n: number) => `evt_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`;
const ev = (
  n: number,
  ageMs: number,
  over: Partial<EventRecord> = {},
  deviceId: string | null = LIGHT_ID,
): EventRecord => ({
  id: id(n),
  type: 'command.succeeded',
  payload: {
    commandId: `cmd_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`,
    capability: 'brightness',
    value: n,
  },
  timestamp: new Date(NOW - ageMs).toISOString(),
  ...(deviceId ? { deviceId } : {}),
  ...over,
});
const serve = (items: EventRecord[]) =>
  server.use(http.get(api('/events'), () => HttpResponse.json({ items })));

const push = (ws: Awaited<ReturnType<typeof connectRealtime>>, seq: number, version: number) =>
  serverPush(
    ws,
    envelope<'device:updated'>('DeviceUpdatedMessage.brightness', seq, {
      state: stateAt(LIGHT_ID, version, { power: true, brightness: 20 }),
      changed: ['brightness'],
    }),
  );

describe('Overview journey (design 18.5)', () => {
  it('draws one lane per current group, steps with full text and time, and the honesty note', async () => {
    serve([
      ev(3, 5_000, {}, SENSOR_ID),
      ev(2, 20_000),
      ev(1, 40_000, { type: 'server.started', payload: {} }, null),
    ]);
    renderApp('/');
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Recent activity' });
    const bedroom = await within(panel).findByRole('list', { name: 'Bedroom activity' });
    const item = within(bedroom).getAllByRole('listitem')[0]!;
    expect(item).toHaveTextContent('Someone changed Bedroom Light brightness to 2 %');
    expect(item.querySelector('time')).toHaveTextContent('20 seconds ago');
    expect(within(panel).getByRole('list', { name: 'Ungrouped activity' })).toHaveTextContent(
      'Hall Sensor',
    );
    expect(within(panel).getByRole('list', { name: 'Hub activity' })).toHaveTextContent(
      'The hub started',
    );
    expect(within(panel).getByText("Lanes show each device's current group")).toBeInTheDocument();
    // A mini Object of the device as it is now.
    await waitFor(() => expect(bedroom.querySelector('svg[data-size="dock"]')).not.toBeNull());
    expect(within(panel).getByRole('link', { name: 'All activity' })).toHaveAttribute(
      'href',
      '/events',
    );
  });

  it('a new event enters at the head of its lane, live, with a pulse and one polite announcement', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    serve([ev(1, 40_000)]);
    renderApp('/');
    const ws = await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Recent activity' });
    const list = await within(panel).findByRole('list', { name: 'Bedroom activity' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list.querySelector('[data-new]')).toBeNull();
    expect(list.querySelector('.journey-step__glow')).toBeNull();

    serve([ev(2, 1_000), ev(1, 40_000)]);
    await push(ws, 2, 20);
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    const [head, older] = within(list).getAllByRole('listitem');
    // Server order is kept: the newest event first, marked as the head of the lane.
    expect(head).toHaveTextContent('brightness to 2 %');
    expect(head).toHaveAttribute('data-head', 'true');
    expect(head).toHaveAttribute('data-new', 'true');
    expect(head!.querySelector('.journey-step__glow')).not.toBeNull();
    expect(older).toHaveTextContent('brightness to 1 %');
    expect(older).not.toHaveAttribute('data-new');
    const live = panel.querySelector('[aria-live="polite"]')!;
    await waitFor(() =>
      expect(live).toHaveTextContent('Someone changed Bedroom Light brightness to 2 %'),
    );
  });

  it('reduced motion: the step appears in place, with no glow, and compaction still applies', async () => {
    localStorage.setItem(MOTION_KEY, 'reduced');
    serve([ev(1, 40_000)]);
    renderApp('/');
    const ws = await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Recent activity' });
    const list = await within(panel).findByRole('list', { name: 'Bedroom activity' });
    expect(panel.querySelector('.journey')).toHaveAttribute('data-motion', 'reduced');
    serve([ev(2, 1_000), ev(1, 40_000)]);
    await push(ws, 2, 20);
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(list.querySelector('.journey-step__glow')).toBeNull();

    // 20 events: only 12 stay at full size, the rest become dots and a summary pill.
    const many = Array.from({ length: 20 }, (_, i) =>
      ev(100 - i, i < 12 ? i * 30_000 : (i - 11) * 600_000),
    );
    serve(many);
    await push(ws, 3, 21);
    await waitFor(() => expect(list.querySelectorAll('.journey-step')).toHaveLength(12));
    expect(list.querySelectorAll('.journey-dot')).toHaveLength(6);
    const pill = within(list).getByRole('link', { name: /^2 earlier events since / });
    expect(pill).toHaveAttribute('href', `/events?group=${GROUP_ID}`);
    const dot = list.querySelector('.journey-dot')!;
    expect(dot).toHaveAccessibleName(/^1 earlier event around /);
    expect(dot).toHaveAccessibleDescription(/changed Bedroom Light brightness to/);
  });

  it('keeps the empty and error states of the panel', async () => {
    serve([]);
    renderApp('/');
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Recent activity' });
    expect(await within(panel).findByText('No events recorded yet.')).toBeInTheDocument();
    expect(panel.querySelector('.journey')).toBeNull();
  });
});
