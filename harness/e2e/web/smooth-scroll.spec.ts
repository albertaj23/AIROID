/**
 * UI8-01: smooth scrolling (Lenis) and page turning on the production build, against its own real
 * hub (free port, temp data dir), with real wheel input.
 */
import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';
import { expect, test } from './support.js';

/* The harness compiles without the DOM lib; these callbacks run in the browser. */
/* eslint-disable @typescript-eslint/no-explicit-any -- browser-side callbacks */
declare const window: any;
declare const document: any;
declare const localStorage: any;

let hub: HubProcess;
const password = `pw-${randomBytes(9).toString('base64url')}`;
const lamps: { id: string; name: string }[] = [];

test.beforeAll(async ({ playwright }) => {
  hub = await startHub({ seed: 7, bootstrap: { username: 'scroll', password } });
  const api = await playwright.request.newContext({ baseURL: hub.url });
  const headers = { Origin: hub.url };
  const login = await api.post('/api/v1/auth/login', {
    headers,
    data: { username: 'scroll', password, clientType: 'web' },
  });
  expect(login.ok()).toBe(true);
  const profiles = (await (await api.get('/api/v1/simulator/profiles')).json()) as {
    items: { profile: string; type: string; capabilities: unknown[]; defaultConfig: object }[];
  };
  const p = profiles.items.find((x) => x.profile === 'light')!;
  for (let i = 1; i <= 14; i += 1) {
    const name = `Scroll Lamp ${String(i).padStart(2, '0')}`;
    const res = await api.post('/api/v1/devices', {
      headers,
      data: {
        name,
        type: p.type,
        connection: 'simulator',
        capabilities: p.capabilities,
        adapterConfig: p.defaultConfig,
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    lamps.push({ id: ((await res.json()) as { id: string }).id, name });
  }
  await api.dispose();
});
test.afterAll(async () => {
  await hub?.dispose();
});

/** Signs in on this file's hub and records CSP violations and every script requested. */
async function setUp(page: Page, o: { motion?: 'full' | 'reduced' } = {}) {
  await page.context().clearCookies();
  const login = await page.request.post(`${hub.url}/api/v1/auth/login`, {
    headers: { Origin: hub.url },
    data: { username: 'scroll', password, clientType: 'web' },
  });
  expect(login.ok()).toBe(true);
  await page.addInitScript((motion) => {
    if (motion && !localStorage.getItem('nexus-motion'))
      localStorage.setItem('nexus-motion', motion);
    localStorage.setItem('nexus-tour-dashboard', 'done');
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e: any) =>
      window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  }, o.motion ?? null);
  const scripts: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url());
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { scripts, errors };
}

const scrollY = (page: Page) => page.evaluate<number>('Math.round(window.scrollY)');
const html = (page: Page) => page.locator('html');
const csp = (page: Page) => page.evaluate<string[]>('window.__csp');

/** Waits until the page has stood still for a few frames. */
async function settled(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await scrollY(page);
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [200] },
    )
    .toBe(true);
  return last;
}

