/**
 * Offline-asset scan (HAR-002; AC10, NFR-REL-01, NFR-SEC-07, EXECUTION_PLAN §4.7).
 *
 * Starts the production build (`startHub`, network guard on), opens the web app in the installed
 * Google Chrome (Playwright `channel: 'chrome'`; PLAYWRIGHT_CHANNEL='' uses Playwright's own
 * Chromium if installed; nothing is ever downloaded) with every non-loopback request blocked and
 * recorded, then signs in and visits every page. Fails when the app tried to load anything from a
 * non-loopback host, or a bundled asset failed to load.
 *
 * A self-test runs first: a canary page that references external CSS, an image, a fetch and a
 * WebSocket must produce exactly those blocked requests, so the scan can never pass by not looking.
 *
 * Run: pnpm --filter @nexus/harness exec tsx --conditions=source src/offline-scan.ts
 * (needs `pnpm build` first). Output: one PASS/FAIL line per page; exit 1 on failure.
 */
import { randomBytes } from 'node:crypto';
import { chromium, type Page } from '@playwright/test';
import { CreateDeviceRequest, Device, SimulatorProfileList } from '@nexus/contracts';
import { HubClient, type Credentials } from './client.js';
import { installNetGuard } from './net-guard.js';
import { recordOffline, type OfflineRecorder } from './offline.js';
import { startHub } from './server.js';

const netGuard = installNetGuard();
const t0 = performance.now();
const channel = process.env.PLAYWRIGHT_CHANNEL ?? 'chrome';
const creds: Credentials = {
  username: 'offline-admin',
  password: `offline-${randomBytes(12).toString('base64url')}`,
};

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];

