/** UI2-08a: explorer filters, the account menu, device cards and the device page charts. */
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SENSOR_ID, envelope, stateAt } from '../mocks/factories';
import { requests } from '../mocks/handlers';
import { installMockApi } from '../mocks/server';
import { connectRealtime, renderApp, serverPush } from './harness';

// ECharts is mocked as in the charts tests; the canvas check is forced on (jsdom has no canvas).
const fake = vi.hoisted(() => {
  const instance = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
  return { instance, init: vi.fn(() => instance) };
});
vi.mock('echarts/core', () => ({ init: fake.init, use: vi.fn() }));
const draw = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/components/overview/canDraw', () => ({ canDraw: () => draw.on }));

installMockApi();

beforeEach(() => {
  window.localStorage.clear();
  fake.init.mockClear();
  fake.instance.setOption.mockClear();
  draw.on = false;
});

const explorer = async () => {
  const heading = await screen.findByRole('heading', { name: 'Device explorer' });
  return within(heading.closest('.ov-explorer') as HTMLElement);
};

describe('Explorer filters (UI2-08a)', () => {
  it('[UI2-08a] status chips filter the loaded devices; the count is truthful and one action clears', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const ex = await explorer();
    await ex.findByRole('article', { name: 'Bedroom Light' });
    expect(ex.getByRole('status')).toHaveTextContent('2 devices');

    const status = ex.getByRole('group', { name: 'Filter by status' });
    await user.click(within(status).getByRole('button', { name: 'Offline' }));
    expect(within(status).getByRole('button', { name: 'Offline' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(ex.getByRole('status')).toHaveTextContent('Showing 1 of 2 devices');
    expect(ex.getByRole('article', { name: 'Hall Sensor' })).toBeInTheDocument();
    expect(ex.queryByRole('article', { name: 'Bedroom Light' })).not.toBeInTheDocument();

    await user.click(ex.getByRole('button', { name: 'Clear filters' }));
    expect(ex.getByRole('status')).toHaveTextContent('2 devices');
    expect(ex.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    expect(ex.getByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
    expect(ex.getByRole('article', { name: 'Hall Sensor' })).toBeInTheDocument();
  });

  it('[UI2-08a] "Show" narrows by category; search narrows by name; no match offers a clear action', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const ex = await explorer();
    await ex.findByRole('article', { name: 'Bedroom Light' });
    const show = ex.getByRole('combobox', { name: 'Show' });
    await user.click(show);
    await user.click(ex.getByRole('option', { name: /^Sensors/ }));
    expect(ex.getByRole('status')).toHaveTextContent('Showing 1 of 2 devices');

    await user.click(show);
    await user.click(ex.getByRole('option', { name: /^All/ }));
    await user.type(ex.getByRole('searchbox', { name: 'Search devices' }), 'bedroom');
    expect(ex.getByRole('status')).toHaveTextContent('Showing 1 of 2 devices');
    expect(ex.queryByRole('article', { name: 'Hall Sensor' })).not.toBeInTheDocument();

    await user.type(ex.getByRole('searchbox', { name: 'Search devices' }), ' zzz');
    expect(ex.getByRole('status')).toHaveTextContent('Showing 0 of 2 devices');
    expect(ex.getByRole('heading', { name: 'No devices match' })).toBeInTheDocument();
    await user.click(
      within(ex.getByRole('heading', { name: 'No devices match' }).parentElement!).getByRole(
        'button',
        { name: 'Clear filters' },
      ),
    );
    expect(ex.getByRole('searchbox', { name: 'Search devices' })).toHaveValue('');
    expect(ex.getAllByRole('article')).toHaveLength(2);
  });

  it('[UI2-08a] the group chips use the hub’s groups', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const ex = await explorer();
    await ex.findByRole('article', { name: 'Bedroom Light' });
    const groups = ex.getByRole('group', { name: 'Filter by group' });
    await user.click(within(groups).getByRole('button', { name: 'Bedroom' }));
    expect(ex.getByRole('status')).toHaveTextContent('Showing 1 of 2 devices');
    expect(ex.getByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
  });

  it('[UI2-08a] "Add device" sits in the Devices section header', async () => {
    renderApp('/');
    const ex = await explorer();
    expect(ex.getByRole('link', { name: 'Add device' })).toHaveAttribute('href', '/devices/new');
  });
});

describe('Object cards (UI2-08a)', () => {
  it('[UI2-08a] a card draws the device Object, shows the status as text and carries only the power switch', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const card = await screen.findByRole('article', { name: 'Bedroom Light' });
    expect(
      within(card).getByRole('img', { name: /^Bedroom Light, online, on/ }),
    ).toBeInTheDocument();
    expect(within(card).getByText('Online')).toBeInTheDocument();
    const sw = within(card).getByRole('switch', { name: 'Power, Bedroom Light' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(within(card).getAllByRole('switch')).toHaveLength(1);
    expect(within(card).queryByRole('slider')).not.toBeInTheDocument();
    await user.click(sw);
    await waitFor(() =>
      expect(
        requests.find((r) => r.method === 'POST' && r.path.endsWith('/commands'))?.body,
      ).toMatchObject({ type: 'set', capability: 'power', value: false }),
    );
    // A sensor has no power to write: no switch.
    const sensor = screen.getByRole('article', { name: 'Hall Sensor' });
    expect(within(sensor).queryByRole('switch')).not.toBeInTheDocument();
  });
});

describe('Device page (UI2-08a)', () => {
  it('[UI2-08a] a sensor page has the stage Object, the state table, response time and live readings', async () => {
    draw.on = true;
    renderApp(`/devices/${SENSOR_ID}`);
    const ws = await connectRealtime();
    const title = await screen.findByRole('heading', { name: 'Hall Sensor', level: 1 });
    const page = within(title.closest('article') as HTMLElement);
    expect(page.getByRole('img', { name: /^Hall Sensor, offline/ })).toHaveAttribute(
      'data-size',
      'stage',
    );
    expect(page.getByRole('heading', { name: 'State' })).toBeInTheDocument();
    expect(page.getByRole('heading', { name: 'Danger zone' })).toBeInTheDocument();
    // Command response time: drawn from the device's real commands.
    await waitFor(() => expect(fake.init).toHaveBeenCalled());
    expect(await page.findByText('Command response time')).toBeInTheDocument();
    // Live readings: only after two readings arrived while the page was open.
    expect(page.getByText('Temperature c (live)')).toBeInTheDocument();
    const before = fake.init.mock.calls.length;
    await serverPush(
      ws,
      envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 2, {
        state: stateAt(SENSOR_ID, 4, { temperature_c: 22, humidity_pct: 48 }),
        changed: ['temperature_c'],
      }),
    );
    await serverPush(
      ws,
      envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 3, {
        state: stateAt(SENSOR_ID, 5, { temperature_c: 22.5, humidity_pct: 48 }),
        changed: ['temperature_c'],
      }),
    );
    await waitFor(() => expect(fake.init.mock.calls.length).toBeGreaterThan(before));
    expect(page.getByRole('img', { name: /2 live readings, latest 22.5/ })).toBeInTheDocument();
  });

  it('[UI2-08a] a light page has no live readings (only sensors and plugs report them)', async () => {
    draw.on = true;
    renderApp('/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0001');
    await connectRealtime();
    await screen.findByRole('heading', { name: 'Bedroom Light', level: 1 });
    await screen.findByText('Command response time');
    expect(screen.queryByText(/\(live\)/)).not.toBeInTheDocument();
  });

  it('[UI2-08a] Remove lives in the danger zone and still asks first', async () => {
    const { user } = renderApp('/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0001');
    await connectRealtime();
    await screen.findByRole('heading', { name: 'Bedroom Light', level: 1 });
    const zone = screen.getByRole('region', { name: 'Danger zone' });
    await user.click(within(zone).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Bedroom Light?' });
    expect(
      within(dialog).getByRole('button', { name: 'Slide to remove device' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
