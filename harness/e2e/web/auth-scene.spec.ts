/**
 * UI8-02: the "First light" auth scene and its fog (docs/design 22.3) on the production build.
 * Signed out, against the shared hub; its sign-ins count against that hub's rate limit, so only
 * a few tests here submit the form.
 *
 * NEXUS_UI_SCREENSHOTS=<dir> also writes a PNG of /login per viewport and theme.
 */
import { expect, type Page } from '@playwright/test';
import { HUB_URL, PASSWORD, test, USER } from './support.js';

/* The harness compiles without the DOM lib; page.evaluate callbacks run in the browser. */
/* eslint-disable @typescript-eslint/no-explicit-any -- browser-side callbacks */
declare const window: any;
declare const document: any;
declare const getComputedStyle: any;
declare const PerformanceObserver: any;
declare const HTMLCanvasElement: any;

test.use({
  storageState: { cookies: [], origins: [] },
  // Headless Chrome on a Mac draws WebGL in software unless told otherwise, and the fog would
  // rightly give up as too slow.
  launchOptions: {
    args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : [],
  },
});

const FOG_CHUNK = /\/assets\/FogBackdrop-[^/]+\.js$/;
const GSAP_CHUNK = /\/assets\/auth-[^/]+\.js$/;

/** Records CSP violations, console problems, chunk requests and WebGL contexts. */
async function watch(page: Page) {
  const problems: string[] = [];
  const chunks: string[] = [];
  page.on('console', (m) => {
    // The signed-out screen asks /auth/me first and gets the expected 401.
    if (/status of 401/.test(m.text())) return;
    if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('request', (r) => {
    if (FOG_CHUNK.test(r.url()) || GSAP_CHUNK.test(r.url())) chunks.push(r.url());
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e: any) =>
      window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
    window.__contexts = new Set();
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: any, kind: string, ...rest: any[]) {
      const context = get.call(this, kind, ...rest);
      if (context && kind.startsWith('webgl')) window.__contexts.add(context);
      return context;
    };
  });
  return { problems, chunks };
}

const csp = (page: Page) => page.evaluate<string[]>('window.__csp');
const fog = (page: Page) => page.locator('.fog canvas');
const lit = (page: Page) => page.locator('.sketch__item[data-on="true"]');
const liveContexts = (page: Page) =>
  page.evaluate(() => [...window.__contexts].filter((gl: any) => !gl.isContextLost()).length);

async function openLogin(page: Page) {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
}

