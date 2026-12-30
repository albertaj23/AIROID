import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { fixture } from '../mocks/fixtures';
import {
  BOOT_B,
  GROUP_ID,
  LIGHT_ID,
  SENSOR_ID,
  envelope,
  hello,
  lightDevice,
  stateAt,
} from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { IDEMPOTENCY_KEY_PATTERN } from '../../src/lib/idempotency';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, serverPush } from './harness';

installMockApi();

describe('Global connection indicator (FR-UI-07)', () => {
  it('[FR-UI-07] shows connecting, then live after the snapshot, then reconnecting', async () => {
    renderApp('/');
    expect(await screen.findByRole('button', { name: /^Hub connection:/ })).toBeInTheDocument();
    const conn = () => document.querySelector('[data-status]')!;
    await waitFor(() => expect(conn()).toHaveAttribute('data-status', 'connecting'));
    expect(conn()).toHaveTextContent('Connecting…');
    const ws = await connectRealtime();
    await waitFor(() => expect(conn()).toHaveAttribute('data-status', 'online'));
    expect(conn()).toHaveTextContent('Live');
    await act(async () => ws.serverClose(1006));
    expect(conn()).toHaveAttribute('data-status', 'reconnecting');
    expect(
      await screen.findByText('Connection to the hub lost. Reconnecting…'),
    ).toBeInTheDocument();
  });
});

describe('Dashboard (FR-UI-01/03)', () => {
  it('[FR-UI-03] shows devices grouped by category with status and key values', async () => {
    renderApp('/');
    await connectRealtime();
    const lights = await screen.findByRole('region', { name: 'Lights' });
    const card = within(lights).getByRole('article', { name: 'Bedroom Light' });
    expect(within(card).getByText('Online')).toBeInTheDocument();
    expect(within(card).getByText('On')).toBeInTheDocument();
    expect(within(card).getByText('40 %')).toBeInTheDocument();
    const sensors = screen.getByRole('region', { name: 'Sensors' });
    const sensor = within(sensors).getByRole('article', { name: 'Hall Sensor' });
    expect(within(sensor).getByText('Offline')).toBeInTheDocument();
    expect(within(sensor).getByText('21.5 °C')).toBeInTheDocument();
    expect(screen.getByText('2 devices, 1 online')).toBeInTheDocument();
    // The snapshot was requested with state, after subscribing.
    expect(
      requests.some((r) => r.path === '/api/v1/devices' && r.search === '?include=state'),
    ).toBe(true);
    expect(FakeWebSocket.last().sentTypes()[0]).toBe('client:subscribe');
  });

  it('[FR-UI-01] can group by device group, with an Ungrouped section', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    await screen.findByRole('region', { name: 'Lights' });
    await user.click(screen.getByRole('button', { name: 'Group' }));
    expect(screen.getByRole('button', { name: 'Group' })).toHaveAttribute('aria-pressed', 'true');
    const bedroom = screen.getByRole('region', { name: 'Bedroom' });
    expect(within(bedroom).getByText('Bedroom Light')).toBeInTheDocument();
    const ungrouped = screen.getByRole('region', { name: 'Ungrouped' });
    expect(within(ungrouped).getByText('Hall Sensor')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Category' }));
    expect(screen.getByRole('region', { name: 'Lights' })).toBeInTheDocument();
  });

  it('[FR-UI-01] shows an empty state when there are no devices', async () => {
    server.use(
      http.get(api('/devices'), () => HttpResponse.json(fixture('DeviceListResponse.empty'))),
    );
    renderApp('/');
    await connectRealtime();
    expect(await screen.findByRole('heading', { name: 'No devices yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a device' })).toHaveAttribute(
      'href',
      '/devices/new',
    );
  });

  it('[FR-UI-06] updates live from realtime events and ignores stale ones', async () => {
    renderApp('/');
    const ws = await connectRealtime();
    const card = await screen.findByRole('article', { name: 'Bedroom Light' });
    await serverPush(ws, fixture('DeviceUpdatedMessage.brightness'));
    expect(within(card).getByText('80 %')).toBeInTheDocument();
    await serverPush(
      ws,
      envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 4, {
        state: stateAt(LIGHT_ID, 6, { power: true, brightness: 10 }),
        changed: ['brightness'],
      }),
    );
    expect(within(card).getByText('80 %')).toBeInTheDocument();
    await serverPush(ws, fixture('DeviceDeletedMessage.basic'));
    expect(screen.queryByRole('article', { name: 'Hall Sensor' })).not.toBeInTheDocument();
  });

  it('[FR-RT-04] a server restart (new bootId) reloads everything after reconnect', async () => {
    renderApp('/');
    const ws = await connectRealtime();
    await screen.findByRole('article', { name: 'Hall Sensor' });
    server.use(
      http.get(api('/devices'), () =>
        HttpResponse.json({ items: [lightDevice({ name: 'After restart' })] }),
      ),
    );
    await act(async () => ws.serverClose(1001));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 650));
    });
    const ws2 = FakeWebSocket.last();
    expect(ws2).not.toBe(ws);
    await act(async () => {
      ws2.open();
      ws2.serverSend(hello(1, BOOT_B));
    });
    expect(await screen.findByRole('article', { name: 'After restart' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Hall Sensor' })).not.toBeInTheDocument();
    expect(await screen.findByText('Reconnected to the hub.')).toBeInTheDocument();
  });
});

