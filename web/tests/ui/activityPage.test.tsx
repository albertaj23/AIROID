import type { EventRecord } from '@nexus/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LIGHT_ID } from '../mocks/factories';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, NOW, renderApp } from './harness';

installMockApi();

const PRIYA = { id: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002', username: 'Priya' };
const ev = (n: number, ageS: number, over: Partial<EventRecord> = {}): EventRecord => ({
  id: `evt_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`,
  type: 'command.succeeded',
  deviceId: LIGHT_ID,
  actor: PRIYA,
  payload: { capability: 'brightness', value: n },
  timestamp: new Date(NOW - ageS * 1000).toISOString(),
  ...over,
});
const serve = (items: unknown[]) =>
  server.use(http.get(api('/events'), () => HttpResponse.json({ items })));
const lines = () => [...document.querySelectorAll<HTMLElement>('.activity-line')];
async function open(items: unknown[], route = '/events') {
  serve(items);
  const view = renderApp(route);
  await connectRealtime();
  await waitFor(() => expect(lines().length).toBeGreaterThan(0));
  return view;
}
const failure = ev(9, 300, {
  type: 'command.failed',
  payload: { capability: 'power', value: true, error: { code: 'ADAPTER_TIMEOUT' } },
});

describe('[FR-LOG-04] the Activity page', () => {
  it('folds a slider into one line that opens to show each change, and stays open', async () => {
    const { user } = await open([ev(70, 10), ev(64, 12), ev(52, 30)]);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toHaveTextContent('Priya changed Bedroom Light brightness to 70 %');
    expect(lines()[0]).toHaveTextContent('3 changes in 20 seconds');
    const more = screen.getByRole('button', { name: 'Show each change' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(within(lines()[0]!).getAllByRole('listitem')).toHaveLength(3);
  });

  it('chips are toggle buttons kept in the address, and Problems counts what is loaded', async () => {
    const { user } = await open([ev(1, 10, { actor: undefined }), failure]);
    const group = within(screen.getByRole('group', { name: 'Show' }));
    expect(group.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(group.getByRole('button', { name: /^Problems ?1$/ }));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toHaveTextContent('Bedroom Light didn’t respond');
    expect(lines()[0]).toHaveTextContent('Priya tried to turn it on');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    await user.click(group.getByRole('button', { name: 'By people' }));
    expect(lines()).toHaveLength(1);
    await user.click(group.getByRole('button', { name: 'All' }));
    expect(lines()).toHaveLength(2);
  });

  it('has a heading for each day', async () => {
    await open([ev(1, 60), ev(2, 86_400, { deviceId: LIGHT_ID }), ev(3, 3 * 86_400)]);
    const days = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
      .filter((t) => t !== 'The last hour');
    expect(days).toEqual(['Today', 'Yesterday', 'Sunday 20 December']);
  });

  it('shows a newer kind of event in general words instead of failing', async () => {
    await open([{ ...ev(1, 10), type: 'device.exploded', actor: undefined, payload: {} }]);
    expect(lines()[0]).toHaveTextContent('Something happened to Bedroom Light');
  });

  it('keeps Trends closed, with no chart work, until it is opened', async () => {
    await open([ev(1, 10)]);
    expect(screen.getByText('Trends').closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByRole('group', { name: 'Events chart breakdown' })).toBeNull();
  });
});
