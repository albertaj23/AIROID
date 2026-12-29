/**
 * UI2-09 QA for the "Lumen Field" redesign (UI-002, docs/design/AIROID_DESIGN.md 13 and 12), on the
 * production build. Per route: no horizontal overflow at 375 and 1440 px in Night and Daylight, zero
 * console errors and CSP violations, a visible focus ring on the first 10 tab stops, and (reduced
 * motion, OS or in-app) nothing running without input. Plus dialogs that trap and return focus,
 * the states (empty, offline, unknown, pending, rejected, stale) and member vs admin.
 *
 * Opt-in extras (environment variables):
 *   NEXUS_UI_SCREENSHOTS=<dir>  write a PNG per route x viewport x theme.
 *   NEXUS_UI_QA_PERF=1          Field frame cost at 140 motes, long tasks and CLS on Overview,
 *                               asserted against the 12 budgets (a 10 s window each, so slower).
 */
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import {
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';
import { addSimulatedDevice, HUB_URL, test, unique } from './support.js';

/* The harness compiles without the DOM lib; page.evaluate callbacks run in the browser, so their
 * globals are declared loosely here (module-local: nothing leaks into other specs). */
/* eslint-disable @typescript-eslint/no-explicit-any -- browser-side callbacks, see above */
declare const window: any;
declare const document: any;
declare const getComputedStyle: any;
declare const innerWidth: number;
declare const innerHeight: number;
declare const PerformanceObserver: any;
type HTMLElement = any;
type Element = any;
type CSSAnimation = any;

const SHOTS = process.env.NEXUS_UI_SCREENSHOTS;
const PERF = process.env.NEXUS_UI_QA_PERF === '1';

type StorageState = Exclude<BrowserContextOptions['storageState'], string | undefined>;
type Theme = 'dark' | 'light';
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 375, height: 812 },
] as const;
const THEMES: Theme[] = ['dark', 'light'];
const pw = () => `pw-${randomBytes(9).toString('base64url')}`;

/** Opens a context with a stored theme (the in-app Night/Daylight choice) and optional motion. */
async function open(
  browser: Browser,
  opts: {
    baseURL?: string;
    storageState?: StorageState;
    width?: number;
    height?: number;
    theme?: Theme;
    motion?: 'full' | 'reduced';
    osReduced?: boolean;
  } = {},
): Promise<{ ctx: BrowserContext; page: Page; problems: string[] }> {
  const ctx = await browser.newContext({
    baseURL: opts.baseURL ?? HUB_URL,
    storageState: opts.storageState ?? { cookies: [], origins: [] },
    viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
    reducedMotion: opts.osReduced ? 'reduce' : 'no-preference',
    deviceScaleFactor: 1,
  });
  await ctx.addInitScript(
    ({ theme, motion }) => {
      try {
        localStorage.setItem('nexus-theme', theme);
        if (motion) localStorage.setItem('nexus-motion', motion);
      } catch {
        /* storage blocked */
      }
      const w = window as unknown as { __csp: string[] };
      w.__csp = [];
      document.addEventListener('securitypolicyviolation', (e: any) => {
        w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
      });
    },
    { theme: opts.theme ?? 'dark', motion: opts.motion ?? null },
  );
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' || (t === 'warning' && /content security policy/i.test(m.text()))) {
      // A signed-out screen asks /auth/me first and gets the expected 401.
      if (/status of 401/.test(m.text()) && /\/auth\/me/.test(m.location().url)) return;
      problems.push(`console.${t}: ${m.text()} (${m.location().url})`);
    }
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return { ctx, page, problems };
}

async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}

/** Navigates and waits for the route's h1 and the network to go quiet. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
  await page.waitForLoadState('networkidle');
}

const overflows = (page: Page) =>
  page.evaluate<boolean>('document.documentElement.scrollWidth > window.innerWidth + 1');

/** The routes that need a signed-in session. `:id` slots are filled from the devices created below. */
const ROUTES = [
  ['overview', '/'],
  ['add-device', '/devices/new'],
  ['device-light', '/devices/:light'],
  ['device-plug', '/devices/:plug'],
  ['device-thermostat', '/devices/:thermostat'],
  ['device-sensor', '/devices/:sensor'],
  ['device-speaker', '/devices/:speaker'],
  ['edit-device', '/devices/:light/edit'],
  ['groups', '/groups'],
  ['events', '/events'],
  ['connect', '/connect'],
  ['account', '/account'],
  ['admin-users', '/admin/users'],
  ['admin-user-groups', '/admin/user-groups'],
  ['not-found', '/no-such-page'],
] as const;

