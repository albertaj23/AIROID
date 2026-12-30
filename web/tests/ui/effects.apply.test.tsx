// Where the effects are used (design §20.2–§20.6): load and activity warp, navigation buttons,
// group-action beam, waiting rings.
import type { CommandRecord, Device, EventRecord, Group } from '@nexus/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetPageLoadWarp } from '../../src/components/PageLoadWarp';
import { resetWarpThrottle } from '../../src/components/ui/useWarpBurst';
import { MOTION_KEY } from '../../src/lib/themeCore';
import {
  GROUP_ID,
  LIGHT_ID,
  devId,
  envelope,
  lightDevice,
  listDevices,
  stateAt,
} from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, NOW, renderApp, serverPush } from './harness';

installMockApi();
beforeEach(() => {
  resetWarpThrottle();
  resetPageLoadWarp();
});
afterEach(() => localStorage.clear());

const PORCH = devId(5);
const KITCHEN_ID = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0003';

/** Bedroom: two lights and a sensor. Kitchen: one light. Porch light is in Bedroom too. */
function hub(extraLights = 0) {
  const base = listDevices();
  const light2 = {
    ...lightDevice(),
    id: PORCH,
    name: 'Porch light',
    groupIds: [GROUP_ID],
  } as Device;
  const kitchenLight = {
    ...lightDevice(),
    id: devId(6),
    name: 'Hall light',
    groupIds: [KITCHEN_ID],
  } as Device;
  const more = Array.from({ length: extraLights }, (_, i) => ({
    ...lightDevice(),
    id: devId(20 + i),
    name: `Extra ${i}`,
    groupIds: [GROUP_ID],
  })) as Device[];
  const devices = [...base, light2, kitchenLight, ...more];
  const bedroom: Group = {
    ...fixture<{ items: Group[] }>('GroupListResponse.basic').items[0]!,
    deviceIds: [LIGHT_ID, PORCH, ...more.map((d) => d.id)],
  };
  const kitchen: Group = {
    ...bedroom,
    id: KITCHEN_ID,
    name: 'Kitchen',
    deviceIds: [devId(6)],
  };
  server.use(
    http.get(api('/devices'), () => HttpResponse.json({ items: devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: [bedroom, kitchen] })),
  );
  return { devices, bedroom, kitchen };
}

const cmd = (n: number, deviceId: string, status: CommandRecord['status'] = 'pending') =>
  ({
    id: `cmd_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`,
    deviceId,
    request: { type: 'set', capability: 'power', value: false },
    status,
    createdAt: '2026-12-25T10:00:00.000Z',
    ...(status === 'rejected'
      ? { error: { code: 'VALIDATION_FAILED', message: 'Not allowed' } }
      : {}),
  }) as CommandRecord;

const event = (n: number): EventRecord => ({
  id: `evt_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`,
  type: 'server.started',
  payload: {},
  timestamp: new Date(NOW - 1000).toISOString(),
});
const serve = (items: EventRecord[]) =>
  server.use(http.get(api('/events'), () => HttpResponse.json({ items })));

describe('navigation and waiting states', () => {
  it('[UI5-02] the signed-out screen has rings behind the Iris', async () => {
    server.use(
      http.get(api('/auth/me'), () =>
        HttpResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'no' } }, { status: 401 }),
      ),
    );
    renderApp('/login');
    expect(await screen.findByTestId('ripple-rings')).toBeInTheDocument();
  });

  it('[UI5-02] rings show behind the connection capsule only while reconnecting', async () => {
    renderApp('/');
    const ws = await connectRealtime();
    await screen.findByRole('region', { name: 'Recent activity' });
    expect(screen.queryByTestId('ripple-rings')).toBeNull();
    await act(async () => ws.serverClose());
    expect(await screen.findByTestId('ripple-rings')).toBeInTheDocument();
  });

  it('[UI5-02] "All events" is a navigation button named by its label', async () => {
    serve([]);
    renderApp('/');
    await connectRealtime();
    const link = await screen.findByRole('link', { name: 'All activity' });
    expect(link).toHaveClass('navbtn');
  });
});

