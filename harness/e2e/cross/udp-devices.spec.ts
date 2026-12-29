/**
 * QA-002 (ADR-0013), G9: real UDP devices end to end. One production hub with its UDP listener
 * on a fixed loopback port and a local relay; two devices provisioned through the API (one
 * direct, one via the relay) and run by the reference Node client; controlled from the web
 * (installed Chrome) and from Android (`:core:integrationTest` CrossClientIT). Includes a relay
 * restart and a hub crash + restart.
 *
 * Needs `pnpm build` (backend, web, relay, devices/node) and JDK 17 + the Android SDK.
 */
import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { Device, ProvisionUdpDeviceRequest, UdpDeviceCredentials } from '@nexus/contracts';
import { startDevice, type DeviceHandle } from '../../../devices/node/dist/index.js';
import { parseHubList, startRelay, type RelayServer } from '../../../relay/dist/index.js';
import { HubClient, type Credentials } from '../../src/client.js';
import { gradleTail, runCrossClientIT } from '../../src/cross.js';
import { freeUdpPort } from '../../src/ports.js';
import { startHub, type HubProcess } from '../../src/server.js';

const creds: Credentials = {
  username: 'udp-admin',
  password: `udp-${randomBytes(12).toString('base64url')}`,
};
const hubId = randomBytes(16).toString('hex');
const relaySecret = randomBytes(32).toString('base64url');
/** Short timers so losses and restarts are noticed in seconds, not minutes. */
const TIMING = {
  retryMs: 200,
  maxBackoffMs: 2_000,
  heartbeatMs: 500,
  stateReportMs: 2_000,
  hubSilenceMs: 3_000,
  driftMs: 3_600_000,
};
const OFFLINE_AFTER_MS = 4_000;
/** The hub renews its relay registration every 20 s: a restarted relay is deaf until then. */
const RELAY_BACK_MS = 45_000;
const OFFLINE_TEXT = 'This device is offline.';

test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);

let hub: HubProcess;
let relay: RelayServer | undefined;
let api: HubClient;
let page: Page;
const handles: DeviceHandle[] = [];
let lamp: { id: string; device: DeviceHandle };
let plug: { id: string; device: DeviceHandle };

const startTestRelay = (port: number) =>
  startRelay({ host: '127.0.0.1', port, hubs: parseHubList(`${hubId}:${relaySecret}`) });