const ids: Record<string, string> = {};
let routes: [string, string][] = [];

test.describe('UI2-09 QA: Lumen Field @realtime', () => {
  test.setTimeout(120_000);

  test.beforeAll(async ({ browser, authState }) => {
    const { ctx, page } = await open(browser, { storageState: authState });
    try {
      for (const profile of ['light', 'plug', 'thermostat', 'sensor', 'speaker']) {
        ids[profile] = await addSimulatedDevice(page, unique(`QA ${profile}`), profile);
      }
    } finally {
      await ctx.close();
    }
    routes = ROUTES.map(([name, p]) => [
      name,
      p.replace(/:(light|plug|thermostat|sensor|speaker)/, (_, k: string) => ids[k]!),
    ]);
  });

  test('[UI2-09] every route: no horizontal overflow, zero console errors and CSP violations, 375 and 1440, Night and Daylight', async ({
    browser,
    authState,
  }) => {
    const failures: string[] = [];
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        const { ctx, page, problems } = await open(browser, {
          storageState: authState,
          width: vp.width,
          height: vp.height,
          theme,
        });
        try {
          for (const [name, path] of routes) {
            const before = problems.length;
            await visit(page, path);
            if (await overflows(page)) failures.push(`overflow ${name} ${vp.name} ${theme}`);
            for (const v of await cspViolations(page)) failures.push(`CSP ${name}: ${v}`);
            for (const p of problems.slice(before))
              failures.push(`${name} ${vp.name} ${theme}: ${p}`);
            if (SHOTS)
              await page.screenshot({
                path: `${SHOTS}/${name}-${vp.name}-${theme}.png`,
                fullPage: true,
              });
          }
        } finally {
          await ctx.close();
        }
      }
    }
    expect(failures).toEqual([]);
  });

  test('[UI2-09] signed-out routes (sign-in, retired /register redirect): overflow, console and CSP clean', async ({
    browser,
  }) => {
    const failures: string[] = [];
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        const { ctx, page, problems } = await open(browser, {
          width: vp.width,
          height: vp.height,
          theme,
        });
        try {
          for (const [name, path] of [
            ['login', '/login'],
            ['register', '/register'],
          ] as const) {
            const before = problems.length;
            await visit(page, path);
            if (await overflows(page)) failures.push(`overflow ${name} ${vp.name} ${theme}`);
            for (const v of await cspViolations(page)) failures.push(`CSP ${name}: ${v}`);
            for (const p of problems.slice(before))
              failures.push(`${name} ${vp.name} ${theme}: ${p}`);
            if (SHOTS)
              await page.screenshot({
                path: `${SHOTS}/${name}-${vp.name}-${theme}.png`,
                fullPage: true,
              });
          }
        } finally {
          await ctx.close();
        }
      }
    }
    expect(failures).toEqual([]);
  });

  test('[UI2-09] focus is visible on the first 10 tab stops of every route', async ({
    browser,
    authState,
  }) => {
    const failures: string[] = [];
    const { ctx, page } = await open(browser, { storageState: authState });
    const anon = await open(browser);
    try {
      const all: [Page, string, string][] = [
        ...routes.map(([n, p]) => [page, n, p] as [Page, string, string]),
        [anon.page, 'login', '/login'],
      ];
      for (const [pg, name, path] of all) {
        await visit(pg, path);
        await pg.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        for (let i = 1; i <= 10; i++) {
          await pg.keyboard.press('Tab');
          const info = await pg.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            if (!el || el === document.body) return { body: true as const };
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return {
              body: false as const,
              label: (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName)
                .trim()
                .slice(0, 28),
              focusVisible: el.matches(':focus-visible'),
              ring:
                (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
                cs.boxShadow !== 'none',
              size: r.width > 0 && r.height > 0,
              inView: r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth,
            };
          });
          if (info.body) break; // fewer than 10 stops: focus left the page
          const bad = [
            !info.focusVisible && 'not :focus-visible',
            !info.ring && 'no ring',
            !info.size && 'zero size',
            !info.inView && 'off screen',
          ].filter(Boolean);
          if (bad.length) failures.push(`${name} stop ${i} "${info.label}": ${bad.join(', ')}`);
        }
      }
    } finally {
      await ctx.close();
      await anon.ctx.close();
    }
    expect(failures).toEqual([]);
  });

  for (const mode of ['os', 'in-app'] as const) {
    test(`[UI2-09] reduced motion (${mode}): no running animations, nothing hidden, the Field is a still frame`, async ({
      browser,
      authState,
    }) => {
      const failures: string[] = [];
      const { ctx, page, problems } = await open(browser, {
        storageState: authState,
        osReduced: mode === 'os',
        motion: mode === 'in-app' ? 'reduced' : undefined,
      });
      try {
        for (const [name, path] of routes) {
          await visit(page, path);
          // Finite one-off transitions may still be finishing: wait, then require zero.
          await expect
            .poll(
              () =>
                page.evaluate(
                  () =>
                    document.getAnimations().filter((a: any) => a.playState === 'running').length,
                ),
              { message: `${name}: running animations`, timeout: 4_000 },
            )
            .toBe(0)
            .catch(async (e: Error) => {
              const which = await page.evaluate(() =>
                document
                  .getAnimations()
                  .filter((a: any) => a.playState === 'running')
                  .map((a: any) => {
                    const t = a.effect?.target as Element | null;
                    return `${(a as CSSAnimation).animationName ?? a.constructor.name} on ${
                      t?.tagName.toLowerCase() ?? '?'
                    }.${(t?.className ?? '').toString().slice(0, 40)}`;
                  }),
              );
              failures.push(`${name}: ${e.message.split('\n')[0]} ${JSON.stringify(which)}`);
            });
          const h1Opacity = await page
            .getByRole('heading', { level: 1 })
            .first()
            .evaluate((el) => getComputedStyle(el).opacity);
          if (h1Opacity !== '1') failures.push(`${name}: h1 opacity ${h1Opacity}`);
          const loopRuns = await page
            .locator('.ambient__canvas')
            .evaluate((c) => c.getAttribute('data-frame-ms') !== null);
          if (loopRuns) failures.push(`${name}: the Field loop is running (data-frame-ms set)`);
        }
      } finally {
        await ctx.close();
      }
      expect(problems).toEqual([]);
      expect(failures).toEqual([]);
    });
  }

  test('[UI2-09] the command palette and the Focus sheet trap focus and return it', async ({
    browser,
    authState,
  }) => {
    const { ctx, page } = await open(browser, { storageState: authState });
    try {
      await visit(page, '/');
      // Focus sheet: opened from a Stage Object.
      const obj = page.locator('button.stage__obj').first();
      await obj.focus();
      await page.keyboard.press('Enter');
      const sheet = page.getByRole('dialog').first();
      await expect(sheet).toBeVisible();
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => {
          const d = document.querySelector('[role="dialog"]');
          return !!d && d.contains(document.activeElement);
        });
        expect(inside, `Tab ${i + 1} stays inside the Focus sheet`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(obj).toBeFocused();

      // Command palette (Search button / Ctrl+K).
      const search = page.getByRole('button', { name: 'Search' }).first();
      await search.focus();
      await page.keyboard.press('Enter');
      const palette = page.getByRole('dialog').first();
      await expect(palette).toBeVisible();
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => {
          const d = document.querySelector('[role="dialog"]');
          return !!d && d.contains(document.activeElement);
        });
        expect(inside, `Tab ${i + 1} stays inside the palette`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(palette).toHaveCount(0);
      await expect(search).toBeFocused();
    } finally {
      await ctx.close();
    }
  });

  test('[UI2-09] a confirm dialog (Admin > Users, delete) traps focus and returns it', async ({
    browser,
    authState,
  }) => {
    const name = `qa-${randomBytes(3).toString('hex')}`;
    const { ctx, page } = await open(browser, { storageState: authState });
    try {
      const made = await page.request.post('/api/v1/users', {
        headers: { Origin: HUB_URL },
        data: { username: name, password: pw(), role: 'member' },
      });
      expect(made.ok(), await made.text()).toBe(true);
      await visit(page, '/admin/users');
      const remove = page
        .getByRole('listitem', { name, exact: true })
        .getByRole('button', { name: 'Delete' });
      await remove.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('alertdialog', { name: `Delete ${name}?` });
      await expect(dialog).toBeVisible();
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        const inside = await dialog.evaluate((d) => d.contains(document.activeElement));
        expect(inside, `Tab ${i + 1} stays inside the dialog`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(remove).toBeFocused();
    } finally {
      await ctx.close();
    }
  });

  test('[UI2-09] states: offline device, unknown device, pending and rejected commands', async ({
    browser,
    authState,
  }) => {
    const { ctx, page, problems } = await open(browser, { storageState: authState });
    try {
      // Offline device: Stage caption and detail page say so.
      const name = unique('QA offline');
      const id = await addSimulatedDevice(page, name, 'light');
      const off = await page.request.post(`/api/v1/simulator/devices/${id}/connectivity`, {
        headers: { Origin: HUB_URL },
        data: { online: false },
      });
      expect(off.ok()).toBe(true);
      await visit(page, `/devices/${id}`);
      await expect(page.getByText(/offline/i).first()).toBeVisible();
      await visit(page, '/');
      // The Stage shows only its first devices on a busy shared hub, so the Overview check is
      // layout only; the offline caption is asserted on the device page above.
      expect(await overflows(page)).toBe(false);

      // Unknown device: a clear message, not a blank page.
      await page.goto('/devices/dev_does_not_exist');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.locator('main')).toContainText(/not found|no such|doesn.t exist/i);
      expect(await overflows(page)).toBe(false);

      // Rejected command: an out-of-range brightness is refused by the hub and shown.
      const lamp = await addSimulatedDevice(page, unique('QA rejected'), 'light');
      await visit(page, `/devices/${lamp}`);
      const brightness = page.getByRole('spinbutton', { name: 'Brightness' });
      await brightness.fill('500');
      await brightness.press('Enter');
      await expect(page.getByRole('alert').first()).toBeVisible();

      // Pending command: a simulated device with 3 s latency shows "Applying…" until it answers.
      const slow = await page.request.post('/api/v1/devices', {
        headers: { Origin: HUB_URL },
        data: await slowLampBody(page),
      });
      expect(slow.ok(), await slow.text()).toBe(true);
      const slowId = ((await slow.json()) as { id: string }).id;
      await visit(page, `/devices/${slowId}`);
      await page.getByRole('switch', { name: 'Power' }).click();
      await expect(page.getByText('Applying…').first()).toBeVisible();
      await expect(page.getByText('Applied').first()).toBeVisible({ timeout: 10_000 });
    } finally {
      await ctx.close();
    }
    // The only console errors allowed here are the hub's own 4xx answers to the deliberate
    // unknown-device and out-of-range requests.
    const unexpected = problems.filter((p) => !/status of (404|422|400)/.test(p));
    expect(unexpected).toEqual([]);
  });

  test('[UI2-09] a member sees no Admin navigation; an admin does; the admin pages refuse the member', async ({
    browser,
    authState,
  }) => {
    const member = { username: `qa-${randomBytes(3).toString('hex')}`, password: pw() };
    const adminCtx = await open(browser, { storageState: authState });
    try {
      const made = await adminCtx.page.request.post('/api/v1/users', {
        headers: { Origin: HUB_URL },
        data: { ...member, role: 'member' },
      });
      expect(made.ok(), await made.text()).toBe(true);
      await visit(adminCtx.page, '/');
      await expect(adminCtx.page.getByRole('navigation', { name: 'Admin' })).toBeVisible();
    } finally {
      await adminCtx.ctx.close();
    }
    const m = await open(browser);
    try {
      await m.page.goto('/login');
      await m.page.getByLabel('Username').fill(member.username);
      await m.page.getByLabel('Password', { exact: true }).fill(member.password);
      await m.page.getByRole('button', { name: 'Sign in' }).click();
      await expect(m.page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
      await expect(m.page.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
      for (const vp of VIEWPORTS) {
        await m.page.setViewportSize({ width: vp.width, height: vp.height });
        await m.page.goto('/admin/users');
        // A member is sent back with a notice.
        await expect(m.page.getByText('Only an admin can do this').first()).toBeVisible();
        await expect(m.page).toHaveURL(/\/$/);
        expect(await overflows(m.page), `redirect notice overflows at ${vp.name}`).toBe(false);
        if (SHOTS) await m.page.screenshot({ path: `${SHOTS}/member-forbidden-${vp.name}.png` });
      }
    } finally {
      await m.ctx.close();
    }
  });
});

