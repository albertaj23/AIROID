/**
 * G9 — cross-client sync, web <-> Android (AC7, FR-RT-02, EXECUTION_PLAN §7.1), HAR-002.
 *
 * One production hub (own temp data dir, free port, generated admin, network guard on), one
 * simulated "Cross Light" with power false, then in parallel:
 *   - Android: `:core:integrationTest --tests '*CrossClientIT*'` (AND-003) logs in with a Bearer
 *     token, waits until its DeviceStore shows power true, sets power false, exits 0;
 *   - web: Playwright (installed Chrome) signs in, opens the light and turns power ON.
 * Then the web page must show OFF within 2 s of the hub confirming Android's command (observed on
 * the harness's own WebSocket), and Gradle must exit 0.
 *
 * Run: pnpm --filter @nexus/harness exec playwright test --project=cross
 * (needs `pnpm build` and the AND-003 Gradle task; set NEXUS_CROSS_TIMEOUT_MS to change the 240 s
 * Gradle limit).
 */
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  CreateDeviceRequest,
  Device,
  SimulatorProfileList,
  type DeviceState,
} from '@nexus/contracts';
import { HubClient, type Credentials } from '../../src/client.js';
import { gradleTail, runCrossClientIT, type GradleRun } from '../../src/cross.js';
import { installNetGuard } from '../../src/net-guard.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { WsConnection, wsHeaders, type Received } from '../../src/ws.js';

/* The harness compiles without the DOM lib; these run in the browser. */
/* eslint-disable @typescript-eslint/no-explicit-any -- browser-side callbacks */
declare const window: any;
declare const MutationObserver: any;

const GRADLE_TIMEOUT_MS = Number(process.env.NEXUS_CROSS_TIMEOUT_MS ?? 240_000);
const netGuard = installNetGuard();

test.describe.configure({ mode: 'serial' });
test.setTimeout(GRADLE_TIMEOUT_MS + 60_000);

let hub: HubProcess;
let gradle: GradleRun | undefined;
let observer: WsConnection | undefined;
const creds: Credentials = {
  username: 'cross-admin',
  password: `cross-${randomBytes(12).toString('base64url')}`,
};

test.beforeAll(async () => {
  hub = await startHub({ bootstrap: creds, seed: 11, netGuard: true });
});

test.afterAll(async () => {
  observer?.close();
  gradle?.kill();
  await gradle?.done;
  await hub?.dispose();
});

const powerOf = (m: Received) => {
  const s = (m.data as { state: DeviceState }).state;
  return { deviceId: s.deviceId, power: s.reported.power, version: s.version };
};

test('[AC-3][AC-7][FR-RT-02] web turns the light on, Android sees it and turns it off, web shows OFF < 2 s', async ({
  page,
}, testInfo) => {
  // ---- hub side: the device, and an observer socket for timing ----
  const api = new HubClient(hub.url);
  await api.login(creds, 'android');
  const profiles = await api.get('/simulator/profiles', SimulatorProfileList);
  const light = profiles.items.find((p) => p.profile === 'light');
  expect(light, 'light simulator profile').toBeDefined();
  const device = await api.post(
    '/devices',
    CreateDeviceRequest.parse({
      name: 'Cross Light',
      type: light!.type,
      connection: 'simulator',
      capabilities: light!.capabilities,
      adapterConfig: { ...light!.defaultConfig, latencyMs: 20 },
      initialState: { ...light!.defaultState, power: false },
    }),
    Device,
  );
  observer = await WsConnection.open(hub.url, wsHeaders(api), 'observer');
  await observer.hello();
  await observer.subscribe('all');

  // ---- Android: start the Gradle integration test in the background ----
  gradle = runCrossClientIT({
    url: hub.url,
    username: creds.username,
    password: creds.password,
    deviceId: device.id,
    timeoutMs: GRADLE_TIMEOUT_MS,
  });
  const g = gradle;
  const gradleFailed = g.done.then((r) => {
    if (r.code !== 0)
      throw new Error(
        `Gradle CrossClientIT exited ${r.code ?? r.signal}${r.timedOut ? ' (timed out)' : ''}\n${gradleTail(g.output())}`,
      );
    return r;
  });
  // Surface an early Gradle failure instead of waiting for the web steps to time out.
  gradleFailed.catch(() => undefined);

  try {
    // ---- web: sign in, open the light, turn it on ----
    await page.goto(`${hub.url}/login`);
    await page.getByLabel('Username').fill(creds.username);
    await page.getByLabel('Password').fill(creds.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    await page.goto(`${hub.url}/devices/${device.id}`);
    const power = page.getByRole('switch', { name: /power/i });
    await expect(power).toHaveAttribute('aria-checked', 'false', { timeout: 10_000 });
    const fromOn = observer.received.length;
    // Android may turn it off again within milliseconds, between two looks of a polling assertion:
    // the page records every value the switch shows.
    await power.evaluate((el: any) => {
      window.__shown = [];
      new MutationObserver(() => window.__shown.push(el.getAttribute('aria-checked'))).observe(el, {
        attributes: true,
        attributeFilter: ['aria-checked'],
      });
    });
    await power.click();
    await expect
      .poll(() => page.evaluate<string[]>('window.__shown'), {
        message: 'the web shows ON',
        timeout: 5_000,
      })
      .toContain('true');
    const on = await observer.waitFor(
      (m) =>
        m.type === 'device:updated' &&
        powerOf(m).deviceId === device.id &&
        powerOf(m).power === true,
      'power true on the hub',
      5_000,
      fromOn,
    );

    // ---- Android turns it off: wait for the hub to confirm, then the web has 2 s ----
    const off = await Promise.race([
      observer.waitFor(
        (m) =>
          m.type === 'device:updated' &&
          powerOf(m).deviceId === device.id &&
          powerOf(m).power === false &&
          powerOf(m).version > powerOf(on).version,
        'power false from Android',
        GRADLE_TIMEOUT_MS,
        observer.received.indexOf(on) + 1,
      ),
      gradleFailed.then(() => {
        throw new Error(
          `Gradle exited 0 but the hub never saw power false\n${gradleTail(g.output())}`,
        );
      }),
    ]);
    const left = Math.max(0, 2_000 - (performance.now() - off.at));
    await expect(power, 'web shows OFF within 2 s of the hub confirming Android').toHaveAttribute(
      'aria-checked',
      'false',
      { timeout: left },
    );
    const shownAfterMs = performance.now() - off.at;
    testInfo.annotations.push({
      type: 'web OFF after hub confirmation',
      description: `${shownAfterMs.toFixed(0)} ms`,
    });

    // ---- Gradle must pass ----
    const r = await gradleFailed;
    expect(r.code).toBe(0);
    expect(observer.errors, 'observer socket: seq/contract errors').toEqual([]);
    expect(hub.netViolations(), 'hub non-loopback access').toEqual([]);
    expect(netGuard.violations, 'runner non-loopback access').toEqual([]);
  } finally {
    await testInfo.attach('gradle-output.txt', { body: g.output(), contentType: 'text/plain' });
    await testInfo.attach('hub-log.txt', { body: hub.logTail(400), contentType: 'text/plain' });
  }
});
