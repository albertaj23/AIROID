/**
 * UI2-08b visual record (opt-in: NEXUS_UI_SCREENSHOTS=<dir>) and a no-overflow check for the pages
 * of pass B, Night and Daylight, 1440 and 375 px.
 */
import { addSimulatedDevice, expect, test, unique } from './support.js';

const OUT = process.env.NEXUS_UI_SCREENSHOTS;
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '375', width: 375, height: 812 },
] as const;

test.describe('UI2-08b pages', () => {
  test.skip(!OUT, 'set NEXUS_UI_SCREENSHOTS=<dir> to record screenshots');
  test.setTimeout(240_000);

  test('pass B pages in both themes and sizes', async ({ page }) => {
    for (let i = 0; i < 3; i++) await addSimulatedDevice(page, unique('Pass B Lamp'));
    const routes: [string, string][] = [
      ['activity', '/events'],
      ['groups', '/groups'],
      ['connect', '/connect'],
      ['add-device', '/devices/new'],
      ['account', '/account'],
      ['admin-users', '/admin/users'],
    ];
    const overflow: string[] = [];
    for (const vp of VIEWPORTS) {
      for (const scheme of ['dark', 'light'] as const) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.emulateMedia({ colorScheme: scheme });
        for (const [name, path] of routes) {
          await page.goto(path);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(900);
          if (
            await page.evaluate<boolean>(
              'document.documentElement.scrollWidth > window.innerWidth + 1',
            )
          )
            overflow.push(`${name} ${vp.name} ${scheme}`);
          await page.screenshot({
            path: `${OUT}/${name}-${vp.name}-${scheme === 'dark' ? 'night' : 'daylight'}.png`,
            fullPage: true,
          });
        }
      }
    }
    expect(overflow).toEqual([]);
  });
});
