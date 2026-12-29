import { act, screen, waitFor, within } from '@testing-library/react';
import { delay } from 'msw';
import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import { CONFLICT_MESSAGE } from '../../src/app/useCapabilityCommand';
import { connectLink } from '../../src/lib/connectLink';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { fixture, forwardFixture } from '../mocks/fixtures';
import { LIGHT_ID, devId, lightDevice } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const DOOR_ID = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0003';
const conn = () => document.querySelector('[data-status]')!;
const posts = () => requests.filter((r) => r.method === 'POST' && r.path.endsWith('/commands'));

/** Deterministic idempotency keys for the UI tests: web-test-0001, web-test-0002, ... */
function keySequence() {
  let n = 0;
  return () => `web-test-${String(++n).padStart(4, '0')}`;
}

/** A WebSocket that can never connect (blocked by a proxy or firewall). */
class BlockedWebSocket extends FakeWebSocket {
  constructor(url: string) {
    super(url);
    throw new Error('blocked');
  }
}

describe('Data on page load, before and without the WebSocket (WEB-006 live check 1)', () => {
  it('[FR-UI-03] shows devices from a REST snapshot before any WebSocket handshake', async () => {
    renderApp('/');
    expect(await screen.findByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Hall Sensor' })).toBeInTheDocument();
    // No socket has said hello yet: the data came from GET /devices?include=state.
    expect(FakeWebSocket.last().sent).toEqual([]);
    expect(conn()).toHaveAttribute('data-status', 'connecting');
  });

  it('[FR-RT-04] every (re)connect still subscribes before it takes its own snapshot', async () => {
    renderApp('/');
    await screen.findByRole('article', { name: 'Bedroom Light' });
    const snapshotsBefore = requests.filter((r) => r.path === '/api/v1/devices').length;
    const ws = await connectRealtime();
    await waitFor(() => expect(conn()).toHaveAttribute('data-status', 'online'));
    expect(ws.sentTypes()[0]).toBe('client:subscribe');
    expect(requests.filter((r) => r.path === '/api/v1/devices').length).toBe(snapshotsBefore + 1);
  });

  it('[FR-UI-07] a blocked WebSocket still shows the data, with the indicator on "reconnecting"', async () => {
    renderApp('/', { WebSocket: BlockedWebSocket });
    expect(await screen.findByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
    await waitFor(() => expect(conn()).toHaveAttribute('data-status', 'reconnecting'));
    expect(conn()).toHaveTextContent('Reconnecting…');
  });

  it('[FR-AUTH-03] a 401 on the page-load snapshot signs the user out', async () => {
    server.use(
      http.get(api('/devices'), () =>
        HttpResponse.json(
          { error: { code: 'UNAUTHENTICATED', message: 'Session expired' } },
          { status: 401 },
        ),
      ),
    );
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
  });
});

describe('Forward compatibility through the real fetch/parse path (ADR-0007)', () => {
  function serveForward() {
    server.use(
      http.get(api('/devices'), () =>
        HttpResponse.json(forwardFixture('DeviceListResponse.unknown_capability') as object),
      ),
    );
  }

  it('[FR-UI-03] the device list from a newer hub loads both devices', async () => {
    serveForward();
    renderApp('/');
    const other = await screen.findByRole('region', { name: 'Unknown devices' });
    const door = within(other).getByRole('article', { name: 'Garage Door' });
    expect(within(door).getByText('Door')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Bedroom Light' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[FR-UI-04] the unknown control renders as "unsupported" and the known one still works', async () => {
    serveForward();
    const { user } = renderApp(`/devices/${DOOR_ID}`);
    await screen.findByRole('heading', { name: 'Garage Door', level: 1 });
    const unsupported = screen.getByRole('group', { name: 'Open / close' });
    expect(unsupported.querySelector('[data-control="unsupported"]')).toHaveTextContent(
      'Unsupported control (action)',
    );
    expect(within(unsupported).queryByRole('button')).not.toBeInTheDocument();
    const power = screen.getByRole('group', { name: 'Power' });
    await user.click(within(power).getByRole('switch', { name: 'Power' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.path).toBe(`/api/v1/devices/${DOOR_ID}/commands`);
    expect(posts()[0]!.body).toMatchObject({ type: 'set', capability: 'power', value: false });
    expect(await within(power).findByText('Applied')).toBeInTheDocument();
  });

  it('[FR-RT-02] a realtime device:created with an unknown capability type is shown too', async () => {
    renderApp('/');
    const ws = await connectRealtime();
    await screen.findByRole('article', { name: 'Bedroom Light' });
    const msg = fixture<{ seq: number; data: { device: Record<string, unknown> } }>(
      'DeviceCreatedMessage.light',
    );
    msg.seq = 2;
    msg.data.device = {
      ...lightDevice({ id: devId(42), name: 'Robot Arm' }),
      capabilities: forwardFixture<{ items: { capabilities: unknown[] }[] }>(
        'DeviceListResponse.unknown_capability',
      ).items[0]!.capabilities,
    };
    await act(async () => ws.serverSend(msg));
    expect(await screen.findByRole('article', { name: 'Robot Arm' })).toBeInTheDocument();
  });
});

describe('Simulator connectivity button (WEB-006 live check 3)', () => {
  async function openWithStatus(status: 'online' | 'offline' | 'unknown') {
    server.use(
      http.get(api('/devices'), () =>
        HttpResponse.json({ items: [lightDevice({ status, state: undefined })] }),
      ),
    );
    renderApp(`/devices/${LIGHT_ID}`);
    await screen.findByRole('heading', { name: 'Bedroom Light', level: 1 });
  }

  it('[FR-SIM-05] status "unknown" offers neither Bring online nor Take offline', async () => {
    await openWithStatus('unknown');
    expect(screen.queryByRole('button', { name: 'Bring online' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take offline' })).not.toBeInTheDocument();
  });

  it('[FR-SIM-05] "Bring online" appears only for offline; online offers "Take offline"', async () => {
    await openWithStatus('offline');
    expect(screen.getByRole('button', { name: 'Bring online' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take offline' })).not.toBeInTheDocument();
  });

  it('[FR-SIM-05] the connectivity response has no state version, so the versioned device is read', async () => {
    const before = lightDevice({ status: 'online' });
    const version = before.state!.version;
    server.use(
      http.get(api('/devices'), () => HttpResponse.json({ items: [before] })),
      // Like the real hub: the device without its state (status unversioned).
      http.post(api('/simulator/devices/:id/connectivity'), () =>
        HttpResponse.json({ ...lightDevice({ status: 'offline' }), state: undefined }),
      ),
      http.get(api('/devices/:id'), () =>
        HttpResponse.json(
          lightDevice({ status: 'offline', state: { ...before.state!, version: version + 1 } }),
        ),
      ),
    );
    const { user } = renderApp(`/devices/${LIGHT_ID}`);
    await user.click(await screen.findByRole('button', { name: 'Take offline' }));
    expect(await screen.findByRole('button', { name: 'Bring online' })).toBeInTheDocument();
    expect(
      requests.some((r) => r.method === 'GET' && r.path === `/api/v1/devices/${LIGHT_ID}`),
    ).toBe(true);
  });

  it('[FR-SIM-05] an online device offers only "Take offline"', async () => {
    await openWithStatus('online');
    expect(screen.getByRole('button', { name: 'Take offline' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bring online' })).not.toBeInTheDocument();
  });
});

describe('Idempotent command submission (CCR-REV-001)', () => {
  async function openLight() {
    const r = renderApp(`/devices/${LIGHT_ID}`, {
      newIdempotencyKey: keySequence(),
      commandRetry: { retries: 2, delayMs: () => 0 },
      commandTimeoutMs: 100,
    });
    await screen.findByRole('heading', { name: 'Bedroom Light', level: 1 });
    return r;
  }

  it('[FR-CMD-01] every user action sends a fresh key in the contract format', async () => {
    const { user } = await openLight();
    const sw = () => screen.getByRole('switch', { name: 'Power' });
    await user.click(sw());
    await waitFor(() => expect(posts()).toHaveLength(1));
    await waitFor(() => expect(sw()).not.toBeDisabled());
    await user.click(sw());
    await waitFor(() => expect(posts()).toHaveLength(2));
    const keys = posts().map((p) => (p.body as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toEqual(['web-test-0001', 'web-test-0002']);
  });

  it('[NFR-REL-02] a network error is retried automatically with the SAME key', async () => {
    let n = 0;
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        ++n === 1 ? HttpResponse.error() : HttpResponse.json(fixture('CommandRecord.succeeded')),
      ),
    );
    const { user } = await openLight();
    const power = screen.getByRole('group', { name: 'Power' });
    await user.click(within(power).getByRole('switch'));
    expect(await within(power).findByText('Applied')).toBeInTheDocument();
    expect(posts()).toHaveLength(2);
    expect(posts()[0]!.body).toEqual(posts()[1]!.body);
    expect(posts()[1]!.body).toMatchObject({ idempotencyKey: 'web-test-0001' });
  });

  it('[NFR-REL-02] a request that times out is retried with the SAME key', async () => {
    let n = 0;
    server.use(
      http.post(api('/devices/:id/commands'), async () => {
        if (++n === 1) await delay(5_000);
        return HttpResponse.json(fixture('CommandRecord.succeeded'));
      }),
    );
    const { user } = await openLight();
    const power = screen.getByRole('group', { name: 'Power' });
    await user.click(within(power).getByRole('switch'));
    expect(await within(power).findByText('Applied', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(posts().map((p) => (p.body as { idempotencyKey: string }).idempotencyKey)).toEqual([
      'web-test-0001',
      'web-test-0001',
    ]);
  });

  it('[NFR-REL-02] gives up after the retries and shows the network error', async () => {
    server.use(http.post(api('/devices/:id/commands'), () => HttpResponse.error()));
    const { user } = await openLight();
    const power = screen.getByRole('group', { name: 'Power' });
    await user.click(within(power).getByRole('switch'));
    expect(await within(power).findByRole('alert')).toHaveTextContent(
      'Cannot reach the AIROID hub',
    );
    expect(posts()).toHaveLength(3);
    expect(new Set(posts().map((p) => JSON.stringify(p.body))).size).toBe(1);
  });

  it('[FR-CMD-03] 409 CONFLICT is shown, not retried; the next click uses a new key', async () => {
    let n = 0;
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        ++n === 1
          ? HttpResponse.json(
              {
                error: {
                  code: 'CONFLICT',
                  message: 'Idempotency key reused with a different command',
                  details: { commandId: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0001' },
                },
              },
              { status: 409 },
            )
          : HttpResponse.json(fixture('CommandRecord.succeeded')),
      ),
    );
    const { user } = await openLight();
    const power = screen.getByRole('group', { name: 'Power' });
    await user.click(within(power).getByRole('switch'));
    expect(await within(power).findByRole('alert')).toHaveTextContent(CONFLICT_MESSAGE);
    expect(posts()).toHaveLength(1);
    await user.click(within(power).getByRole('switch'));
    expect(await within(power).findByText('Applied')).toBeInTheDocument();
    expect(posts()[1]!.body).toMatchObject({ idempotencyKey: 'web-test-0002' });
  });

  it('[FR-CMD-03] a 422 rejection is final: no automatic retry', async () => {
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        HttpResponse.json(fixture('ErrorResponse.read_only') as object, { status: 422 }),
      ),
    );
    const { user } = await openLight();
    const power = screen.getByRole('group', { name: 'Power' });
    await user.click(within(power).getByRole('switch'));
    expect(await within(power).findByRole('alert')).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
  });
});

describe('Connect a phone (WEB-006, SRS §8)', () => {
  function info(o: { lan: boolean; urls: string[] }) {
    server.use(
      http.get(api('/server/info'), () =>
        HttpResponse.json({ ...fixture<object>('ServerInfo.lan'), ...o }),
      ),
    );
  }

  it('[FR-UI-07] shows one QR code per LAN URL, encoding only nexus://connect?url=…', async () => {
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('link', { name: 'Connect a phone' }));
    const qr = await screen.findByRole('img', { name: 'QR code for http://192.168.1.20:3000' });
    const link = 'nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000';
    expect(connectLink('http://192.168.1.20:3000')).toBe(link);
    expect(qr).toHaveAttribute('data-qr-value', link);
    // The drawn modules are exactly the QR matrix of that link (and nothing else is encoded).
    const dark = encode(link, { ecc: 'M', border: 2 }).data.flat().filter(Boolean).length;
    expect(qr.querySelector('path')!.getAttribute('d')!.match(/M/g)).toHaveLength(dark);
    expect(link).not.toMatch(/token|session|password|user/i);
    // The loopback URL from the fixture is not offered to a phone.
    expect(screen.queryByRole('img', { name: /127\.0\.0\.1/ })).not.toBeInTheDocument();
    expect(screen.getByText('http://192.168.1.20:3000')).toBeInTheDocument();
    expect(requests.some((r) => r.path === '/api/v1/server/info')).toBe(true);
  });

  it('[FR-UI-07] explains that LAN mode is off when the hub is loopback-only', async () => {
    info({ lan: false, urls: ['http://127.0.0.1:3000'] });
    renderApp('/connect');
    const note = await screen.findByRole('note', { name: 'LAN mode is off' });
    expect(note).toHaveTextContent('NEXUS_LAN=1');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('[UI2-09] LAN off: "How to turn on LAN mode" reveals the start command', async () => {
    info({ lan: false, urls: ['http://127.0.0.1:3000'] });
    const { user } = renderApp('/connect');
    const toggle = await screen.findByRole('button', { name: 'How to turn on LAN mode' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('NEXUS_LAN=1 pnpm start')).not.toBeVisible();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('NEXUS_LAN=1 pnpm start')).toBeVisible();
  });

  it('[FR-UI-07] explains when LAN mode is on but there is no network address', async () => {
    info({ lan: true, urls: ['http://127.0.0.1:3000', 'http://localhost:3000'] });
    renderApp('/connect');
    expect(await screen.findByRole('note', { name: 'No network address' })).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('[FR-UI-07] a server:status message refreshes the hub addresses', async () => {
    info({ lan: false, urls: ['http://127.0.0.1:3000'] });
    renderApp('/connect');
    const ws = await connectRealtime();
    await screen.findByRole('note', { name: 'LAN mode is off' });
    info({ lan: true, urls: ['http://192.168.1.30:3000'] });
    const msg = fixture<{ seq: number }>('ServerStatusMessage.ok');
    await act(async () => ws.serverSend({ ...msg, seq: 2 }));
    expect(
      await screen.findByRole('img', { name: 'QR code for http://192.168.1.30:3000' }),
    ).toBeInTheDocument();
  });

  it('[FR-UI-07] shows an error when the hub address cannot be read', async () => {
    server.use(
      http.get(api('/server/info'), () =>
        HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 }),
      ),
    );
    renderApp('/connect');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not found');
  });
});
