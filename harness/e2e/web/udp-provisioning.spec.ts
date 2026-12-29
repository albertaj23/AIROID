/**
 * WEB-009a: provisioning a real device from the web UI (ADR-0013), end to end: an own hub with
 * its UDP listener on, and the reference Node device started with the key read from the one-time
 * credentials screen.
 */
import { randomBytes } from 'node:crypto';
import { startDevice, type DeviceHandle } from '../../../devices/node/dist/index.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { expect, slideConfirm, test } from './support.js';

const hubs: HubProcess[] = [];
const devices: DeviceHandle[] = [];
test.afterEach(async () => {
  await Promise.all(devices.splice(0).map((d) => d.stop()));
  await Promise.all(hubs.splice(0).map((h) => h.dispose()));
});

test('[FR-DEV-01] provision, connect, control and revoke a real UDP device', async ({ page }) => {
  test.setTimeout(90_000);
  const password = `pw-${randomBytes(9).toString('base64url')}`;
  const hub = await startHub({
    bootstrap: { username: 'udp', password },
    env: { NEXUS_UDP: '1', NEXUS_UDP_PORT: '0' },
  });
  hubs.push(hub);
  await page.context().clearCookies();
  const login = await page.request.post(`${hub.url}/api/v1/auth/login`, {
    headers: { Origin: hub.url },
    data: { username: 'udp', password, clientType: 'web' },
  });
  expect(login.ok()).toBe(true);

  await page.goto(`${hub.url}/devices/new`);
  const panel = page.getByRole('region', { name: 'Real device (UDP)' });
  await expect(panel.getByRole('radio', { name: /^Through relay/ })).toBeDisabled();
  await panel.getByLabel('Name').fill('Bench lamp');
  await panel.getByRole('button', { name: 'Create credentials' }).click();

  const dialog = page.getByRole('dialog', { name: 'Credentials for Bench lamp' });
  await expect(dialog.getByText('This key is shown once')).toBeVisible();
  const text = await dialog
    .getByRole('img', { name: 'Provisioning QR code' })
    .getAttribute('data-qr-value');
  const [scheme, deviceId, key, mode, host, port] = text!.split(':');
  expect([scheme, mode, host]).toEqual(['nxu1', 'direct', '127.0.0.1']);
  await expect(dialog.getByText(key!, { exact: true })).toBeVisible();
  await expect(dialog.getByText('Waiting for the device to connect…')).toBeVisible();

  const device = startDevice({
    deviceId: deviceId!,
    key: key!,
    hub: { host: host!, port: Number(port) },
    profile: 'light',
    bindAddress: '127.0.0.1',
    timing: { retryMs: 100 },
  });
  devices.push(device);
  await expect(dialog.getByText('The device is connected.')).toBeVisible();
  await dialog.getByRole('button', { name: 'I stored the key, close' }).click();

  await expect(page.getByRole('heading', { name: 'Bench lamp', level: 1 })).toBeVisible();
  expect(await page.content()).not.toContain(key!);
  expect(
    await page.evaluate('JSON.stringify([{ ...localStorage }, { ...sessionStorage }])'),
  ).not.toContain(key!);

  // The controls work: the switch on the page reaches the device.
  const controls = page.getByRole('region', { name: 'Controls' });
  const power = controls.getByRole('switch', { name: 'Power' });
  await expect(power).toHaveAttribute('aria-checked', 'false');
  await power.click();
  await expect.poll(() => device.state.power).toBe(true);
  await expect(power).toHaveAttribute('aria-checked', 'true');

  const connection = page.getByRole('region', { name: 'Connection' });
  await expect(connection.getByText(`127.0.0.1:${port}`)).toBeVisible();
  await slideConfirm(connection.getByRole('button', { name: 'Slide to revoke key' }));
  await expect(connection.getByText(/Key revoked\. Rotate/)).toBeVisible();
  await expect(page.getByText('This device is offline.', { exact: false })).toBeVisible();
});
