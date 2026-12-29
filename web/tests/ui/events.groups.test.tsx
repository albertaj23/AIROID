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
const timeline = async () =>
  (await screen.findAllByRole('list')).find((l) => l.classList.contains('events'))!;

describe('Activity follows groups (design 18.6)', () => {
  it('shows the journey above the timeline, one lane per current group', async () => {
    serve(events);
    renderApp('/events');
    await connectRealtime();
    const journey = await screen.findByRole('region', { name: 'Activity journey' });
    expect(within(journey).getByRole('list', { name: 'Bedroom activity' })).toBeInTheDocument();
    expect(within(journey).getByRole('list', { name: 'Ungrouped activity' })).toBeInTheDocument();
    expect(within(journey).getByRole('list', { name: 'Hub activity' })).toBeInTheDocument();
    expect(within(journey).getByText("Lanes show each device's current group")).toBeInTheDocument();
    // The journey precedes the precise record in the document.
    const tl = await timeline();
    expect(journey.compareDocumentPosition(tl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('describes device.moved with group names and tags each row with the current group', async () => {
    serve(events);
    renderApp('/events');
    await connectRealtime();
    const tl = await timeline();
    const row = within(tl)
      .getByRole('link', { name: 'Bedroom Light moved to Bedroom' })
      .closest('li')!;
    expect(row.querySelector('.event__group')).toHaveTextContent('Bedroom');
    const sensorRow = within(tl)
      .getByRole('link', { name: /Hall Sensor: temperature c 21/ })
      .closest('li')!;
    expect(sensorRow.querySelector('.event__group')).toBeNull();
  });

  it('a group filter is sent as groupId and narrows the timeline and the journey', async () => {
    serve(events);
    const { user } = renderApp('/events');
    await connectRealtime();
    await screen.findByRole('region', { name: 'Activity journey' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Group' }), 'Bedroom');
    await waitFor(() =>
      expect(eventsRequests().at(-1)!.search).toBe(`?limit=50&groupId=${GROUP_ID}`),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Activity journey' })).queryByRole('list', {
          name: 'Hub activity',
        }),
      ).toBeNull(),
    );
    const tl = await timeline();
    expect(within(tl).getAllByRole('listitem')).toHaveLength(1);
  });

  it('Ungrouped is filtered from the loaded events and sends no groupId', async () => {
    serve(events);
    const { user } = renderApp('/events');
    await connectRealtime();
    await screen.findByRole('region', { name: 'Activity journey' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Group' }), 'Ungrouped');
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue('ungrouped'),
    );
    expect(eventsRequests().every((r) => !r.search.includes('groupId'))).toBe(true);
    await waitFor(async () => {
      const rows = within(await timeline()).getAllByRole('listitem');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('Hall Sensor');
    });
  });

  it('the lane summary link opens the Activity page filtered to that lane', async () => {
    serve(events);
    renderApp('/events?group=hub');
    await connectRealtime();
    const tl = await timeline();
    expect(within(tl).getAllByRole('listitem')).toHaveLength(1);
    expect(within(tl).getByText('The hub started')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue('hub');
  });

  it('the chart toggles between By type and By group, stacked by lane', async () => {
    serve(events);
    const { user } = renderApp('/events');
    await connectRealtime();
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
