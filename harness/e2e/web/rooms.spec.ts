/**
 * UI8-04: Rooms and the Overview's load stability, on the production build against its own real
 * hub (free port, temp data dir). One account, devices added as the file goes: layout shift is
 * measured with 1, 5, 12 and 30 lamps, then the rooms are used with a mouse, keys and touch.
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
declare const PerformanceObserver: any;

let hub: HubProcess;
let api: APIRequestContext;
const password = `pw-${randomBytes(9).toString('base64url')}`;
const lamps: { id: string; name: string }[] = [];
const rooms = { den: '', hall: '' };
const LONG = 'Longroomnamewithnoplacetobreakit'.repeat(2);
const SIZES = [
  [375, 700],
  [1440, 2400],
  [1440, 900],
] as const;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }) => {
  hub = await startHub({ seed: 7, bootstrap: { username: 'rooms', password } });
  api = await playwright.request.newContext({
    baseURL: hub.url,
    extraHTTPHeaders: { Origin: hub.url },
  });
  const login = await api.post('/api/v1/auth/login', {
    data: { username: 'rooms', password, clientType: 'web' },
  });
  expect(login.ok()).toBe(true);
});
test.afterAll(async () => {
  await api?.dispose();
  await hub?.dispose();
});

/** Adds lamps until there are `count`. */
async function fill(count: number): Promise<void> {
  const profiles = (await (await api.get('/api/v1/simulator/profiles')).json()) as {
    items: { profile: string; type: string; capabilities: unknown[]; defaultConfig: object }[];
  };
  const p = profiles.items.find((x) => x.profile === 'light')!;
  while (lamps.length < count) {
    const name = `Room Lamp ${String(lamps.length + 1).padStart(2, '0')}`;
    const res = await api.post('/api/v1/devices', {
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
}

async function group(name: string, ids: string[]): Promise<string> {
  const res = await api.post('/api/v1/groups', { data: { name, deviceIds: ids } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

interface Log {
  csp: string[];
  cls: number;
}

/** Signs the page in and records CSP violations, layout shifts and command requests. */
async function setUp(page: Page) {
  await page.context().addCookies((await api.storageState()).cookies);
  await page.addInitScript(() => {
    localStorage.setItem('nexus-tour-dashboard', 'done');
    const log = { csp: [] as string[], cls: 0 };
    window.__log = log;
    document.addEventListener('securitypolicyviolation', (e: any) =>
      log.csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
    new PerformanceObserver((list: any) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) log.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const commands: unknown[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/commands')) commands.push(r.postDataJSON());
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { commands, errors };
}

const log = (page: Page) => page.evaluate<Log>('window.__log');
const sideways = (page: Page) =>
  page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
const view = (page: Page) => page.getByRole('region', { name: 'Rooms', exact: true });
const strip = (page: Page) => page.getByRole('region', { name: 'Room pages' });
const chosen = (page: Page) => page.getByRole('tab', { selected: true });
const sw = (page: Page, i: number) =>
  view(page).getByRole('switch', { name: `Power, ${lamps[i]!.name}` });
const slider = (page: Page, i: number) =>
  view(page).getByRole('slider', { name: `Brightness, ${lamps[i]!.name}` });
/** How far the strip stands from the start of the page at `index`. */
const offPage = (page: Page, index: number) =>
  strip(page).evaluate((el: any, i) => Math.abs(el.scrollLeft - i * el.clientWidth), index);

const reported = async (i: number) =>
  ((await (await api.get(`/api/v1/devices/${lamps[i]!.id}/state`)).json()) as any).reported;

async function open(page: Page, path: string, width = 1280, height = 800) {
  await page.setViewportSize({ width, height });
  await page.goto(`${hub.url}${path}`);
  await expect(page.locator('.ov-explorer .device-cell').first()).toBeAttached();
}

test.describe('Overview load stability (UI8-04)', () => {
  for (const count of [1, 5, 12, 30]) {
    test(`[UI8-04][NFR-PERF] first load with ${count} devices shifts nothing, All and Rooms`, async ({
      browser,
    }) => {
      await fill(count);
      if (count === 5)
        rooms.den = await group(
          'Den',
          lamps.slice(0, 2).map((l) => l.id),
        );
      const seen: string[] = [];
      for (const path of ['/', '/?room=']) {
        for (const [width, height] of SIZES) {
          // A new context each time: a first visit, with nothing cached or remembered.
          const context = await browser.newContext({ viewport: { width, height } });
          const page = await context.newPage();
          await setUp(page);
          await page.goto(`${hub.url}${path}`);
          await expect(page.locator('.device-cell')).toHaveCount(count);
          await page.waitForTimeout(1500);
          const { cls, csp } = await log(page);
          seen.push(`${path} ${width}x${height}: ${cls.toFixed(3)}`);
          expect(cls, seen.at(-1)).toBeLessThanOrEqual(0.02);
          expect(csp).toEqual([]);
          await context.close();
        }
      }
      console.log(`CLS, ${count} devices | ${seen.join(' | ')}`);
    });
  }
});

test.describe('Rooms (UI8-04)', () => {
  test.beforeAll(async () => {
    await fill(5);
    rooms.hall = await group(
      LONG,
      lamps.slice(2, 4).map((l) => l.id),
    );
  });

  test('[FR-UI-01] All / Rooms, pills, keys and a wheel swipe change page', async ({ page }) => {
    const { errors } = await setUp(page);
    await open(page, '/');
    await page.getByRole('button', { name: 'Rooms', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`room=${rooms.den}`));
    await expect(chosen(page)).toHaveText('Den');
    await expect(page.getByRole('tab')).toHaveText(['Den', LONG, 'Ungrouped']);
    await expect(strip(page)).toHaveCSS('scroll-snap-type', 'x mandatory');

    await page.getByRole('tab', { name: 'Ungrouped' }).click();
    await expect.poll(() => offPage(page, 2)).toBeLessThanOrEqual(1);
    await chosen(page).press('Home');
    await expect.poll(() => offPage(page, 0)).toBeLessThanOrEqual(1);
    await chosen(page).press('ArrowRight');
    await expect(chosen(page)).toHaveText(LONG);
    await strip(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(chosen(page)).toHaveText('Ungrouped');
    await expect.poll(() => offPage(page, 2)).toBeLessThanOrEqual(1);

    // A trackpad swipe: sideways wheel over the strip moves the strip, and the page stays put.
    const box = (await strip(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.wheel(-box.width, 0);
    await expect(chosen(page)).toHaveText(LONG);
    await expect.poll(() => offPage(page, 1)).toBeLessThanOrEqual(1);
    await expect(page).toHaveURL(new RegExp(`room=${rooms.hall}`));
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    // Vertical scrolling with the pointer over the strip still moves the page.
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate<number>('window.scrollY')).toBeGreaterThan(300);
    await expect(chosen(page)).toHaveText(LONG);

    // Back to All: the Stage again.
    await page.evaluate('window.scrollTo(0, 0)');
    await page
      .getByRole('group', { name: 'Overview view' })
      .getByRole('button', { name: 'All' })
      .click();
    await expect(page.getByRole('list', { name: 'Devices on the Stage' })).toBeVisible();
    await expect(page).not.toHaveURL(/room=/);
    expect((await log(page)).csp).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('[FR-CMD-03] a tap on the tile sends one command; pending until the hub confirms', async ({
    page,
  }) => {
    const { commands, errors } = await setUp(page);
    await open(page, `/?room=${rooms.den}`);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route('**/api/v1/devices/*/commands', async (route) => {
      await gate;
      await route.continue();
    });
    const tile = view(page).locator(`[data-device="${lamps[0]!.id}"]`);
    const before = (await reported(0)).power === true;
    // The middle of the tile's face, not the switch itself.
    await tile.locator('.rtile__object').click({ force: true });
    await expect(tile).toHaveAttribute('data-pending', 'true');
    await expect(tile.getByText('Sending…', { exact: false }).first()).toBeVisible();
    await expect(sw(page, 0)).toHaveAttribute('aria-checked', String(before));
    expect(commands).toHaveLength(1);
    release();
    await expect(sw(page, 0)).toHaveAttribute('aria-checked', String(!before));
    await expect(tile).not.toHaveAttribute('data-pending');
    expect((await reported(0)).power).toBe(!before);
    expect(commands).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('[FR-CMD-03] dragging the fill sends once, on release; a failure shows the real state', async ({
    page,
  }) => {
    const { commands } = await setUp(page);
    await open(page, `/?room=${rooms.den}`);
    const box = (await slider(page, 1).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 8, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 });
    expect(commands).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(() => commands.length).toBe(1);
    await expect.poll(async () => (await reported(1)).brightness).toBeGreaterThan(50);
    const real = String((await reported(1)).brightness);
    await expect(slider(page, 1)).toHaveValue(real);

    await page.route('**/api/v1/devices/*/commands', (route) => route.abort());
    await slider(page, 1).press('Home');
    const tile = view(page).locator(`[data-device="${lamps[1]!.id}"]`);
    await expect(tile.getByRole('alert')).toBeVisible();
    await expect(slider(page, 1)).toHaveValue(real);
  });

  test('[FR-DEV-03] an offline device; More opens the Focus sheet and returns', async ({
    page,
  }) => {
    const { commands } = await setUp(page);
    const set = (online: boolean) =>
      api.post(`/api/v1/simulator/devices/${lamps[1]!.id}/connectivity`, { data: { online } });
    expect((await set(false)).ok()).toBe(true);
    await open(page, `/?room=${rooms.den}`);
    const tile = view(page).locator(`[data-device="${lamps[1]!.id}"]`);
    await expect(tile).toHaveAttribute('data-status', 'offline');
    await expect(slider(page, 1)).toBeDisabled();
    await tile.locator('.rtile__object').click({ force: true });
    expect(commands).toHaveLength(0);
    expect((await set(true)).ok()).toBe(true);
    await expect(tile).toHaveAttribute('data-status', 'online');

    const more = tile.getByRole('button', { name: `More, ${lamps[1]!.name}` });
    await more.click();
    await expect(page.getByRole('dialog', { name: lamps[1]!.name })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`room=${rooms.den}`));
  });

  test('[FR-UI-01][NFR-ACC] a phone: touch targets, long names, a resize and a swipe', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 700 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const { errors } = await setUp(page);
    await page.goto(`${hub.url}/?room=${rooms.hall}`);
    await expect(chosen(page)).toHaveText(LONG);
    await expect.poll(() => offPage(page, 1)).toBeLessThanOrEqual(1);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const small = await page
      .locator(
        '.view-switch button, .rooms__tab, .room:not([inert]) button, .room:not([inert]) input',
      )
      .evaluateAll((els: any[]) =>
        els
          .map((el) => el.getBoundingClientRect())
          // 0 by 0: the sliders the room header leaves to the group sheet.
          .filter((r) => r.width > 0 && (r.width < 44 || r.height < 44))
          .map((r) => `${r.width}x${r.height}`),
      );
    expect(small).toEqual([]);

    // A finger drag sideways over the header of the page.
    const head = (await view(page).locator('.room:not([inert]) .room__summary').boundingBox())!;
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', {
      x: 200,
      y: Math.round(head.y + 5),
      xDistance: -250,
      gestureSourceType: 'touch',
      speed: 600,
    });
    await expect(chosen(page)).toHaveText('Ungrouped');
    await expect.poll(() => offPage(page, 2)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 700, height: 375 });
    await expect.poll(() => offPage(page, 2)).toBeLessThanOrEqual(1);
    await expect(chosen(page)).toHaveText('Ungrouped');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect((await log(page)).csp).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('[NFR-ACC] reduced motion jumps between pages', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setUp(page);
    await open(page, `/?room=${rooms.den}`);
    await page.getByRole('tab', { name: 'Ungrouped' }).click();
    // No glide: it is there on the next frame.
    expect(
      await strip(page).evaluate(
        (el: any) =>
          new Promise<number>((done) =>
            window.requestAnimationFrame(() => done(Math.abs(el.scrollLeft - 2 * el.clientWidth))),
          ),
      ),
    ).toBeLessThanOrEqual(1);
  });

  test('[FR-RT-05] a room deleted while it is open', async ({ page }) => {
    const { errors } = await setUp(page);
    await open(page, `/?room=${rooms.hall}`);
    await expect(chosen(page)).toHaveText(LONG);
    expect((await api.delete(`/api/v1/groups/${rooms.hall}`)).ok()).toBe(true);
    await expect(page.getByRole('tab')).toHaveText(['Den', 'Ungrouped']);
    await expect(chosen(page)).toHaveText('Ungrouped');
    await expect(page).toHaveURL(/room=_none/);
    await expect.poll(() => offPage(page, 1)).toBeLessThanOrEqual(1);
    await page.goto(`${hub.url}/?room=grp_gone`);
    await expect(chosen(page)).toHaveText('Den');
    expect(errors).toEqual([]);
  });
});
