/**
 * UI8-03: GSAP on the Overview, on the production build against its own real hub (free port, temp
 * data dir) with thirty devices in two groups.
 */
import { randomBytes } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';
import { expect, test } from './support.js';

/* The harness compiles without the DOM lib; these callbacks run in the browser. */
/* eslint-disable @typescript-eslint/no-explicit-any -- browser-side callbacks */
declare const window: any;
declare const document: any;
declare const localStorage: any;
declare const getComputedStyle: any;
declare const MutationObserver: any;
declare const PerformanceObserver: any;
declare const requestAnimationFrame: any;

let hub: HubProcess;
let api: APIRequestContext;
const password = `pw-${randomBytes(9).toString('base64url')}`;
const COUNT = 30;
const lamps: { id: string; name: string }[] = [];
const nameOf = (i: number) => `Glide Lamp ${String(i).padStart(2, '0')}`;

test.beforeAll(async ({ playwright }) => {
  hub = await startHub({ seed: 7, bootstrap: { username: 'glide', password } });
  api = await playwright.request.newContext({
    baseURL: hub.url,
    extraHTTPHeaders: { Origin: hub.url },
  });
  const login = await api.post('/api/v1/auth/login', {
    data: { username: 'glide', password, clientType: 'web' },
  });
  expect(login.ok()).toBe(true);
  const profiles = (await (await api.get('/api/v1/simulator/profiles')).json()) as {
    items: { profile: string; type: string; capabilities: unknown[]; defaultConfig: object }[];
  };
  const p = profiles.items.find((x) => x.profile === 'light')!;
  for (let i = 1; i <= COUNT; i += 1) {
    const res = await api.post('/api/v1/devices', {
      data: {
        name: nameOf(i),
        type: p.type,
        connection: 'simulator',
        capabilities: p.capabilities,
        adapterConfig: p.defaultConfig,
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    lamps.push({ id: ((await res.json()) as { id: string }).id, name: nameOf(i) });
  }
  // Every other lamp in "Porch", so that grouping by Group reorders the cards.
  const group = await api.post('/api/v1/groups', {
    data: { name: 'Porch', deviceIds: lamps.filter((_, i) => i % 2 === 1).map((l) => l.id) },
  });
  expect(group.ok(), await group.text()).toBe(true);
});
test.afterAll(async () => {
  await api?.dispose();
  await hub?.dispose();
});

/**
 * Signs the page in and records, in the page: CSP violations, layout shifts, every greeting split, and every
 * card transform (how many at once, whether anything but a translation was used).
 */
async function setUp(page: Page, o: { motion?: 'full' | 'reduced' } = {}) {
  // One login for the file (the hub allows ten a minute): every page borrows its cookie.
  await page.context().addCookies((await api.storageState()).cookies);
  await page.addInitScript((motion) => {
    if (motion) localStorage.setItem('nexus-motion', motion);
    localStorage.setItem('nexus-tour-dashboard', 'done');
    const log = { csp: [] as string[], cls: 0, splits: [] as string[], max: 0, frames: 0, odd: '' };
    window.__log = log;
    document.addEventListener('securitypolicyviolation', (e: any) =>
      log.csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
    new PerformanceObserver((list: any) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) log.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    new MutationObserver((records: any[]) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n.className !== 'visually-hidden' || !r.target.matches?.('.stage__greeting'))
            continue;
          // What a screen reader gets while the words are apart.
          const copy = r.target.cloneNode(true);
          copy.querySelectorAll('[aria-hidden="true"]').forEach((x: any) => x.remove());
          log.splits.push(copy.textContent.trim());
        }
      }
    }).observe(document, { childList: true, subtree: true });
    const sample = () => {
      let moving = 0;
      for (const cell of document.querySelectorAll('.device-cell')) {
        const t = cell.style.transform;
        if (!t) continue;
        moving += 1;
        if (!/^translate(3d)?\([^)]*\)$/.test(t) || cell.style.opacity || cell.style.width)
          log.odd = cell.style.cssText;
      }
      if (moving) log.frames += 1;
      log.max = Math.max(log.max, moving);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, o.motion ?? null);
  const scripts: string[] = [];
  page.on('response', (r) => {
    if (r.request().resourceType() === 'script') scripts.push(r.url());
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { scripts, errors };
}

interface Log {
  csp: string[];
  cls: number;
  splits: string[];
  max: number;
  frames: number;
  odd: string;
}
const log = (page: Page) => page.evaluate<Log>('window.__log');
const forget = (page: Page) =>
  page.evaluate('Object.assign(window.__log, { max: 0, frames: 0, odd: "", cls: 0 })');
const gsapReady = (page: Page) =>
  page.waitForResponse((r) => /\/assets\/overview-.*\.js$/.test(r.url()));
const cell = (page: Page, i: number) => page.locator(`[data-flip-id="${lamps[i - 1]!.id}"]`);
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search devices' });
/** Cards and panels that still carry a transform. */
const displaced = (page: Page) =>
  page.evaluate<number>(
    `[...document.querySelectorAll('.device-cell, .ov-band > *')]
      .filter((el) => getComputedStyle(el).transform !== 'none').length`,
  );

async function open(page: Page, width = 1280, height = 800): Promise<void> {
  await page.setViewportSize({ width, height });
  const chunk = gsapReady(page);
  await page.goto(`${hub.url}/`);
  await chunk;
  await expect(cell(page, COUNT)).toBeAttached();
}

const toExplorer = async (page: Page) => {
  await search(page).evaluate((el: any) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(900);
};

test.describe('GSAP on Overview (UI8-03)', () => {
  test('[UI8-03] the greeting rises once per page load and is always read as one text', async ({
    page,
  }) => {
    const { errors } = await setUp(page);
    await open(page);
    const greeting = page.locator('.stage__greeting');
    await expect.poll(async () => (await log(page)).splits.length).toBe(1);
    const text = (await log(page)).splits[0]!;
    expect(text).toMatch(/^Good (night|morning|afternoon|evening)$/);
    // Put back as it was rendered: one plain span, nothing hidden.
    await expect.poll(() => greeting.innerHTML(), { timeout: 2000 }).not.toContain('aria');
    await expect(greeting).toHaveText(text);
    await expect(greeting).toMatchAriaSnapshot(`- paragraph: ${text}`);
    await expect(greeting.locator('[data-greeting] *')).toHaveCount(0);

    await page.getByRole('link', { name: 'Activity' }).first().click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Overview' }).first().click();
    await expect(cell(page, 1)).toBeAttached();
    await page.waitForTimeout(600);
    expect((await log(page)).splits).toHaveLength(1);
    expect((await log(page)).csp).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[UI8-03] panels below the fold slide up when scrolled to; the Stage is left alone', async ({
    page,
  }) => {
    const { errors } = await setUp(page);
    await open(page, 375, 700);
    const panels = page.locator('.ov-band > *');
    await expect(panels).toHaveCount(3);
    const offsets = () =>
      panels.evaluateAll((els: any[]) =>
        els.map((el) => new window.DOMMatrix(getComputedStyle(el).transform).m42),
      );
    await expect.poll(offsets).toEqual([24, 24, 24]);
    // GSAP left the Stage alone (its style holds only the app's own --stage-h).
    for (const part of ['.hero', '.stage-wrap', '.dock-slot'])
      expect((await page.locator(part).getAttribute('style')) ?? '').not.toMatch(
        /translate|transform/,
      );
    // The devices are in: from here on nothing may shift. (The load itself is compared below.)
    await forget(page);
    await expect(page.locator('.pin-spacer')).toHaveCount(0);

    for (let i = 0; i < 3; i += 1) {
      await panels.nth(i).evaluate((el: any) => el.scrollIntoView({ block: 'center' }));
      await expect.poll(async () => (await offsets())[i], { timeout: 2000 }).toBe(0);
    }
    // Once: scrolling away and back moves nothing.
    await page.evaluate('window.scrollTo(0, 0)');
    await page.waitForTimeout(500);
    expect(await offsets()).toEqual([0, 0, 0]);
    const seen = await log(page);
    expect(seen.cls).toBeLessThanOrEqual(0.02);
    expect(seen.csp).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[UI8-03] panels already on screen at load do not move; a jump past them still ends them', async ({
    page,
  }) => {
    await setUp(page);
    await open(page, 1440, 2400);
    await page.waitForTimeout(500);
    expect(await displaced(page)).toBe(0);

    await open(page, 375, 700);
    await expect.poll(() => displaced(page)).toBe(3);
    // Straight to the bottom, past all three at once.
    await page.evaluate('window.scrollTo(0, document.body.scrollHeight)');
    await expect.poll(() => displaced(page), { timeout: 3000 }).toBe(0);
  });

  test('[UI8-03] GSAP adds no layout shift to the load, at either size', async ({ page }) => {
    await setUp(page);
    for (const [width, height] of [
      [375, 700],
      [1440, 900],
    ] as const) {
      const cls: number[] = [];
      for (const blocked of [true, false]) {
        await page.unrouteAll();
        if (blocked) await page.route('**/assets/overview-*.js', (r) => r.abort());
        await page.setViewportSize({ width, height });
        await page.goto(`${hub.url}/`);
        await expect(cell(page, COUNT)).toBeAttached();
        await page.waitForTimeout(1500);
        cls.push((await log(page)).cls);
      }
      expect(cls[1]! - cls[0]!, `${width}: ${cls.join(' -> ')}`).toBeLessThanOrEqual(0.02);
    }
  });

  test('[UI8-03] Category and Group glide the cards, 24 at most, by position only', async ({
    page,
  }) => {
    const { errors } = await setUp(page);
    await open(page, 1440, 3200);
    await page.waitForTimeout(500);
    for (const name of ['Group', 'Category']) {
      await forget(page);
      const button = page.getByRole('button', { name, exact: true });
      await button.click();
      await page.waitForTimeout(900);
      const seen = await log(page);
      expect(seen.max, name).toBeGreaterThan(5);
      expect(seen.max, name).toBeLessThanOrEqual(24);
      expect(seen.odd).toBe('');
      expect(await displaced(page)).toBe(0);
      await expect(button).toBeFocused();
    }
    expect((await log(page)).csp).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[UI8-03] search, fast typing and Show keep focus and selection, and end in place', async ({
    page,
  }) => {
    const { errors } = await setUp(page);
    await open(page, 1280, 900);
    await toExplorer(page);
    const box = cell(page, 25).getByRole('checkbox', { name: `Choose ${lamps[24]!.name}` });
    await box.check();
    await search(page).click();
    await forget(page);
    await search(page).pressSequentially('Lamp 25', { delay: 15 });
    await expect(search(page)).toBeFocused();
    await expect(search(page)).toHaveValue('Lamp 25');
    await expect(page.locator('.device-cell')).toHaveCount(1);
    await expect(box).toBeChecked();
    await expect.poll(() => displaced(page), { timeout: 1500 }).toBe(0);
    let seen = await log(page);
    expect(seen.frames).toBeGreaterThan(0);
    expect(seen.odd).toBe('');

    // And back again, faster than a glide lasts.
    for (let i = 0; i < 7; i += 1) await search(page).press('Backspace', { delay: 10 });
    await expect(page.locator('.device-cell')).toHaveCount(COUNT);
    await expect(box).toBeChecked();
    await expect(search(page)).toBeFocused();
    await expect.poll(() => displaced(page), { timeout: 1500 }).toBe(0);

    // "Show" lives in the URL; the page does not jump and the cards end in place.
    await search(page).fill('Lamp 2');
    await page.waitForTimeout(700);
    const show = page.getByRole('combobox', { name: 'Show' });
    await show.click();
    await page.getByRole('option', { name: /^Lights/ }).click();
    await expect(page).toHaveURL(/show=lights/);
    await expect.poll(() => displaced(page), { timeout: 1500 }).toBe(0);
    seen = await log(page);
    expect(seen.max).toBeLessThanOrEqual(24);
    expect(seen.csp).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[UI8-03] a live update and a rename during a glide are not disturbed', async ({ page }) => {
    const { errors } = await setUp(page);
    await open(page, 1280, 900);
    await toExplorer(page);
    await forget(page);
    // Lamps 10 to 19 move to the front; the rename arrives while they travel.
    await search(page).fill('Lamp 1');
    const res = await api.patch(`/api/v1/devices/${lamps[11]!.id}`, {
      data: { name: 'Glide Lamp 12 porch' },
    });
    expect(res.ok(), await res.text()).toBe(true);
    await expect(cell(page, 12).getByRole('heading')).toHaveText('Glide Lamp 12 porch');
    await expect.poll(() => displaced(page), { timeout: 1500 }).toBe(0);
    await expect(search(page)).toBeFocused();
    expect((await log(page)).frames).toBeGreaterThan(0);

    // Renaming in the card while the cards are on their way.
    await search(page).fill('');
    await cell(page, 3).getByRole('checkbox').check();
    await page.keyboard.press('F2');
    const input = page.getByRole('textbox', { name: `Name of ${lamps[2]!.name}` });
    await input.fill('Glide Lamp 03 hall');
    await expect.poll(() => displaced(page), { timeout: 1500 }).toBe(0);
    await expect(input).toBeFocused();
    await input.press('Enter');
    await expect(cell(page, 3).getByRole('heading')).toHaveText('Glide Lamp 03 hall');
    expect(errors).toEqual([]);

    for (const [i, name] of [
      [2, lamps[2]!.name],
      [11, lamps[11]!.name],
    ] as const)
      await api.patch(`/api/v1/devices/${lamps[i]!.id}`, { data: { name } });
  });

  test('[UI8-03] reduced motion, by OS or in the app, never downloads GSAP', async ({ page }) => {
    for (const how of ['os', 'app'] as const) {
      // Off the hub first: the open page would load GSAP the moment the OS setting changes.
      await page.goto('about:blank');
      await page.emulateMedia({ reducedMotion: how === 'os' ? 'reduce' : 'no-preference' });
      const { scripts, errors } = await setUp(page, how === 'app' ? { motion: 'reduced' } : {});
      await page.setViewportSize({ width: 375, height: 700 });
      await page.goto(`${hub.url}/`);
      await expect(cell(page, COUNT)).toBeAttached();
      await search(page).fill('Lamp 1');
      await page.getByRole('button', { name: 'Group', exact: true }).click();
      await page.waitForLoadState('networkidle');
      expect(await displaced(page), how).toBe(0);
      expect((await log(page)).splits).toEqual([]);
      for (const url of scripts) {
        expect(url, how).not.toMatch(/\/(overview|Flip)-[^/]*\.js$/);
        const body = await (await page.request.get(url)).text();
        expect(body.includes('ScrollTrigger'), `${how}: ${url}`).toBe(false);
      }
      expect(errors).toEqual([]);
    }
  });

  test('[UI8-03] with the GSAP chunk blocked, everything is there and works', async ({ page }) => {
    const { errors } = await setUp(page);
    let blocked = 0;
    await page.route('**/assets/overview-*.js', (r) => {
      blocked += 1;
      return r.abort();
    });
    await page.setViewportSize({ width: 375, height: 700 });
    await page.goto(`${hub.url}/`);
    await expect(cell(page, COUNT)).toBeAttached();
    await expect.poll(() => blocked).toBeGreaterThan(0);
    await expect(page.locator('.stage__greeting')).toHaveText(/^Good /);
    await expect(page.locator('.stage__greeting')).toBeVisible();
    await search(page).fill('Lamp 07');
    await expect(cell(page, 7)).toBeVisible();
    await expect(page.locator('.device-cell')).toHaveCount(1);
    await page.getByRole('button', { name: 'Group', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Ungrouped' })).toBeVisible();
    expect(await displaced(page)).toBe(0);
    expect((await log(page)).csp).toEqual([]);
    expect(errors).toEqual([]);
  });
});