describe('Device detail + capability controls (FR-UI-04/05)', () => {
  async function openLight(o: { device?: object } = {}) {
    if (o.device)
      server.use(http.get(api('/devices'), () => HttpResponse.json({ items: [o.device] })));
    const r = renderApp(`/devices/${LIGHT_ID}`);
    const ws = await connectRealtime();
    await screen.findByRole('heading', { name: 'Bedroom Light', level: 1 });
    return { ...r, ws };
  }

  it('[FR-UI-04] renders every capability from its definition', async () => {
    const full = fixture<{ capabilities: unknown[] }>('CreateDeviceRequest.full');
    const device = lightDevice({
      capabilities: [
        ...(full.capabilities as never[]),
        fixture('NumberCapability.temperature'),
        { name: 'voltage', type: 'number', min: 0, max: 300, unit: 'V', writable: false },
        { name: 'preset', type: 'enum', values: ['a', 'b', 'c', 'd', 'e', 'f'], writable: true },
      ],
      state: stateAt(LIGHT_ID, 7, {
        power: true,
        brightness: 40,
        mode: 'eco',
        display_text: 'hi',
        voltage: 230,
        preset: 'c',
      }),
    });
    await openLight({ device });
    expect(screen.getByRole('switch', { name: 'Power' })).toHaveAttribute('aria-checked', 'true');
    const slider = screen.getByRole('slider', { name: 'Brightness slider' });
    expect(slider).toHaveAttribute('min', '0');
    expect(slider).toHaveAttribute('max', '100');
    expect(slider).toHaveAttribute('step', '1');
    expect(screen.getByRole('spinbutton', { name: 'Brightness' })).toHaveValue(40);
    const mode = screen.getAllByRole('group', { name: 'Mode' })[0]!;
    expect(within(mode).getByRole('radio', { name: 'eco' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'Display text' })).toHaveValue('hi');
    expect(screen.getByRole('textbox', { name: 'Display text' })).toHaveAttribute(
      'maxlength',
      '64',
    );
    expect(screen.getByRole('combobox', { name: 'Preset' })).toHaveValue('c');
    const voltage = screen.getByRole('group', { name: /^Voltage.*read-only/ });
    expect(within(voltage).getByText('230 V')).toBeInTheDocument();
    expect(within(voltage).queryByRole('slider')).not.toBeInTheDocument();
  });

  it('[FR-UI-05] the switch sends a set command and shows success', async () => {
    const { user } = await openLight();
    await user.click(screen.getByRole('switch', { name: 'Power' }));
    await waitFor(() =>
      expect(
        requests.find((r) => r.method === 'POST' && r.path.endsWith('/commands'))?.body,
      ).toEqual({
        type: 'set',
        capability: 'power',
        value: false,
        idempotencyKey: expect.stringMatching(IDEMPOTENCY_KEY_PATTERN),
      }),
    );
    const power = screen.getByRole('group', { name: 'Power' });
    expect(await within(power).findByText('Applied')).toBeInTheDocument();
  });

  it('[FR-UI-05] slider and number input commit a value within min/max', async () => {
    const { user } = await openLight();
    const slider = screen.getByRole('slider', { name: 'Brightness slider' });
    fireEvent.change(slider, { target: { value: '70' } });
    fireEvent.pointerUp(slider);
    await waitFor(() =>
      expect(
        requests.filter((r) => r.path.endsWith('/commands') && r.method === 'POST').at(-1)?.body,
      ).toEqual({
        type: 'set',
        capability: 'brightness',
        value: 70,
        idempotencyKey: expect.stringMatching(IDEMPOTENCY_KEY_PATTERN),
      }),
    );
    const input = screen.getByRole('spinbutton', { name: 'Brightness' });
    await waitFor(() => expect(input).not.toBeDisabled());
    await user.clear(input);
    await user.type(input, '55{Enter}');
    await waitFor(() =>
      expect(
        requests.filter((r) => r.path.endsWith('/commands') && r.method === 'POST').at(-1)?.body,
      ).toEqual({
        type: 'set',
        capability: 'brightness',
        value: 55,
        idempotencyKey: expect.stringMatching(IDEMPOTENCY_KEY_PATTERN),
      }),
    );
  });

  it('[FR-UI-05] enum and string controls send set commands', async () => {
    const full = fixture<{ capabilities: never[] }>('CreateDeviceRequest.full');
    const device = lightDevice({
      capabilities: full.capabilities,
      state: stateAt(LIGHT_ID, 7, { power: true, brightness: 1, mode: 'eco', display_text: 'hi' }),
    });
    const { user } = await openLight({ device });
    await user.click(screen.getByRole('radio', { name: 'boost' }));
    await waitFor(() =>
      expect(requests.filter((r) => r.method === 'POST').at(-1)?.body).toEqual({
        type: 'set',
        capability: 'mode',
        value: 'boost',
        idempotencyKey: expect.stringMatching(IDEMPOTENCY_KEY_PATTERN),
      }),
    );
    const text = screen.getByRole('textbox', { name: 'Display text' });
    await user.clear(text);
    await user.type(text, 'hello');
    await user.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() =>
      expect(requests.filter((r) => r.method === 'POST').at(-1)?.body).toEqual({
        type: 'set',
        capability: 'display_text',
        value: 'hello',
        idempotencyKey: expect.stringMatching(IDEMPOTENCY_KEY_PATTERN),
      }),
    );
  });

  it('[FR-UI-05] shows "Applying…" while desired differs from reported, then the live value', async () => {
    const { ws } = await openLight();
    const brightness = screen.getByRole('group', { name: 'Brightness' });
    await serverPush(
      ws,
      envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 2, {
        state: stateAt(LIGHT_ID, 8, { power: true, brightness: 40 }, { brightness: 80 }),
        changed: [],
      }),
    );
    expect(within(brightness).getByText('Applying…')).toBeInTheDocument();
    expect(within(brightness).getByText('Requested: 80 %')).toBeInTheDocument();
    await serverPush(
      ws,
      envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 3, {
        state: stateAt(LIGHT_ID, 9, { power: true, brightness: 80 }),
        changed: ['brightness'],
      }),
    );
    expect(within(brightness).queryByText('Applying…')).not.toBeInTheDocument();
    expect(within(brightness).getByRole('spinbutton')).toHaveValue(80);
  });

  it('[FR-CMD-03] shows a rejected command inline using error.message', async () => {
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        HttpResponse.json(
          { error: { code: 'DEVICE_OFFLINE', message: 'Bedroom Light is offline' } },
          { status: 409 },
        ),
      ),
    );
    const { user } = await openLight();
    await user.click(screen.getByRole('switch', { name: 'Power' }));
    const power = screen.getByRole('group', { name: 'Power' });
    expect(await within(power).findByRole('alert')).toHaveTextContent('Bedroom Light is offline');
  });

  it('[FR-CMD-07] a timed-out CommandRecord shows its error inline and as a toast', async () => {
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        HttpResponse.json(fixture('CommandRecord.timed_out')),
      ),
    );
    const { user } = await openLight();
    await user.click(screen.getByRole('switch', { name: 'Power' }));
    const power = screen.getByRole('group', { name: 'Power' });
    expect(await within(power).findByRole('alert')).toHaveTextContent(
      'Device did not respond within 5000 ms',
    );
    const toasts = screen.getByLabelText('Notifications');
    expect(within(toasts).getByRole('alert')).toHaveTextContent(
      'Command on Bedroom Light failed: Device did not respond within 5000 ms',
    );
    await user.click(within(toasts).getByRole('button', { name: 'Dismiss notification' }));
    expect(within(toasts).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[FR-CMD-04] a 202 pending command finishes via command:result over the WebSocket', async () => {
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        HttpResponse.json(fixture('CommandRecord.pending'), { status: 202 }),
      ),
    );
    const { user, ws } = await openLight();
    await user.click(screen.getByRole('switch', { name: 'Power' }));
    const power = screen.getByRole('group', { name: 'Power' });
    expect(await within(power).findByText('Applying…')).toBeInTheDocument();
    const failed = {
      ...fixture<object>('CommandRecord.pending'),
      status: 'failed',
      error: { code: 'ADAPTER_ERROR', message: 'Relay stuck' },
      completedAt: '2026-12-23T10:15:41.123Z',
    };
    await serverPush(
      ws,
      envelope<'command:result'>('CommandResultMessage.ok', 2, { command: failed as never }),
    );
    expect(await within(power).findByRole('alert')).toHaveTextContent('Relay stuck');
    expect(screen.getAllByText('Command on Bedroom Light failed: Relay stuck')).toHaveLength(1);
  });

  it('[FR-UI-04] fetches the new state if realtime has not delivered it yet', async () => {
    const { user } = await openLight();
    await user.click(screen.getByRole('switch', { name: 'Power' }));
    await waitFor(() =>
      expect(requests.some((r) => r.path === `/api/v1/devices/${LIGHT_ID}/state`)).toBe(true),
    );
  });

  it('[FR-UI-04] shows "not found" for an unknown or removed device', async () => {
    renderApp(`/devices/${SENSOR_ID.replace('0002', '0099')}`);
    expect(await screen.findByRole('heading', { name: 'Device not found' })).toBeInTheDocument();
  });

  it('[FR-UI-04] shows groups and metadata', async () => {
    await openLight();
    const details = screen.getByRole('region', { name: 'Details' });
    expect(within(details).getByText('Bedroom')).toBeInTheDocument();
    expect(within(details).getByText('room')).toBeInTheDocument();
    expect(within(details).getByText(LIGHT_ID)).toBeInTheDocument();
    expect(GROUP_ID).toBeTruthy();
  });
});

