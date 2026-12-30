import type { EventRecord } from '@nexus/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GROUP_ID, LIGHT_ID, SENSOR_ID } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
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
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
});
afterEach(() => vi.restoreAllMocks());

const id = (n: number) => `evt_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`;
const at = (n: number): string => new Date(NOW - n * 60_000).toISOString();
const events: EventRecord[] = [
  {
    id: id(3),
    type: 'device.moved',
    deviceId: LIGHT_ID,
    payload: { toGroupId: GROUP_ID },
    timestamp: at(1),
  },
  {
    id: id(2),
    type: 'device.state_changed',
    deviceId: SENSOR_ID,
    payload: { changed: ['temperature_c'], values: { temperature_c: 21 } },
    timestamp: at(2),
  },
  { id: id(1), type: 'server.started', payload: {}, timestamp: at(3) },
];
const serve = (items: EventRecord[]) =>
  server.use(
    http.get(api('/events'), ({ request }) => {
      const gid = new URL(request.url).searchParams.get('groupId');
      return HttpResponse.json({
        items: gid === GROUP_ID ? items.filter((e) => e.deviceId === LIGHT_ID) : items,
      });
    }),
  );
const eventsRequests = () => requests.filter((r) => r.path === '/api/v1/events');
const picture = () => screen.findByRole('region', { name: 'The last hour' });
/** The lines of the list, without the picture above it. */
const lines = () => [...document.querySelectorAll<HTMLElement>('.activity-line')];
const loaded = () => waitFor(() => expect(lines().length).toBeGreaterThan(0));
const openFilter = async (user: ReturnType<typeof renderApp>['user']) => {
  await user.click(await screen.findByRole('button', { name: 'Filter' }));
  return screen.getByRole('combobox', { name: 'Room' });
};

describe('Activity follows groups (design 18.6)', () => {
  it('shows the last hour above the list, one lane per current group', async () => {
    serve(events);
    renderApp('/events');
    await connectRealtime();
    await loaded();
    const hour = await picture();
    expect(within(hour).getByRole('list', { name: 'Bedroom activity' })).toBeInTheDocument();
    expect(within(hour).getByRole('list', { name: 'Ungrouped activity' })).toBeInTheDocument();
    expect(within(hour).getByRole('list', { name: 'Hub activity' })).toBeInTheDocument();
    // The picture precedes the precise record in the document.
    expect(
      hour.compareDocumentPosition(lines()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('describes device.moved with group names', async () => {
    serve(events);
    renderApp('/events');
    await connectRealtime();
    await loaded();
    await waitFor(() => expect(lines()[0]).toHaveTextContent('Bedroom Light moved to Bedroom'));
    expect(within(lines()[0]!).getByRole('link', { name: 'Bedroom Light' })).toHaveAttribute(
      'href',
      `/devices/${LIGHT_ID}`,
    );
  });

  it('a room filter is sent as groupId and narrows the list and the picture', async () => {
    serve(events);
    const { user } = renderApp('/events');
    await connectRealtime();
    await loaded();
    await user.selectOptions(await openFilter(user), 'Bedroom');
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe(`?limit=50&groupId=${GROUP_ID}`),
    );
    await waitFor(async () =>
      expect(within(await picture()).queryByRole('list', { name: 'Hub activity' })).toBeNull(),
    );
    await waitFor(() => expect(lines()).toHaveLength(1));
  });

  it('"Not in a room" is filtered from the loaded events and sends no groupId', async () => {
    serve(events);
    const { user } = renderApp('/events');
    await connectRealtime();
    await loaded();
    const room = await openFilter(user);
    await user.selectOptions(room, 'Not in a room');
    await waitFor(() => expect(room).toHaveValue('ungrouped'));
    expect(eventsRequests().every((r) => !r.search.includes('groupId'))).toBe(true);
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(lines()[0]).toHaveTextContent('Hall Sensor');
  });

  it('a link with a lane in its address opens the page filtered, with the filter shown', async () => {
    serve(events);
    renderApp('/events?group=hub');
    await connectRealtime();
    await loaded();
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toHaveTextContent('The hub started');
    expect(screen.getByRole('combobox', { name: 'Room' })).toHaveValue('hub');
  });

  it('the chart toggles between By type and By group, stacked by lane', async () => {
    serve(events);
    const { user } = renderApp('/events');
    await connectRealtime();
    await user.click(await screen.findByText('Trends'));
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'By type' })).toHaveAttribute('aria-pressed', 'true');
    fake.instance.setOption.mockClear();
    await user.click(screen.getByRole('button', { name: 'By group' }));
    expect(screen.getByRole('button', { name: 'By group' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    const option = fake.instance.setOption.mock.calls
      .map((c) => c[0] as { series: { name: string; data: number[] }[] })
      .find((o) => o.series.some((s) => s.name === 'Bedroom'))!;
    expect(option.series.map((s) => s.name)).toEqual(['Bedroom', 'Ungrouped', 'Hub']);
    const total = option.series.reduce((n, s) => n + s.data.reduce((a, b) => a + b, 0), 0);
    expect(total).toBe(3);
    expect(screen.getAllByText(/grouped by each device's current group/).length).toBeGreaterThan(0);
  });
});
