/**
 * UI6-02: lazy chunks requested while the hub is unreachable, on the production build. Each test
 * runs its own hub (free port, temp data dir), so stopping it cannot disturb the other specs.
 */
import { randomBytes } from 'node:crypto';
import type { Page, WebSocketRoute } from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';
import { expect, test } from './support.js';

/* The harness compiles without the DOM lib; the evaluate callback runs in the browser. */
declare const document: {
  querySelectorAll(selector: string): Iterable<{ href: string; sheet: unknown }>;
};

const TITLE = "This part of AIROID couldn't load";
/** The web client backs off 0.5 s doubling up to 30 s, ±20 %. */
const BACK_ONLINE_MS = 45_000;

const hubs: HubProcess[] = [];
test.afterEach(async () => {
  await Promise.all(hubs.splice(0).map((h) => h.dispose()));
});

/** An own hub with a signed-in page on it. */
async function signedIn(page: Page): Promise<HubProcess> {
  const password = `pw-${randomBytes(9).toString('base64url')}`;
  const hub = await startHub({ seed: 7, bootstrap: { username: 'lazy', password } });
  hubs.push(hub);
  await page.context().clearCookies();
  const login = await page.request.post(`${hub.url}/api/v1/auth/login`, {
    headers: { Origin: hub.url },
    data: { username: 'lazy', password, clientType: 'web' },
  });
  expect(login.ok()).toBe(true);
  return hub;
}

const sync = (page: Page) => page.locator('.sync[data-status]');

/** The stylesheets of the lazy pages are applied, not merely linked. */
const lazyStylesApplied = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('link[rel="stylesheet"]')].some(
      (l) => l.href.includes('/assets/pages-b-') && !!l.sheet,
    ),
  );

/** Loads Overview, stops the hub and opens the Activity route, whose chunk was never fetched. */
async function openActivityWithoutHub(page: Page, hub: HubProcess) {
  await page.goto(`${hub.url}/`);
  await expect(sync(page)).toHaveAttribute('data-status', 'online');
  await hub.stop();
  await expect(sync(page)).toHaveAttribute('data-status', 'reconnecting');
  await page.getByRole('link', { name: 'Activity' }).first().click();

  // The rail stays expanded over the page while the pointer rests on it.
  await page.mouse.move(900, 500);

  const heading = page.getByRole('heading', { name: TITLE });
  await expect(heading, 'an inline error, not a blank page').toBeVisible();
  await expect(page.getByRole('alert').filter({ has: heading })).toBeFocused();
  await expect(page.getByText('The hub is unreachable.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Overview' }).first()).toBeVisible();
  await expect(sync(page)).toBeVisible();
}

test.describe('Lazy chunks while the hub is away (UI6-02)', () => {
  test('the route recovers by itself when the hub comes back', async ({ page }) => {
    test.setTimeout(90_000);
    const hub = await signedIn(page);
    await openActivityWithoutHub(page, hub);

    await hub.restart();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible({
      timeout: BACK_ONLINE_MS,
    });
    await expect(page.getByRole('heading', { name: TITLE })).toHaveCount(0);
    expect(await lazyStylesApplied(page)).toBe(true);
  });

  test('"Try again" loads the route once the hub is back', async ({ page }) => {
    const hub = await signedIn(page);
    // Held closed after the restart, so only the button can bring the page back.
    const gate = { open: true };
    await page.routeWebSocket(/\/api\/v1\/ws$/, (ws: WebSocketRoute) => {
      if (gate.open) ws.connectToServer();
      else void ws.close({ code: 1012, reason: 'held off by the test' });
    });
    await openActivityWithoutHub(page, hub);
    gate.open = false;

    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible();

    await hub.restart();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    expect(await lazyStylesApplied(page)).toBe(true);
  });

  test('a failed chart chunk stays inside the chart frame', async ({ page }) => {
    const hub = await signedIn(page);
    const profiles = (await (
      await page.request.get(`${hub.url}/api/v1/simulator/profiles`)
    ).json()) as { items: Array<Record<string, unknown> & { profile: string }> };
    const light = profiles.items.find((p) => p.profile === 'light')!;
    const created = await page.request.post(`${hub.url}/api/v1/devices`, {
      headers: { Origin: hub.url },
      data: {
        name: 'Chart lamp',
        type: light.type,
        connection: 'simulator',
        capabilities: light.capabilities,
        adapterConfig: light.defaultConfig,
        initialState: light.defaultState,
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const chunk = /\/assets\/EChartImpl-[^/]+\.js/;
    await page.route(chunk, (route) => route.abort('connectionrefused'));

    await page.goto(`${hub.url}/`);
    const error = page.getByText("This chart couldn't load.").first();
    await expect(error).toBeVisible();
    await expect(page.locator('.chart-frame').filter({ has: error })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: TITLE })).toHaveCount(0);

    // The first connect of a page load is not a hub "coming back": no retry has run.
    await expect(sync(page)).toHaveAttribute('data-status', 'online');
    await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0);

    await page.unroute(chunk);
    await page.locator('.load-error--chart button').first().click();
    await expect(page.locator('.chart-frame canvas').first()).toBeVisible();
    await expect(page.getByText("This chart couldn't load.")).toHaveCount(0);
  });
});