test.describe('Auth scene and fog (UI8-02)', () => {
  test('[UI8-02][NFR-SEC-04] /login runs the fog and the scene with no CSP violation or console problem', async ({
    page,
  }) => {
    const { problems, chunks } = await watch(page);
    await openLogin(page);
    await expect(fog(page)).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('data-field', 'off');
    await expect.poll(() => chunks.length).toBe(2);
    // Past the 60 frames that decide whether this machine can carry it.
    await page.waitForTimeout(2000);
    await expect(fog(page)).toHaveCount(1);
    await page.getByLabel('Username').fill('someone');
    await expect(lit(page)).toHaveCount(1);
    await page.getByLabel('Username').fill('');
    await expect(lit(page)).toHaveCount(0);
    expect(await csp(page)).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('[UI8-02] 24 mounts leave one WebGL context and no browser warning', async ({ page }) => {
    test.setTimeout(90_000);
    const { problems } = await watch(page);
    await openLogin(page);
    await expect(fog(page)).toHaveCount(1);
    for (let i = 0; i < 23; i++) {
      await page.emulateMedia({ contrast: 'more' });
      await expect(fog(page)).toHaveCount(0);
      await page.emulateMedia({ contrast: 'no-preference' });
      await expect(fog(page)).toHaveCount(1);
    }
    expect(await page.evaluate<number>('window.__contexts.size')).toBeGreaterThanOrEqual(24);
    expect(await liveContexts(page)).toBe(1);
    expect(problems).toEqual([]);
  });

  test('[UI8-02] a lost WebGL context leaves the Field, with no error', async ({ page }) => {
    const { problems } = await watch(page);
    await openLogin(page);
    await expect(fog(page)).toHaveCount(1);
    await fog(page).evaluate((c: any) =>
      c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(),
    );
    await expect(fog(page)).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-field', 'off');
    await expect(page.getByLabel('Username')).toBeEditable();
    expect(problems.filter((p) => !/context lost/i.test(p))).toEqual([]);
  });

  test('[UI8-02] a slow machine (frames over 24 ms) gets the Field after 60 frames', async ({
    page,
  }) => {
    await watch(page);
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb: any) => window.setTimeout(() => raf(cb), 30);
    });
    await openLogin(page);
    await expect(fog(page)).toHaveCount(1);
    await expect(fog(page)).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('html')).not.toHaveAttribute('data-field', 'off');
    expect(await liveContexts(page)).toBe(0);
  });

  for (const [what, setup] of [
    ['OS reduced motion', (p: Page) => p.emulateMedia({ reducedMotion: 'reduce' })],
    [
      'in-app reduced motion',
      (p: Page) => p.addInitScript(() => localStorage.setItem('nexus-motion', 'reduced')),
    ],
  ] as const) {
    test(`[UI8-02] ${what} never downloads the fog or GSAP chunks`, async ({ page }) => {
      const { chunks, problems } = await watch(page);
      await setup(page);
      await openLogin(page);
      await page.getByLabel('Username').fill('someone');
      await page.waitForLoadState('networkidle');
      await expect(lit(page)).toHaveCount(1);
      await expect(page.locator('[data-testid="ambient-field"]')).toHaveCount(1);
      expect(chunks).toEqual([]);
      expect(problems).toEqual([]);
    });
  }

  for (const [what, stub] of [
    ['Calm Field', () => localStorage.setItem('nexus-calm-field', 'true')],
    [
      '4 CPU cores',
      () => Object.defineProperty(window.navigator, 'hardwareConcurrency', { get: () => 4 }),
    ],
    [
      'Data Saver',
      () =>
        Object.defineProperty(window.navigator, 'connection', { get: () => ({ saveData: true }) }),
    ],
  ] as const) {
    test(`[UI8-02] ${what} never downloads the fog chunk`, async ({ page }) => {
      const { chunks } = await watch(page);
      await page.addInitScript(stub);
      await openLogin(page);
      await page.waitForLoadState('networkidle');
      expect(chunks.filter((u) => FOG_CHUNK.test(u))).toEqual([]);
    });
  }

  test('[UI8-02] with both chunks blocked the form still signs in', async ({ page }) => {
    let blocked = 0;
    for (const chunk of [FOG_CHUNK, GSAP_CHUNK])
      await page.route(chunk, (route) => {
        blocked += 1;
        return route.abort();
      });
    await openLogin(page);
    await expect.poll(() => blocked).toBe(2);
    await expect(page.getByTestId('fog')).toHaveCount(0);
    await page.getByLabel('Username').fill(USER);
    await page.getByLabel('Password').fill(PASSWORD);
    await expect(lit(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
  });

  test('[UI8-02] the scene arriving shifts nothing, and neither does the first load', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.__shift = 0;
      new PerformanceObserver((list: any) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    for (const chunk of [FOG_CHUNK, GSAP_CHUNK])
      await page.route(chunk, async (route) => {
        await held;
        await route.continue();
      });
    await openLogin(page);
    await page.evaluate(() => document.fonts.ready);
    // Layout positions: unlike getBoundingClientRect they ignore the arrival's transforms.
    const places = () =>
      page.evaluate(() =>
        ['.auth-scene__card', '.auth-scene__headline', '.sketch', '#login-title'].map((s) => {
          let el: any = document.querySelector(s);
          const size = [el.clientWidth, el.clientHeight];
          let top = 0;
          let left = 0;
          if (!el.offsetParent && el.tagName === 'svg') el = el.parentElement;
          for (; el; el = el.offsetParent) {
            top += el.offsetTop;
            left += el.offsetLeft;
          }
          return [s, top, left, ...size];
        }),
      );
    const before = await places();
    // Loading: the session check gives way to the form without the scene jumping. The display
    // font swapping in may still move the centred words a little.
    expect(await page.evaluate<number>('window.__shift')).toBeLessThan(0.025);
    // From here on, only the chunks arrive.
    await page.evaluate(() => (window.__shift = 0));
    release();
    await expect(fog(page)).toHaveCount(1);
    await page.waitForTimeout(1200);
    expect(await places()).toEqual(before);
    expect(await page.evaluate<number>('window.__shift')).toBeLessThan(0.001);
  });

  test('[UI8-02] keyboard only: the focus order is unchanged and Enter signs in, soon', async ({
    page,
  }) => {
    await openLogin(page);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Username')).toBeFocused();
    await page.keyboard.type(USER);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password')).toBeFocused();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press('Tab');
    // WEB-011: the recovery link stands beside the password field, so it comes next.
    await expect(page.getByRole('link', { name: 'Forgot password?' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
    const answered = page
      .waitForResponse((r) => r.url().endsWith('/api/v1/auth/login'))
      .then(() => Date.now());
    await page.keyboard.press('Enter');
    const at = await answered;
    await expect(page).toHaveURL(`${HUB_URL}/`, { timeout: 5_000 });
    // 450 ms at most by design; the rest is this machine.
    expect(Date.now() - at).toBeLessThan(1_500);
  });

  test('[UI8-02] text keeps its contrast over the brightest fog, both themes and sizes', async ({
    page,
  }) => {
    for (const theme of ['dark', 'light'] as const) {
      for (const [width, height] of [
        [1440, 900],
        [375, 812],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.addInitScript((t) => localStorage.setItem('nexus-theme', t), theme);
        await openLogin(page);
        await expect(fog(page)).toHaveCount(1);
        const worst = await page.evaluate(() => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const g = canvas.getContext('2d');
          const token = (n: string) =>
            getComputedStyle(document.documentElement).getPropertyValue(n).trim();
          const paint = (...layers: string[]) => {
            for (const layer of layers) {
              g.fillStyle = layer;
              g.fillRect(0, 0, 1, 1);
            }
            return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
          };
          const luminance = (rgb: number[]) => {
            const [r, gg, b] = rgb.map((v) => {
              const c = Math.min(255, v) / 255;
              return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r! + 0.7152 * gg! + 0.0722 * b!;
          };
          const scrim = getComputedStyle(document.querySelector('.fog__scrim')).backgroundColor;
          const out: Record<string, number> = {};
          for (const [name, selector] of [
            ['headline', '.auth-scene__headline'],
            ['line', '.auth-scene__line'],
            ['wordmark', '.auth-scene .wordmark__art'],
          ]) {
            const colour = getComputedStyle(document.querySelector(selector)).color;
            const text = luminance(paint(colour));
            let min = 21;
            // Every colour the shader mixes, also as brightened by the success moment.
            for (const n of ['--ink-0', '--fog-mid', '--ember', '--phosphor']) {
              for (const gain of [1, 1.35]) {
                const [r, gg, b] = paint(token(n)).map((v) => Math.min(255, v * gain));
                const under = luminance(paint(`rgb(${r},${gg},${b})`, scrim));
                const [hi, lo] = [text, under].sort((x, y) => y - x);
                min = Math.min(min, (hi! + 0.05) / (lo! + 0.05));
              }
            }
            out[name!] = min;
          }
          return out;
        });
        for (const [name, ratio] of Object.entries(worst))
          expect(ratio, `${name} ${theme} ${width}`).toBeGreaterThanOrEqual(4.5);
        const card = await page
          .locator('.auth-scene__card')
          .evaluate((c: any) => getComputedStyle(c).backgroundColor as string);
        const alpha = Number(/\/\s*([\d.]+)\)/.exec(card)?.[1] ?? 1);
        expect(alpha, `card opacity, ${card}`).toBeGreaterThanOrEqual(0.86);
        expect(
          await page.evaluate<boolean>('document.documentElement.scrollWidth > window.innerWidth'),
        ).toBe(false);
        const shots = process.env.NEXUS_UI_SCREENSHOTS;
        if (shots) await page.screenshot({ path: `${shots}/login-${theme}-${width}.png` });
      }
    }
  });
});
