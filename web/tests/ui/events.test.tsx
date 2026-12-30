import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixture } from '../mocks/fixtures';
import { LIGHT_ID } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const eventsRequests = () => requests.filter((r) => r.path === '/api/v1/events');

const lines = () => [...document.querySelectorAll<HTMLElement>('.activity-line')];

describe('Activity page (FR-LOG-04)', () => {
  it('[FR-LOG-04] lists events as sentences with their time, and pages with "Load more"', async () => {
    const page2 = { items: [fixture('EventRecord.server')] };
    server.use(
      http.get(api('/events'), ({ request }) => {
        const before = new URL(request.url).searchParams.get('before');
        return HttpResponse.json(before ? page2 : fixture('EventPage.basic'));
      }),
    );
    const { user } = renderApp('/events');
    await connectRealtime();
    await waitFor(() =>
      expect(lines()[0]).toHaveTextContent('Someone changed Bedroom Light brightness to 80 %'),
    );
    expect(within(lines()[0]!).getByRole('link', { name: 'Bedroom Light' })).toHaveAttribute(
      'href',
      `/devices/${LIGHT_ID}`,
    );
    expect(lines()[0]!.querySelector('time')!.textContent).toMatch(/^\d\d:\d\d$/);
    // More may follow, so the day does not claim a total.
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(lines()).toHaveLength(2));
    expect(lines()[1]).toHaveTextContent('The hub started');
    expect(screen.getByText('2 things happened')).toBeInTheDocument();
    expect(eventsRequests().at(-1)!.search).toBe('?limit=50&before=evt_01JF8Z3W5Q9V2K7M4N6P8R0001');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('[FR-LOG-04] filters by device, and keeps a link that filters by kind', async () => {
    const { user } = renderApp('/events?type=command.failed');
    await connectRealtime();
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe('?limit=50&type=command.failed'),
    );
    await user.click(await screen.findByRole('button', { name: 'Filter' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Device' }), 'Bedroom Light');
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe(
        `?limit=50&deviceId=${LIGHT_ID}&type=command.failed`,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Show every kind' }));
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe(`?limit=50&deviceId=${LIGHT_ID}`),
    );
  });

  it('[FR-LOG-04] shows an empty state and API errors', async () => {
    server.use(http.get(api('/events'), () => HttpResponse.json({ items: [] })));
    const { user } = renderApp('/events?type=device.removed');
    expect(await screen.findByText('Nothing like this has happened.')).toBeInTheDocument();
    expect(screen.getByText(/Only showing: Device removed/)).toBeInTheDocument();
    server.use(
      http.get(api('/events'), () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL', message: 'Database is busy' } },
          { status: 500 },
        ),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Show every kind' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Database is busy');
  });
});

describe('Command history (FR-LOG-04, FR-CMD-05)', () => {
  it('[FR-CMD-05] shows commands with status and error on the device page, with paging', async () => {
    server.use(
      http.get(api('/devices/:id/commands'), ({ request }) => {
        const before = new URL(request.url).searchParams.get('before');
        return HttpResponse.json(
          before
            ? {
                items: [
                  {
                    ...fixture<object>('CommandRecord.pending'),
                    id: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0000',
                  },
                ],
              }
            : fixture('CommandPage.basic'),
        );
      }),
    );
    const { user } = renderApp(`/devices/${LIGHT_ID}`);
    await connectRealtime();
    const history = await screen.findByRole('region', { name: 'Command history' });
    const items = await within(history).findAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Toggle power');
    expect(items[0]).toHaveTextContent('Timed out');
    expect(items[0]).toHaveTextContent('Device did not respond within 5000 ms');
    expect(items[1]).toHaveTextContent('Set brightness to 80 %');
    expect(items[1]).toHaveTextContent('Succeeded');
    await user.click(within(history).getByRole('button', { name: 'Load more' }));
    expect(await within(history).findByText('Pending')).toBeInTheDocument();
    expect(within(history).getByText('Set power to Off')).toBeInTheDocument();
  });

  it('[FR-CMD-05] shows an empty history', async () => {
    server.use(http.get(api('/devices/:id/commands'), () => HttpResponse.json({ items: [] })));
    renderApp(`/devices/${LIGHT_ID}`);
    await connectRealtime();
    expect(await screen.findByText('No commands yet.')).toBeInTheDocument();
  });
});
