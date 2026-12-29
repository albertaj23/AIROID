import { screen, waitFor, within } from '@testing-library/react';
import type { ServerInfo, UdpDeviceCredentials } from '@nexus/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeCommand, provisioningString, pythonCommand } from '../../src/lib/provisioning';
import { devId, envelope } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, serverPush, slideConfirm } from './harness';

installMockApi();

// The fixture's id is the light's in the mock hub: a new device needs its own.
const creds = (): UdpDeviceCredentials => {
  const c = fixture<UdpDeviceCredentials>('UdpDeviceCredentials.direct');
  return { ...c, device: { ...c.device, id: devId(50) } };
};
const KEY = creds().key;
const DEVICE = creds().device;
const HUB_ID = '0'.repeat(31) + '1';

const serverInfo = (udp: ServerInfo['udp']) =>
  server.use(
    http.get(api('/server/info'), () => {
      const info = fixture<ServerInfo>('ServerInfo.lan');
      delete info.udp;
      return HttpResponse.json(udp ? { ...info, udp } : info);
    }),
  );
const direct = { direct: { host: '192.168.1.20', port: 5684 } };

beforeEach(() => {
  serverInfo(direct);
  server.use(
    http.post(api('/devices/udp/provision'), () => HttpResponse.json(creds(), { status: 201 })),
    http.post(api('/devices/:id/udp/rotate-key'), () => HttpResponse.json(creds())),
  );
});

const sent = (method: string, suffix: string) =>
  requests.filter((r) => r.method === method && r.path.endsWith(suffix)).at(-1);

async function openPanel() {
  const view = renderApp('/devices/new');
  const ws = await connectRealtime();
  const panel = await screen.findByRole('region', { name: 'Real device (UDP)' });
  await within(panel).findByRole('textbox', { name: 'Name' });
  return { ...view, ws, panel };
}

async function provision() {
  const view = await openPanel();
  await view.user.type(within(view.panel).getByRole('textbox', { name: 'Name' }), 'Porch plug');
  await view.user.click(within(view.panel).getByRole('button', { name: 'Create credentials' }));
  const dialog = await screen.findByRole('dialog', { name: 'Credentials for Porch plug' });
  return { ...view, dialog };
}

/** Everything a browser could keep the key in. */
const stored = () =>
  JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), location.href]);

describe('provisioning strings (ADR-0013)', () => {
  it('formats direct and relay, bracketing IPv6 hosts', () => {
    const c = creds();
    expect(provisioningString(c)).toBe(`nxu1:${c.device.id}:${KEY}:direct:192.168.1.20:5684`);
    const relay: UdpDeviceCredentials = {
      ...c,
      connect: { mode: 'relay', host: 'fd00::1', port: 5685, hubId: HUB_ID },
    };
    expect(provisioningString(relay)).toBe(
      `nxu1:${c.device.id}:${KEY}:relay:[fd00::1]:5685:${HUB_ID}`,
    );
    expect(nodeCommand(relay)).toContain(
      `--relay [fd00::1]:5685 --hub-id ${HUB_ID} --profile plug`,
    );
    expect(pythonCommand(c)).toContain(`--id ${c.device.id} --hub 192.168.1.20:5684`);
  });
});

describe('Add a real device', () => {
  it('disables what the hub has not configured and says how to enable it', async () => {
    serverInfo(direct);
    const { panel } = await openPanel();
    expect(within(panel).getByRole('radio', { name: /^Direct/ })).toBeChecked();
    const relay = within(panel).getByRole('radio', { name: /^Through relay/ });
    expect(relay).toBeDisabled();
    expect(relay).toHaveAccessibleDescription(/NEXUS_RELAY_URL/);
  });

  it('offers nothing when real devices are not enabled', async () => {
    serverInfo(undefined);
    const { panel } = await openPanel();
    for (const radio of within(panel).getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(within(panel).getByRole('button', { name: 'Create credentials' })).toBeDisabled();
    expect(within(panel).getByRole('note')).toHaveTextContent('not enabled');
  });

  it('shows the credentials once, with copy buttons and a QR code, then waits for hello', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const { user, dialog } = await provision();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    expect(sent('POST', '/devices/udp/provision')?.body).toEqual({
      name: 'Porch plug',
      type: 'light',
      via: 'direct',
    });
    expect(within(dialog).getByRole('note')).toHaveTextContent('shown once');
    expect(within(dialog).getByText(KEY)).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'Provisioning QR code' })).toHaveAttribute(
      'data-qr-value',
      provisioningString(creds()),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Copy the key' }));
    expect(writeText).toHaveBeenCalledWith(KEY);

    // Escape must not throw the key away.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Credentials for Porch plug' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'I stored the key, close' }));
    expect(
      await screen.findByRole('heading', { name: 'Porch plug', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Waiting for the device to connect…')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(stored()).not.toContain(KEY);
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('turns from waiting to connected when the first hello arrives', async () => {
    const { user, dialog, ws } = await provision();
    expect(within(dialog).getByText('Waiting for the device to connect…')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'I stored the key, close' }));
    await screen.findByRole('heading', { name: 'Porch plug', level: 1 });

    const changed = {
      ...DEVICE,
      status: 'online' as const,
      rev: DEVICE.rev + 1,
      capabilities: [{ type: 'boolean' as const, name: 'power', writable: true }],
    };
    await serverPush(
      ws,
      envelope<'device:changed'>('DeviceChangedMessage.renamed', 2, {
        device: changed,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText('Waiting for the device to connect…')).not.toBeInTheDocument(),
    );
    const controls = screen.getByRole('region', { name: 'Controls' });
    expect(within(controls).getByRole('switch', { name: 'Power' })).toBeInTheDocument();
  });

  it('explains a hub that stopped offering the connection (422)', async () => {
    server.use(
      http.post(api('/devices/udp/provision'), () =>
        HttpResponse.json(
          {
            error: {
              code: 'ADAPTER_UNAVAILABLE',
              message: 'off',
              details: { via: 'direct' },
              requestId: 'req_1',
            },
          },
          { status: 422 },
        ),
      ),
    );
    const { user, panel } = await openPanel();
    await user.type(within(panel).getByRole('textbox', { name: 'Name' }), 'Porch plug');
    await user.click(within(panel).getByRole('button', { name: 'Create credentials' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('NEXUS_UDP=1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('A real device’s page', () => {
  async function openDevice() {
    const view = await provision();
    await view.user.click(
      within(view.dialog).getByRole('button', { name: 'I stored the key, close' }),
    );
    const section = await screen.findByRole('region', { name: 'Connection' });
    return { ...view, section };
  }

  it('shows how it connects without a key, and rotates the key into a new one-time screen', async () => {
    const { user, section } = await openDevice();
    expect(within(section).getByText('Directly (UDP)')).toBeInTheDocument();
    expect(await within(section).findByText('192.168.1.20:5684')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(KEY);

    await slideConfirm(user, within(section).getByRole('button', { name: 'Slide to rotate key' }));
    const dialog = await screen.findByRole('dialog', { name: /Credentials for/ });
    expect(sent('POST', '/udp/rotate-key')).toBeDefined();
    expect(within(dialog).getByText(KEY)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'I stored the key, close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('revokes the key', async () => {
    const { user, section } = await openDevice();
    await slideConfirm(user, within(section).getByRole('button', { name: 'Slide to revoke key' }));
    expect(await within(section).findByText(/Key revoked\. Rotate/)).toBeInTheDocument();
    expect(sent('DELETE', '/udp/key')).toBeDefined();
  });
});