test.beforeAll(async ({ browser }) => {
  relay = await startTestRelay(0);
  const udpPort = await freeUdpPort();
  hub = await startHub({
    bootstrap: creds,
    seed: 3,
    netGuard: true,
    env: {
      NEXUS_UDP_PORT: String(udpPort),
      NEXUS_UDP_OFFLINE_AFTER_MS: String(OFFLINE_AFTER_MS),
      NEXUS_RELAY_URL: `udp://127.0.0.1:${relay.port}`,
      NEXUS_RELAY_HUB_ID: hubId,
      NEXUS_RELAY_SECRET: relaySecret,
    },
  });
  api = new HubClient(hub.url);
  await api.login(creds, 'android');

  const provision = async (name: string, type: 'light' | 'plug', via: 'direct' | 'relay') => {
    const issued = await api.post(
      '/devices/udp/provision',
      ProvisionUdpDeviceRequest.parse({ name, type, via }),
      UdpDeviceCredentials,
    );
    expect(issued.connect.mode).toBe(via);
    const { connect } = issued;
    const device = startDevice({
      deviceId: issued.device.id,
      key: issued.key,
      ...(connect.mode === 'direct'
        ? { hub: { host: connect.host, port: connect.port } }
        : { relay: { host: connect.host, port: connect.port, hubId: connect.hubId } }),
      profile: type,
      bindAddress: '127.0.0.1',
      timing: TIMING,
    });
    handles.push(device);
    return { id: issued.device.id, device };
  };
  lamp = await provision('Direct lamp', 'light', 'direct');
  plug = await provision('Relay plug', 'plug', 'relay');

  const context = await browser.newContext({ baseURL: hub.url });
  page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Username').fill(creds.username);
  await page.getByLabel('Password').fill(creds.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
});

test.afterAll(async () => {
  await page?.context().close();
  await Promise.all(handles.splice(0).map((d) => d.stop()));
  await hub?.dispose();
  await relay?.close();
});

const status = async (id: string) => (await api.get(`/devices/${id}`, Device)).status;
const waitStatus = (id: string, want: 'online' | 'offline', timeout = 20_000) =>
  expect.poll(() => status(id), { timeout, message: `${id} ${want}` }).toBe(want);

const power = () => page.getByRole('switch', { name: 'Power' });
const brightness = () => page.getByRole('spinbutton', { name: 'Brightness' });
const offlineBanner = () => page.getByText(OFFLINE_TEXT, { exact: false });

async function open(id: string) {
  await page.goto(`/devices/${id}`);
  await expect(page.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online');
  await expect(power()).toBeVisible();
}

/** Turns the switch on the open page to `on` and waits for the real device to follow. */
async function setPower(device: DeviceHandle, on: boolean) {
  await expect(power()).toHaveAttribute('aria-checked', String(!on));
  await power().click();
  await expect.poll(() => device.state.power, { timeout: 10_000 }).toBe(on);
  await expect(power()).toHaveAttribute('aria-checked', String(on));
}

test('[FR-DEV-01][FR-CMD-01][FR-RT-02] the web controls a direct and a relayed device, and their own changes show live', async () => {
  await waitStatus(lamp.id, 'online');
  await waitStatus(plug.id, 'online');

  await open(lamp.id);
  await setPower(lamp.device, true);
  await brightness().fill('42');
  await brightness().press('Enter');
  await expect.poll(() => lamp.device.state.brightness, { timeout: 10_000 }).toBe(42);
  // A change made at the device (a physical dial) reaches the open page without a reload.
  lamp.device.set({ brightness: 17 });
  await expect(brightness()).toHaveValue('17');

  await open(plug.id);
  await setPower(plug.device, true);
  plug.device.set({ power: false });
  await expect(power()).toHaveAttribute('aria-checked', 'false');
});

test('[NFR-REL-02] a relay restart: only the relayed device drops, and it recovers', async () => {
  await open(plug.id);
  const port = relay!.port;
  await relay!.close();
  relay = undefined;
  await waitStatus(plug.id, 'offline');
  await expect(offlineBanner()).toBeVisible();
  expect(await status(lamp.id), 'the direct device does not need the relay').toBe('online');
  // Changed while unreachable: must arrive once the path is back.
  plug.device.set({ power: true });

  relay = await startTestRelay(port);
  await waitStatus(plug.id, 'online', RELAY_BACK_MS);
  await expect(offlineBanner()).toHaveCount(0);
  await expect(power()).toHaveAttribute('aria-checked', 'true', { timeout: 10_000 });
  await setPower(plug.device, false);
});

test('[NFR-REL-02][NFR-REL-03] a hub crash and restart: devices reconnect and the open page converges', async () => {
  await open(lamp.id);
  await hub.kill('SIGKILL');
  // Both devices are changed while there is no hub.
  lamp.device.set({ brightness: 63 });
  plug.device.set({ power: true });
  await expect(page.locator('.sync[data-status]')).not.toHaveAttribute('data-status', 'online');
  await hub.restart();

  await waitStatus(lamp.id, 'online', 30_000);
  await waitStatus(plug.id, 'online', RELAY_BACK_MS);
  await expect(page.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online', {
    timeout: 45_000,
  });
  await expect(brightness()).toHaveValue('63', { timeout: 10_000 });
  await setPower(lamp.device, false);
  await open(plug.id);
  await expect(power()).toHaveAttribute('aria-checked', 'true', { timeout: 10_000 });
  await setPower(plug.device, false);
});

for (const path of ['direct', 'relay'] as const) {
  // eslint-disable-next-line no-empty-pattern -- Playwright needs a destructured first argument
  test(`[AC-7][FR-RT-02] Android sees the ${path} UDP device and turns off what the web turned on`, async ({}, testInfo) => {
    test.setTimeout(300_000);
    const target = path === 'direct' ? lamp : plug;
    await open(target.id);
    await setPower(target.device, true);
    const gradle = runCrossClientIT({
      url: hub.url,
      username: creds.username,
      password: creds.password,
      deviceId: target.id,
    });
    const result = await gradle.done;
    await testInfo.attach('gradle-output.txt', {
      body: gradle.output(),
      contentType: 'text/plain',
    });
    expect(result.code, gradleTail(gradle.output())).toBe(0);
    expect(gradle.output(), 'the test ran, not skipped').toMatch(/CrossClientIT.*PASSED/);
    await expect.poll(() => target.device.state.power).toBe(false);
    await expect(power()).toHaveAttribute('aria-checked', 'false');
    expect(hub.netViolations()).toEqual([]);
  });
}