async function openOverview(page: Page, height = 640, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${hub.url}/`);
  await expect(page.getByRole('button', { name: `Quick view: ${lamps[13]!.name}` })).toBeAttached();
}

const wheel = async (page: Page, dy: number) => {
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, dy);
};

test.describe('Smooth scrolling (UI8-01)', () => {
  test('[UI8-01] the wheel glides, and Back in the middle of a glide restores the position', async ({
    page,
  }) => {
    const { errors } = await setUp(page);
    await openOverview(page);
    await expect(html(page)).toHaveClass(/\blenis\b/);

    // A glide: the page is still on its way shortly after one wheel step, then arrives.
    await wheel(page, 900);
    await page.waitForTimeout(60);
    const early = await scrollY(page);
    const rested = await settled(page);
    expect(early).toBeLessThan(rested);
    expect(rested).toBe(900);

    // Leave for another page, wheel there and go back while that glide is still running.
    await page.getByRole('link', { name: 'Activity' }).first().click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    await expect.poll(() => scrollY(page)).toBe(0);
    await wheel(page, 600);
    await page.waitForTimeout(40);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeAttached();
    await expect.poll(() => scrollY(page)).toBe(900);
    await page.waitForTimeout(700);
    expect(await scrollY(page)).toBe(900);

    // And with the glide on the page that has the position: Back returns to where it was left.
    await wheel(page, 500);
    await page.waitForTimeout(80);
    await page.getByRole('link', { name: 'Activity' }).first().click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    await page.waitForTimeout(600);
    expect(await scrollY(page), 'the glide does not carry on over the next page').toBe(0);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeAttached();
    const back = await settled(page);
    expect(back).toBeGreaterThan(900);
    expect(back).toBeLessThanOrEqual(1400);
    expect(await csp(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[UI8-01] Back from a short device page restores the Overview position', async ({
    page,
  }) => {
    await setUp(page);
    await openOverview(page);
    await wheel(page, 1400);
    const left = await settled(page);
    expect(left).toBeGreaterThan(1000);
    await page.evaluate((id) => {
      window.history.pushState({ idx: 99, key: 'short', usr: null }, '', `/devices/${id}`);
      window.dispatchEvent(new window.PopStateEvent('popstate'));
    }, lamps[0]!.id);
    await expect(page.getByRole('heading', { name: lamps[0]!.name, level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeAttached();
    await expect.poll(() => scrollY(page)).toBe(left);
  });

  test('[UI8-01] the page stays put behind an open sheet and a confirm dialog', async ({
    page,
  }) => {
    for (const motion of ['full', 'reduced'] as const) {
      await page.context().clearCookies();
      await setUp(page);
      await openOverview(page, 520);
      await page.evaluate((m) => localStorage.setItem('nexus-motion', m), motion);
      await page.reload();
      const opener = page.getByRole('button', { name: `Quick view: ${lamps[5]!.name}` });
      await opener.scrollIntoViewIfNeeded();
      const before = await settled(page);
      expect(before).toBeGreaterThan(100);
      await opener.click();
      const sheet = page.getByRole('dialog', { name: lamps[5]!.name });
      await expect(sheet).toBeVisible();
      await expect(html(page)).toHaveClass(/scroll-locked/);
      const at = await scrollY(page);
      for (const [x, y] of [
        [20, 260],
        [640, 300],
      ] as const) {
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, 700);
        await page.mouse.wheel(0, 700);
      }
      await page.waitForTimeout(600);
      expect(await scrollY(page), motion).toBe(at);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(html(page)).not.toHaveClass(/scroll-locked/);
      await wheel(page, 300);
      await expect.poll(() => scrollY(page)).toBeGreaterThan(at);
    }

    // The confirm dialog on a device page.
    await page.goto(`${hub.url}/devices/${lamps[1]!.id}`);
    await page.getByRole('button', { name: 'Remove', exact: true }).scrollIntoViewIfNeeded();
    const at = await settled(page);
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await wheel(page, -600);
    await page.waitForTimeout(600);
    expect(await scrollY(page)).toBe(at);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await wheel(page, -300);
    await expect.poll(() => scrollY(page)).toBeLessThan(at);
  });

  test('[UI8-01] inner lists scroll by themselves', async ({ page }) => {
    await setUp(page);
    await openOverview(page, 480);
    await page.keyboard.press('Control+k');
    const list = page.getByRole('dialog').getByRole('listbox');
    await expect(list).toBeVisible();
    // The element that really scrolls is the listbox or a box around it.
    const top = () =>
      list.evaluate((el: any) => {
        for (let n = el; n; n = n.parentElement) if (n.scrollTop > 0) return n.scrollTop;
        return 0;
      });
    const at = await scrollY(page);
    await list.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(top).toBeGreaterThan(100);
    expect(await scrollY(page)).toBe(at);
  });

  test('[UI8-01] dragging to the edge of the window scrolls the page', async ({ page }) => {
    await setUp(page);
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(`${hub.url}/groups`);
    await expect(html(page)).toHaveClass(/\blenis\b/);
    const chip = page.getByRole('button', { name: `Drag ${lamps[0]!.name}`, exact: true });
    await chip.hover();
    const box = (await chip.boundingBox())!;
    const from = await settled(page);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 6, { steps: 3 });
    await page.mouse.move(box.x + box.width / 2, 595, { steps: 8 });
    await expect.poll(() => scrollY(page)).toBeGreaterThan(from + 100);
    await page.mouse.move(box.x + box.width / 2, 300, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
  });

  test('[UI8-01] reduced motion, by OS or in the app, never downloads Lenis', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const os = await setUp(page);
    await openOverview(page);
    await page.waitForLoadState('networkidle');
    await page.getByRole('link', { name: 'Activity' }).first().click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    expect(os.scripts.filter((u) => /\/lenis-/.test(u))).toEqual([]);
    await expect(html(page)).not.toHaveClass(/\blenis\b/);

    // Saved first: with the OS setting off and no preference yet, the open page would load Lenis.
    await page.evaluate("localStorage.setItem('nexus-motion', 'reduced')");
    await page.reload();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    os.scripts.length = 0;
    await openOverview(page);
    await page.waitForLoadState('networkidle');
    expect(os.scripts.filter((u) => /\/lenis-/.test(u))).toEqual([]);
    await expect(html(page)).not.toHaveClass(/\blenis\b/);

    // Turning motion back on creates it, live; turning it off again destroys it.
    const prefs = page.getByRole('button', { name: 'Preferences' });
    await prefs.click();
    await page.getByRole('radio', { name: 'Full' }).check();
    await expect(html(page)).toHaveClass(/\blenis\b/);
    await page.getByRole('radio', { name: 'Reduced' }).check();
    await expect(html(page)).not.toHaveClass(/\blenis\b/);
  });

  test('[UI8-01] with the Lenis chunk blocked, everything still works', async ({ page }) => {
    const { errors } = await setUp(page);
    await page.route('**/assets/lenis-*.js', (r) => r.abort());
    await openOverview(page);
    await wheel(page, 800);
    await expect.poll(() => scrollY(page)).toBe(800);
    await expect(html(page)).not.toHaveClass(/\blenis\b/);
    await page.getByRole('link', { name: 'Activity' }).first().click();
    await expect.poll(() => scrollY(page)).toBe(0);
    await page.goBack();
    await expect.poll(() => scrollY(page)).toBe(800);
    expect(await csp(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[UI8-01] page turning: rail direction, and previous and next device', async ({ page }) => {
    const { errors } = await setUp(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${hub.url}/devices/${lamps[0]!.id}`);
    const title = (i: number) => page.getByRole('heading', { name: lamps[i]!.name, level: 1 });
    const route = page.locator('[data-route-transition]');
    await expect(title(0)).toBeVisible();
    await page.getByRole('button', { name: `Next device: ${lamps[1]!.name}` }).click();
    await expect(title(1)).toBeVisible();
    await expect(route).toHaveAttribute('data-from', '32');
    expect(
      await page.evaluate('document.documentElement.scrollWidth - window.innerWidth'),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press(']');
    await expect(title(2)).toBeVisible();
    await page.keyboard.press('[');
    await expect(title(1)).toBeVisible();
    await expect(route).toHaveAttribute('data-from', '-32');
    // Back plays the last turn the other way round.
    await page.goBack();
    await expect(title(2)).toBeVisible();
    await expect(route).toHaveAttribute('data-from', '32');

    await page.getByRole('link', { name: 'Activity' }).first().click();
    await expect(route).toHaveAttribute('data-from', '24');
    await page.getByRole('link', { name: 'Groups' }).first().click();
    await expect(route).toHaveAttribute('data-from', '-24');
    expect(await csp(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