/** The simulator's light profile with 3 s of command latency, as a POST /devices body. */
async function slowLampBody(page: Page) {
  const res = await page.request.get('/api/v1/simulator/profiles');
  const body = (await res.json()) as {
    items: { profile: string; type: string; capabilities: unknown[]; defaultConfig: object }[];
  };
  const p = body.items.find((x) => x.profile === 'light')!;
  return {
    name: unique('QA slow'),
    type: p.type,
    connection: 'simulator',
    capabilities: p.capabilities,
    adapterConfig: { ...p.defaultConfig, latencyMs: 3000 },
  };
}

test.describe('UI2-09 QA: own hubs (empty, setup, sync, LAN) @realtime', () => {
  test.setTimeout(120_000);
  let hubs: HubProcess[] = [];
  test.afterEach(async () => {
    await Promise.all(hubs.map((h) => h.dispose()));
    hubs = [];
  });

  test('[UI2-09] fresh hub: first-run setup screen, then an empty Overview with its call to action', async ({
    browser,
  }) => {
    const failures: string[] = [];
    for (const vp of VIEWPORTS) {
      // Setup is one-time, so each viewport gets its own fresh hub.
      const hub = await startHub({ seed: 7 });
      hubs.push(hub);
      const { ctx, page, problems } = await open(browser, {
        baseURL: hub.url,
        width: vp.width,
        height: vp.height,
      });
      try {
        await page.goto('/');
        await expect(
          page.getByRole('heading', { name: 'Create your admin account' }),
        ).toBeVisible();
        if (await overflows(page)) failures.push(`setup overflow ${vp.name}`);
        for (const v of await cspViolations(page)) failures.push(`CSP setup: ${v}`);
        if (SHOTS)
          await page.screenshot({ path: `${SHOTS}/setup-${vp.name}-dark.png`, fullPage: true });
        const password = pw();
        await page.getByLabel('Username').fill('owner');
        await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByLabel('Confirm password').fill(password);
        await page.getByRole('button', { name: 'Create admin account' }).click();
        await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
        await expect(page.getByText('Nothing is standing here yet.')).toBeVisible();
        await expect(page.getByRole('link', { name: 'Add your first device' })).toBeVisible();
        await page.waitForLoadState('networkidle');
        if (await overflows(page)) failures.push(`empty overview overflow ${vp.name}`);
        if (SHOTS)
          await page.screenshot({
            path: `${SHOTS}/empty-overview-${vp.name}-dark.png`,
            fullPage: true,
          });
        for (const p of problems) failures.push(`${vp.name}: ${p}`);
      } finally {
        await ctx.close();
      }
    }
    expect(failures).toEqual([]);
  });

  test('[UI2-09] stale and reconnecting sync: the indicator, then recovery after a hub restart', async ({
    browser,
  }) => {
    const password = pw();
    const hub = await startHub({ seed: 7, bootstrap: { username: 'syncer', password } });
    hubs.push(hub);
    const { ctx, page, problems } = await open(browser, { baseURL: hub.url });
    try {
      const login = await page.request.post('/api/v1/auth/login', {
        headers: { Origin: hub.url },
        data: { username: 'syncer', password, clientType: 'web' },
      });
      expect(login.ok()).toBe(true);
      await visit(page, '/');
      const sync = page.locator('.sync[data-status]');
      await expect(sync).toHaveAttribute('data-status', 'online');
      await hub.stop();
      await expect(sync).not.toHaveAttribute('data-status', 'online', { timeout: 20_000 });
      const during = await sync.getAttribute('data-status');
      expect(['reconnecting', 'offline']).toContain(during);
      expect(await overflows(page)).toBe(false);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/sync-${during}-desktop-dark.png` });
      await hub.restart();
      await expect(sync).toHaveAttribute('data-status', 'online', { timeout: 40_000 });
      for (const v of await cspViolations(page)) problems.push(`CSP: ${v}`);
    } finally {
      await ctx.close();
    }
    // Losing the hub on purpose makes the browser log failed fetches/sockets; CSP and script errors
    // must still be absent.
    const unexpected = problems.filter(
      (p) => !/ERR_CONNECTION_REFUSED|Failed to load resource|WebSocket connection/.test(p),
    );
    expect(unexpected).toEqual([]);
  });

  test('[UI2-09] Connect with LAN on shows a QR code per address (skipped when 0.0.0.0 cannot be bound)', async ({
    browser,
  }) => {
    const hasLan = Object.values(os.networkInterfaces())
      .flat()
      .some((i) => i && i.family === 'IPv4' && !i.internal);
    test.skip(!hasLan, 'no non-loopback IPv4 address on this machine');
    const password = pw();
    const hub = await startHub({
      seed: 7,
      bootstrap: { username: 'lan', password },
      env: { NEXUS_LAN: '1', NEXUS_HOST: '0.0.0.0' },
    });
    hubs.push(hub);
    const failures: string[] = [];
    for (const vp of VIEWPORTS) {
      const { ctx, page, problems } = await open(browser, {
        baseURL: hub.url,
        width: vp.width,
        height: vp.height,
      });
      try {
        const login = await page.request.post('/api/v1/auth/login', {
          headers: { Origin: hub.url },
          data: { username: 'lan', password, clientType: 'web' },
        });
        expect(login.ok()).toBe(true);
        await visit(page, '/connect');
        await expect(page.getByRole('img', { name: /QR code for/ }).first()).toBeVisible();
        if (await overflows(page)) failures.push(`connect LAN overflow ${vp.name}`);
        for (const v of await cspViolations(page)) failures.push(`CSP: ${v}`);
        for (const p of problems) failures.push(p);
        if (SHOTS)
          await page.screenshot({
            path: `${SHOTS}/connect-lan-on-${vp.name}-dark.png`,
            fullPage: true,
          });
      } finally {
        await ctx.close();
      }
    }
    expect(failures).toEqual([]);
  });
});

test.describe('UI2-09 QA: performance budgets (opt-in, NEXUS_UI_QA_PERF=1)', () => {
  test.skip(!PERF, 'set NEXUS_UI_QA_PERF=1 to measure the Field, long tasks and CLS');
  test.setTimeout(120_000);

  test('[UI2-09] Field frame cost at 140 motes, long tasks and CLS on Overview', async ({
    browser,
    authState,
  }) => {
    const { ctx, page } = await open(browser, {
      storageState: authState,
      width: 2560,
      height: 1600,
    });
    try {
      await ctx.addInitScript(() => {
        const w = window as unknown as { __cls: number; __long: { at: number; d: number }[] };
        w.__cls = 0;
        w.__long = [];
        new PerformanceObserver((l: any) => {
          for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
            if (!e.hadRecentInput) w.__cls += e.value;
        }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver((l: any) => {
          for (const e of l.getEntries()) w.__long.push({ at: e.startTime, d: e.duration });
        }).observe({ type: 'longtask', buffered: true });
      });
      await visit(page, '/');
      const idleFrom = await page.evaluate(() => performance.now());
      const samples = await page.evaluate(
        () =>
          new Promise<number[]>((resolve) => {
            const c = document.querySelector('.ambient__canvas')!;
            const out: number[] = [];
            let last = '';
            const id = setInterval(() => {
              const v = c.getAttribute('data-frame-ms') ?? '';
              if (v && v !== last) out.push(Number(v));
              last = v;
            }, 250);
            setTimeout(() => {
              clearInterval(id);
              resolve(out);
            }, 10_000);
          }),
      );
      const m = await page.evaluate(() => {
        const w = window as unknown as { __cls: number; __long: { at: number; d: number }[] };
        return { cls: w.__cls, long: w.__long };
      });
      const loadLong = m.long.filter((t) => t.at < idleFrom).map((t) => Math.round(t.d));
      const idleLong = m.long.filter((t) => t.at >= idleFrom).map((t) => Math.round(t.d));
      const mean = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
      const sorted = [...samples].sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
      console.log(
        `UI2-09 perf: frame mean ${mean.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms over ${samples.length} samples; CLS ${m.cls.toFixed(4)}; long tasks at load ${JSON.stringify(loadLong)} ms, in the 10 s idle window ${JSON.stringify(idleLong)} ms`,
      );
      expect(samples.length, 'the Field reported frame costs').toBeGreaterThanOrEqual(3);
      expect(mean).toBeLessThan(2);
      expect(m.cls).toBeLessThan(0.05);
      expect(idleLong.filter((d) => d > 50)).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