describe('Overview panels (UI-001)', () => {
  it('[FR-UI-01] summarises device status counts from the device store', async () => {
    renderApp('/');
    await connectRealtime();
    await screen.findByRole('region', { name: 'Lights' });
    const summary = screen.getByLabelText('Device summary');
    expect(summary).toHaveTextContent('Offline1');
    expect(summary).toHaveTextContent('Unknown0');
  });

  it('[FR-UI-07] shows the hub version, uptime and URLs apart from this browser sync', async () => {
    renderApp('/');
    await connectRealtime();
    const hub = await screen.findByRole('region', { name: 'Hub' });
    expect(await within(hub).findByText('0.1.0')).toBeInTheDocument();
    // startedAt 10:15:00.123, now 10:16:11.123.
    expect(within(hub).getByText('1 min')).toBeInTheDocument();
    expect(within(hub).getByText('http://192.168.1.20:3000')).toBeInTheDocument();
    expect(within(hub).getByText('http://127.0.0.1:3000')).toBeInTheDocument();
    expect(within(hub).getByText('On')).toBeInTheDocument();
    await waitFor(() =>
      expect(within(hub).getByText('This browser').nextSibling).toHaveTextContent('Live'),
    );
    expect(within(hub).getByRole('link', { name: 'Connect a phone' })).toHaveAttribute(
      'href',
      '/connect',
    );
  });

  it('[FR-UI-07] keeps devices usable and shows a local error when hub info fails', async () => {
    server.use(http.get(api('/server/info'), () => HttpResponse.json({}, { status: 500 })));
    renderApp('/');
    await connectRealtime();
    const hub = await screen.findByRole('region', { name: 'Hub' });
    expect(await within(hub).findByRole('alert')).toHaveTextContent('Could not load hub info');
    expect(within(hub).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(hub).queryByText('Version')).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
  });

  it('[FR-LOG-04] lists the latest real events with a link to the Events page', async () => {
    renderApp('/');
    await connectRealtime();
    const recent = await screen.findByRole('region', { name: 'Recent activity' });
    expect(await within(recent).findByText('Command succeeded')).toBeInTheDocument();
    expect(within(recent).getByRole('link', { name: 'All activity' })).toHaveAttribute(
      'href',
      '/events',
    );
    expect(requests.some((r) => r.path === '/api/v1/events' && r.search === '?limit=20')).toBe(
      true,
    );
  });

  it('[FR-LOG-04] shows an empty recent-activity state', async () => {
    server.use(http.get(api('/events'), () => HttpResponse.json({ items: [] })));
    renderApp('/');
    await connectRealtime();
    const recent = await screen.findByRole('region', { name: 'Recent activity' });
    expect(await within(recent).findByText('No events recorded yet.')).toBeInTheDocument();
  });

  it('[FR-LOG-04] shows a local error when recent events fail', async () => {
    server.use(http.get(api('/events'), () => HttpResponse.json({}, { status: 500 })));
    renderApp('/');
    await connectRealtime();
    const recent = await screen.findByRole('region', { name: 'Recent activity' });
    expect(await within(recent).findByRole('alert')).toHaveTextContent(
      'Could not load recent events',
    );
    expect(screen.getByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
  });
});
