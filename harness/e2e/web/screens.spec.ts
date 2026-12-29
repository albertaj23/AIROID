/**
 * UI-001 visual record: every routed screen at desktop and 375 px, light and dark. Opt-in only
 * (NEXUS_UI_SCREENSHOTS=<dir>), so the normal G8 run skips it. Writes PNGs to that directory and
 * fails if any screen overflows horizontally.
 */
import { addSimulatedDevice, expect, test, unique } from './support.js';

const OUT = process.env.NEXUS_UI_SCREENSHOTS;

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 860 },
  { name: 'mobile', width: 375, height: 812 },
] as const;
const SCHEMES = ['light', 'dark'] as const;

test.describe('UI-001 screenshots', () => {
  test.skip(!OUT, 'set NEXUS_UI_SCREENSHOTS=<dir> to record screenshots');
  test.setTimeout(240_000);

  test('every route, desktop and 375 px, light and dark', async ({ page, browser }) => {
    const id = await addSimulatedDevice(page, unique('Screenshot Lamp'));
    const routes: [string, string][] = [
      ['dashboard', '/'],
      ['add-device', '/devices/new'],
      ['device-detail', `/devices/${id}`],
      ['edit-device', `/devices/${id}/edit`],
      ['groups', '/groups'],
      ['events', '/events'],
      ['connect', '/connect'],
      ['account', '/account'],
      ['admin-users', '/admin/users'],
      ['not-found', '/no-such-page'],
    ];
    const overflow: string[] = [];
    for (const vp of VIEWPORTS) {
      for (const scheme of SCHEMES) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        for (const [name, path] of routes) {
          await page.goto(path);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await page.waitForLoadState('networkidle');
          const wide = await page.evaluate<boolean>(
            'document.documentElement.scrollWidth > window.innerWidth + 1',
          );
          if (wide) overflow.push(`${name} ${vp.name} ${scheme}`);
          await page.screenshot({
            path: `${OUT}/${name}-${vp.name}-${scheme}.png`,
            fullPage: true,
          });
        }
        // Signed-out screens, in a fresh context without the session cookie.
        const anon = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          storageState: { cookies: [], origins: [] },
          viewport: { width: vp.width, height: vp.height },
          colorScheme: scheme,
          reducedMotion: 'reduce',
        });
        const p = await anon.newPage();
        for (const [name, path] of [['login', '/login']] as const) {
          await p.goto(path);
          await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
          await p.screenshot({ path: `${OUT}/${name}-${vp.name}-${scheme}.png`, fullPage: true });
        }
        await anon.close();
      }
    }
    expect(overflow).toEqual([]);
  });
});