describe('warp (20.2)', () => {
  // The first import of a page is slow on a busy machine; it is not what is tested here.
  beforeAll(async () => {
    await import('../../src/pages/EventsPage');
  }, 40_000);

  it('[UI5-02] plays on the first authenticated render, never on a route change', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    const { user } = renderApp('/');
    await connectRealtime();
    expect(await screen.findByTestId('warp-page')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('warp-page')).toBeNull(), { timeout: 5000 });
    await user.click(screen.getAllByRole('link', { name: 'Activity' })[0]!);
    await screen.findByRole('heading', { name: 'Activity' });
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByTestId('warp-page')).toBeNull();
    // The warp plays in real time (3 s), so a busy machine needs more than the usual limit.
  }, 40_000);

  it('[UI5-02] a new event bursts inside the journey panel', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    serve([event(1)]);
    renderApp('/');
    const ws = await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Recent activity' });
    await within(panel).findByRole('list', { name: 'Hub activity' });
    expect(within(panel).queryByTestId('warp-contained')).toBeNull();
    serve([event(2), event(1)]);
    await serverPush(
      ws,
      envelope<'device:updated'>('DeviceUpdatedMessage.brightness', 2, {
        state: stateAt(LIGHT_ID, 20, { power: true, brightness: 20 }),
        changed: ['brightness'],
      }),
    );
    expect(await within(panel).findByTestId('warp-contained')).toBeInTheDocument();
  });
});

describe('Border Beam (20.5)', () => {
  it('[UI5-02] runs around a group zone until every member has a result', async () => {
    hub();
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json(
          {
            groupId: GROUP_ID,
            items: [{ deviceId: LIGHT_ID, outcome: 'submitted', command: cmd(1, LIGHT_ID) }],
          },
          { status: 202 },
        ),
      ),
    );
    const { user } = renderApp('/groups');
    const ws = await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    expect(within(bedroom).queryByTestId('border-beam')).toBeNull();
    await user.click(within(bedroom).getByRole('button', { name: 'All off' }));
    expect(await within(bedroom).findByTestId('border-beam')).toBeInTheDocument();
    await serverPush(
      ws,
      envelope<'command:result'>('CommandResultMessage.ok', 2, {
        command: cmd(1, LIGHT_ID, 'succeeded'),
      }),
    );
    await waitFor(() => expect(within(bedroom).queryByTestId('border-beam')).toBeNull());
  });
});

describe('Overview effects (20.5, 20.6)', () => {
  it('[UI5-02] the empty Stage has rings and navigation buttons', async () => {
    server.use(
      http.get(api('/devices'), () => HttpResponse.json({ items: [] })),
      http.get(api('/groups'), () => HttpResponse.json({ items: [] })),
    );
    renderApp('/');
    await connectRealtime();
    const link = await screen.findByRole('link', { name: 'Add your first device' });
    expect(link).toHaveClass('navbtn');
    expect(screen.getByTestId('ripple-rings')).toBeInTheDocument();
  });

  it('[UI5-02] a cluster and the group sheet beam while the group action runs', async () => {
    hub();
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json(
          {
            groupId: GROUP_ID,
            items: [{ deviceId: LIGHT_ID, outcome: 'submitted', command: cmd(1, LIGHT_ID) }],
          },
          { status: 202 },
        ),
      ),
    );
    const { user } = renderApp('/');
    const ws = await connectRealtime();
    const open = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('button.cluster__name');
      if (!el) throw new Error('no cluster yet');
      return el;
    });
    const cluster = open.closest<HTMLElement>('.cluster')!;
    expect(within(cluster).queryByTestId('border-beam')).toBeNull();
    await user.click(within(cluster).getByRole('button', { name: 'All off' }));
    expect(await within(cluster).findByTestId('border-beam')).toBeInTheDocument();
    await user.click(open);
    const sheet = await screen.findByRole('dialog', { name: 'Bedroom' });
    expect(within(sheet).getByTestId('border-beam')).toBeInTheDocument();
    await serverPush(
      ws,
      envelope<'command:result'>('CommandResultMessage.ok', 2, {
        command: cmd(1, LIGHT_ID, 'succeeded'),
      }),
    );
    await waitFor(() => expect(screen.queryByTestId('border-beam')).toBeNull());
  });

  it('[UI5-02] the device Focus sheet beams while a command is pending', async () => {
    hub();
    const { services } = renderApp(`/?focus=${LIGHT_ID}`);
    const ws = await connectRealtime();
    const sheet = await screen.findByRole('dialog', { name: 'Bedroom Light' });
    expect(within(sheet).queryByTestId('border-beam')).toBeNull();
    act(() => services.store.applyCommand(cmd(7, LIGHT_ID)));
    expect(within(sheet).getByTestId('border-beam')).toBeInTheDocument();
    await serverPush(
      ws,
      envelope<'command:result'>('CommandResultMessage.ok', 2, {
        command: cmd(7, LIGHT_ID, 'succeeded'),
      }),
    );
    await waitFor(() => expect(within(sheet).queryByTestId('border-beam')).toBeNull());
    expect(within(sheet).getByRole('link', { name: 'Open device page' })).toHaveClass('navbtn');
  });
});
