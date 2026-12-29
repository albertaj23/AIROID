import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixture } from '../mocks/fixtures';
import { LIGHT_ID } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const eventsRequests = () => requests.filter((r) => r.path === '/api/v1/events');

describe('Events page (FR-LOG-04)', () => {
  it('[FR-LOG-04] lists events with readable descriptions and relative times, and pages with "Load more"', async () => {
    const page2 = {
      items: [fixture('EventRecord.server')],
    };
    server.use(
      http.get(api('/events'), ({ request }) => {
        const before = new URL(request.url).searchParams.get('before');
        return HttpResponse.json(before ? page2 : fixture('EventPage.basic'));
      }),
    );
    const { user } = renderApp('/events');
    await connectRealtime();
    const link = await screen.findByRole('link', { name: 'Bedroom Light: set brightness to 80' });
    expect(link).toHaveAttribute('href', `/devices/${LIGHT_ID}`);
    const item = link.closest('li')!;
    expect(within(item).getByText('Command succeeded')).toBeInTheDocument();
    expect(within(item).getByText('30 seconds ago')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    // The journey above repeats loaded events; the timeline is the precise record.
    expect(await within(item.closest('ol')!).findByText('The hub started')).toBeInTheDocument();
    expect(eventsRequests().at(-1)!.search).toBe('?limit=50&before=evt_01JF8Z3W5Q9V2K7M4N6P8R0001');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('[FR-LOG-04] filters by device and type', async () => {
    const { user } = renderApp('/events');
    await connectRealtime();
    await screen.findByRole('link', { name: /set brightness/ });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Device' }), 'Bedroom Light');
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe(`?limit=50&deviceId=${LIGHT_ID}`),
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'Command failed');
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe(
        `?limit=50&deviceId=${LIGHT_ID}&type=command.failed`,
      ),
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Device' }), 'All devices');
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe('?limit=50&type=command.failed'),
    );
  });

  it('[FR-LOG-04] shows an empty state and API errors', async () => {
    server.use(http.get(api('/events'), () => HttpResponse.json({ items: [] })));
    renderApp('/events?type=device.removed');
    expect(await screen.findByText('No events match these filters.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Type' })).toHaveValue('device.removed');
    server.use(
      http.get(api('/events'), () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL', message: 'Database is busy' } },
          { status: 500 },
        ),
      ),
    );
    await screen.findByRole('button', { name: 'Refresh' }).then((b) => b.click());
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
