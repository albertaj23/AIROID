/**
 * G8 chaos (TST-001; AC-13, EXECUTION_PLAN §7.1 "server restart and reconnect"): the dashboard
 * against a hub that goes away and comes back on the same port and data dir, through the restart
 * hook in src/e2e-setup.ts (src/chaos/hub-control.ts).
 *
 * Runs in the `chromium` project with the WEB-006 specs. It shares their hub, so it always leaves
 * the hub running; sessions live in SQLite and survive the restart.
 *
 * Determinism: after the restart the page's socket is held off (routeWebSocket) while the hub
 * state changes, so the only way the page can learn it is the resync snapshot on reconnect. Then
 * a change after the reconnect must arrive as an event. FINDING TST-001-F3 is reproduced with a
 * forced order (an event that overtakes the post-restart snapshot).
 */
import type { APIRequestContext, Page, WebSocketRoute } from '@playwright/test';
import { controlHub } from '../../src/chaos/hub-control.js';
import { HUB_URL, expect, test, unique } from '../web/support.js';

/** The web client backs off 0.5 s doubling up to 30 s, ±20 %. */
const BACK_ONLINE_MS = 20_000;
const WS = /\/api\/v1\/ws$/;

async function createLight(request: APIRequestContext, name: string): Promise<string> {
  const profiles = (await (await request.get('/api/v1/simulator/profiles')).json()) as {
    items: Array<Record<string, unknown> & { profile: string }>;
  };
  const light = profiles.items.find((p) => p.profile === 'light')!;
  const res = await request.post('/api/v1/devices', {
    headers: { Origin: HUB_URL },
    data: {
      name,
      type: light.type,
      connection: 'simulator',
      capabilities: light.capabilities,
      adapterConfig: { ...(light.defaultConfig as object), latencyMs: 5 },
      initialState: { ...(light.defaultState as object), power: false },
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function bootId(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/v1/server/info');
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { bootId: string }).bootId;
}

async function setPower(request: APIRequestContext, id: string, value: boolean) {
  const res = await request.post(`/api/v1/devices/${id}/commands`, {
    headers: { Origin: HUB_URL },
    data: { type: 'set', capability: 'power', value },
  });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { resultVersion: number }).resultVersion;
}

const indicator = (page: Page) => page.locator('.sync[data-status]');

/** Lets the page's socket through, or refuses it (closed at once, as if the hub were down). */
async function gateWebSocket(page: Page) {
  const gate = { open: false };
  await page.routeWebSocket(WS, (ws: WebSocketRoute) => {
    if (gate.open) ws.connectToServer();
    else void ws.close({ code: 1012, reason: 'held off by the test' });
  });
  return gate;
}

/** Collects the `device:updated` versions the page receives for one device. */
function watchFrames(page: Page, deviceId: string) {
  const seen: Array<{ version: number; power: unknown }> = [];
  page.on('websocket', (ws) =>
    ws.on('framereceived', (f) => {
      const m = JSON.parse(String(f.payload)) as {
        type: string;
        data?: { state?: { deviceId: string; version: number; reported: { power?: unknown } } };
      };
      const s = m.data?.state;
      if (m.type === 'device:updated' && s?.deviceId === deviceId)
        seen.push({ version: s.version, power: s.reported.power });
    }),
  );
  return seen;
}

test.describe('Chaos: hub restart (G8, TST-001) @realtime', () => {
  test.afterEach(async () => {
    // Never leave the shared hub down for the next spec.
    await controlHub('start');
  });

  for (const how of ['stop', 'kill'] as const) {
    test(`[AC-13][FR-RT-03][FR-RT-04][FR-UI-07] hub ${how === 'stop' ? 'restart' : 'crash (SIGKILL)'}: "Reconnecting…", then "Live" with the hub's current data @realtime`, async ({
      page,
      request,
    }) => {
      const name = unique(`E2E Restart ${how}`);
      const id = await createLight(request, name);
      const gate = await gateWebSocket(page);
      gate.open = true;
      await page.goto(`/devices/${id}`);
      await expect(indicator(page)).toHaveAttribute('data-status', 'online');
      await expect(indicator(page)).toContainText('Live');
      const power = page.getByRole('switch', { name: 'Power' });
      await expect(power).toHaveAttribute('aria-checked', 'false');
      const before = await bootId(request);

      gate.open = false; // the page may not reconnect until the state below has changed
      expect((await controlHub(how)).running).toBe(false);
      await expect(indicator(page)).toHaveAttribute('data-status', 'reconnecting');
      await expect(indicator(page)).toContainText('Reconnecting…');
      await expect(power, 'the page keeps what it last knew').toHaveAttribute(
        'aria-checked',
        'false',
      );

      expect((await controlHub('start')).running).toBe(true);
      expect(await bootId(request)).not.toBe(before);
      await setPower(request, id, true); // the page cannot get this as an event
      await expect(indicator(page)).toHaveAttribute('data-status', 'reconnecting');

      gate.open = true;
      await expect(indicator(page)).toHaveAttribute('data-status', 'online', {
        timeout: BACK_ONLINE_MS,
      });
      await expect(indicator(page)).toContainText('Live');
      await expect(power, 'resynced from the snapshot').toHaveAttribute('aria-checked', 'true');

      // Live again: a change after the reconnect arrives as an event, without a reload.
      await setPower(request, id, false);
      await expect(power).toHaveAttribute('aria-checked', 'false', { timeout: 2_000 });

      // The dashboard lists exactly the hub's devices.
      await page.getByRole('link', { name: 'Overview' }).click();
      const res = await request.get('/api/v1/devices');
      const count = ((await res.json()) as { items: unknown[] }).items.length;
      await expect(page.getByRole('article', { name })).toBeVisible();
      await expect(page.getByRole('article')).toHaveCount(count);
    });
  }

  // TST-001-F3 (web, fixed in DeviceStore: early state is held until the device arrives). After a bootId change the store is reset
  // and a snapshot is requested; a `device:updated` that arrives before that snapshot lands is
  // dropped (`DeviceStore.applyState`: "unknown device: the next snapshot brings it"). But the
  // snapshot in flight can be OLDER than the event, so the page ends on the stale state until the
  // next change. Seen live in about 1 run of 6 of the restart test without the gate above. Here the
  // order is forced: the snapshot is taken, the command runs, its event reaches the page, and only
  // then is the (older) snapshot delivered. Android keeps such early state (DeviceStore holds state
  // that arrives before its device) and is not affected. Remove test.fail once the web keeps it.
  test('[FR-RT-04][FR-RT-05] TST-001-F3 (fixed): an event that overtakes the post-restart snapshot is not lost @realtime', async ({
    page,
    request,
  }) => {
    const id = await createLight(request, unique('E2E Overtake'));
    const gate = await gateWebSocket(page);
    gate.open = true;
    const frames = watchFrames(page, id);
    await page.goto(`/devices/${id}`);
    await expect(indicator(page)).toHaveAttribute('data-status', 'online');
    const power = page.getByRole('switch', { name: 'Power' });
    await expect(power).toHaveAttribute('aria-checked', 'false');

    // After the restart, hold the first snapshot: take it from the hub, run the command, wait
    // until its event reached the page, then deliver the (now older) snapshot.
    const armed = { on: false, done: false };
    await page.route('**/api/v1/devices?include=state', async (route) => {
      if (!armed.on || armed.done) return route.continue();
      armed.done = true;
      const old = await route.fetch();
      const version = await setPower(request, id, true);
      await expect
        .poll(() => frames.some((f) => f.version >= version && f.power === true), {
          message: 'the event reached the page before the snapshot',
          timeout: 5_000,
        })
        .toBe(true);
      await route.fulfill({ response: old });
    });

    gate.open = false;
    await controlHub('restart');
    armed.on = true;
    gate.open = true;
    await expect(indicator(page)).toHaveAttribute('data-status', 'online', {
      timeout: BACK_ONLINE_MS,
    });
    expect(armed.done, 'the snapshot was held').toBe(true);
    await expect(power, 'the newer event wins over the older snapshot').toHaveAttribute(
      'aria-checked',
      'true',
      { timeout: 3_000 },
    );
  });
});
