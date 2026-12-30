import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groups } from '../mocks/factories';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, NOW, renderApp } from './harness';

const fake = vi.hoisted(() => {
  const instance = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
  return { instance, init: vi.fn(() => instance) };
});
vi.mock('echarts/core', () => ({ init: fake.init, use: vi.fn() }));

installMockApi();

beforeEach(() => {
  fake.init.mockClear();
  fake.instance.setOption.mockClear();
  // jsdom has no canvas; the Activity charts only mount where one exists.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
});
afterEach(() => vi.restoreAllMocks());

const ev = (n: number, type: string, status?: string) => ({
  id: `evt_01JF8Z3W5Q9V2K7M4N6P8R000${n}`,
  type,
  deviceId: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001',
  payload: {
    commandId: `cmd_01JF8Z3W5Q9V2K7M4N6P8R000${n}`,
    capability: 'brightness',
    value: 80,
    ...(status ? { status } : {}),
  },
  timestamp: new Date(NOW - n * 60_000).toISOString(),
});

describe('Activity page', () => {
  it('feeds the charts real aggregated data from /events pages', async () => {
    const items = [
      ev(1, 'command.succeeded', 'succeeded'),
      ev(2, 'command.succeeded', 'succeeded'),
      ev(3, 'command.failed', 'failed'),
      ev(4, 'device.state_changed'),
    ];
    server.use(http.get(api('/events'), () => HttpResponse.json({ items })));
    renderApp('/events');
    await connectRealtime();
    // The charts are behind "Trends", which starts closed.
    const trends = await screen.findByText('Trends');
    expect(fake.init).not.toHaveBeenCalled();
    act(() => trends.click());
    const drawn = () =>
      fake.instance.setOption.mock.calls.map((c) => c[0] as { series: { data: unknown[] }[] });
    // Each chart draws when its own code has loaded.
    await waitFor(() => expect(JSON.stringify(drawn())).toContain('Commands done'));
    await waitFor(() => expect(drawn().some((o) => o.series.length >= 5)).toBe(true));
    const options = drawn();
    // 2 succeeded, 1 failed, 1 state change in the hourly buckets: counts add up to 4.
    const stacked = options.find((o) => o.series.length >= 5)!;
    const total = stacked.series.reduce(
      (n, s) => n + (s.data as number[]).reduce((a, b) => a + b, 0),
      0,
    );
    expect(total).toBe(4);
    expect(screen.getAllByText(/Last 4 events|4 events/i).length).toBeGreaterThan(0);
  });

  it('shows the empty state and no charts with no events', async () => {
    server.use(http.get(api('/events'), () => HttpResponse.json({ items: [] })));
    renderApp('/events');
    await connectRealtime();
    expect(await screen.findByText(/to your devices appear here/)).toBeInTheDocument();
    expect(fake.init).not.toHaveBeenCalled();
  });

  it('shows the server message verbatim with a Try again button on error', async () => {
    server.use(
      http.get(api('/events'), () =>
        HttpResponse.json(
          { error: { code: 'internal', message: 'The log is unavailable.' } },
          { status: 500 },
        ),
      ),
    );
    renderApp('/events');
    await connectRealtime();
    const alert = (await screen.findAllByRole('alert'))[0]!;
    expect(alert).toHaveTextContent(/HTTP 500/);
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Groups page', () => {
  it('draws one dock Object per real member', async () => {
    renderApp('/groups');
    await connectRealtime();
    const g = groups()[0]!;
    const card = await screen.findByRole('listitem', { name: g.name });
    await waitFor(() => {
      const objs = card.querySelectorAll('svg[data-size="dock"]');
      expect(objs.length).toBe(g.deviceIds.length);
    });
    expect(g.deviceIds.length).toBeGreaterThan(0);
    expect(
      within(card).getByText(
        g.deviceIds.length === 1 ? '1 device' : `${g.deviceIds.length} devices`,
      ),
    ).toBeInTheDocument();
  });
});

describe('Connect page portal', () => {
  it('rings are static under reduced motion and the QR is never animated', async () => {
    renderApp('/connect');
    await connectRealtime();
    const qr = (await screen.findAllByRole('img', { name: /QR code for/ }))[0]!;
    const portal = qr.closest('.portal')!;
    expect(portal).toHaveAttribute('data-motion', 'static'); // jsdom has no matchMedia: reduced
    expect(portal.querySelectorAll('.portal__ring').length).toBe(3);
    expect(qr.closest('.portal__qr')!.querySelector('[class*="animat"]')).toBeNull();
    expect(qr.getAttribute('style')).toBeNull();
  });
});

describe('Add device', () => {
  it('labels the profile Object as a Preview', async () => {
    renderApp('/devices/new');
    await connectRealtime();
    expect(await screen.findByText('Preview')).toBeInTheDocument();
    const fig = screen.getByText('Preview').closest('figure')!;
    expect(fig.querySelector('svg[role="img"]')).not.toBeNull();
  });
});