async function waitUntil(cond: () => boolean, timeoutMs: number, what: string) {
  const deadline = performance.now() + timeoutMs;
  while (!cond()) {
    if (performance.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const hub = await startHub({ bootstrap: creds, seed: 7, netGuard: true });
const browser = await chromium.launch(channel === '' ? {} : { channel });
let rec: OfflineRecorder | undefined;
try {
  const context = await browser.newContext({ baseURL: hub.url, serviceWorkers: 'block' });
  rec = await recordOffline(context);
  const page = await context.newPage();

  // ---- self-test: the recorder must see and block every kind of external load ----
  {
    rec.phase = 'self-test';
    const canary = `${hub.url}/__offline-canary`;
    const expected = [
      'https://fonts.example.invalid/css2?family=Inter',
      'http://192.0.2.1/logo.png',
      'https://api.example.invalid/v1/ping',
      'wss://ws.example.invalid/socket',
    ];
    rec.fulfill(
      canary,
      `<!doctype html><html><head><link rel="stylesheet" href="${expected[0]}"></head>` +
        `<body><img src="${expected[1]}"><script>fetch(${JSON.stringify(expected[2])}).catch(() => {});` +
        `try { new WebSocket(${JSON.stringify(expected[3])}) } catch (e) {}</script></body></html>`,
    );
    await page.goto(canary);
    const r = rec;
    try {
      await waitUntil(
        () => expected.every((u) => r.blocked.some((b) => b.url === u)),
        5_000,
        'canary requests blocked',
      );
      results.push({
        name: '[AC-10] self-test: external CSS, image, fetch and WebSocket are caught',
        ok: true,
        detail: `${expected.length} blocked`,
      });
    } catch (e) {
      results.push({
        name: '[AC-10] self-test: external CSS, image, fetch and WebSocket are caught',
        ok: false,
        detail: `${(e as Error).message}; recorded ${JSON.stringify(r.blocked.map((b) => b.url))}`,
      });
      throw new Error('self-test failed; the scan would not be trustworthy', { cause: e });
    }
  }

  // ---- data, so the pages render real content ----
  const api = new HubClient(hub.url);
  await api.login(creds, 'android');
  const profiles = await api.get('/simulator/profiles', SimulatorProfileList);
  const light = profiles.items.find((p) => p.profile === 'light');
  if (!light) throw new Error('no light profile');
  const device = await api.post(
    '/devices',
    CreateDeviceRequest.parse({
      name: 'Offline Light',
      type: light.type,
      connection: 'simulator',
      capabilities: light.capabilities,
      adapterConfig: light.defaultConfig,
      initialState: light.defaultState,
    }),
    Device,
  );

  const visit = async (name: string, path: string, ready: (p: Page) => Promise<unknown>) => {
    const r = rec as OfflineRecorder;
    r.phase = name;
    const before = { blocked: r.blocked.length, broken: r.broken.length };
    try {
      await page.goto(path);
      await ready(page);
      await page.waitForLoadState('networkidle', { timeout: 10_000 });
      const blocked = r.blocked.slice(before.blocked);
      const broken = r.broken.slice(before.broken);
      const ok = blocked.length === 0 && broken.length === 0;
      results.push({
        name,
        ok,
        detail: ok
          ? `${path}`
          : `${path}: blocked ${JSON.stringify(blocked.map((b) => `${b.resourceType} ${b.url}`))}, broken ${JSON.stringify(broken.map((b) => `${b.resourceType} ${b.url} -> ${b.status}`))}`,
      });
    } catch (e) {
      results.push({ name, ok: false, detail: `${path}: ${(e as Error).message.split('\n')[0]}` });
    }
  };
  const heading = (text: string | RegExp) => (p: Page) =>
    p.getByRole('heading', { name: text }).first().waitFor({ timeout: 10_000 });

  await visit('[AC-10] login page loads with no external request', '/', async (p) => {
    await p.waitForURL(/\/login/, { timeout: 10_000 });
    await p.getByLabel('Username').waitFor({ timeout: 10_000 });
  });
  await visit('[AC-10] sign in and dashboard', '/login', async (p) => {
    await p.getByLabel('Username').fill(creds.username);
    await p.getByLabel('Password').fill(creds.password);
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10_000 });
    await heading('Devices')(p);
    await p.getByText('Offline Light').first().waitFor({ timeout: 10_000 });
  });
  // Pages render real data (the snapshot arrives after the WebSocket hello), so any asset they pull
  // in lazily (icons, fonts) is part of the scan.
  const shell = (p: Page) => p.locator('#root main, #root h1').first().waitFor({ timeout: 10_000 });
  await visit('[AC-10] device detail', `/devices/${device.id}`, async (p) => {
    await heading('Offline Light')(p);
    await p.getByRole('switch', { name: /power/i }).waitFor({ timeout: 10_000 });
  });
  await visit('[AC-10] edit device', `/devices/${device.id}/edit`, shell);
  await visit('[AC-10] add device', '/devices/new', (p) =>
    p.locator('form').first().waitFor({ timeout: 10_000 }),
  );
  await visit('[AC-10] groups', '/groups', heading(/groups/i));
  await visit('[AC-10] activity', '/events', heading(/^activity$/i));
  await visit('[AC-10] not-found page', '/no-such-page', (p) =>
    p.locator('#root *').first().waitFor({ timeout: 10_000 }),
  );

  const hubHits = hub.netViolations();
  const own = netGuard.violations.map((v) => `${v.api} ${v.host}`);
  results.push({
    name: '[AC-10][NFR-REL-01] no non-loopback access by the hub or the runner',
    ok: hubHits.length === 0 && own.length === 0,
    detail: hubHits.length || own.length ? JSON.stringify({ hub: hubHits, runner: own }) : 'none',
  });
} catch (e) {
  results.push({ name: 'offline scan runner', ok: false, detail: (e as Error).stack ?? String(e) });
} finally {
  await browser.close();
  await hub.stop();
}

for (const r of results)
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
if (rec) {
  const allowed = [...rec.allowed.entries()].map(([k, v]) => `${k}:${v}`).join(' ');
  console.log(`loopback requests allowed: ${allowed}`);
}
const failed = results.filter((r) => !r.ok);
const total = ((performance.now() - t0) / 1000).toFixed(1);
if (failed.length) {
  console.log(`--- hub logs (tail) ---\n${hub.logTail(30)}`);
  console.log(`offline scan: ${failed.length} of ${results.length} checks FAILED in ${total} s`);
  process.exit(1);
}
await hub.dispose();
console.log(
  `offline scan: ${results.length} checks passed in ${total} s (channel ${channel || 'chromium'})`,
);
