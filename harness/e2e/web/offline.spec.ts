import { HUB_URL, expect, test } from './support.js';

test.describe('Offline assets (G8, AC10, NFR offline)', () => {
  test('[AC10] every page loads with no request to any host but the hub', async ({ page }) => {
    const hub = new URL(HUB_URL);
    const external: string[] = [];
    const loaded: string[] = [];
    // Anything not served by the hub is blocked and recorded, so it would also break the page.
    await page.context().route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === 'data:' || url.protocol === 'blob:' || url.host === hub.host) {
        loaded.push(url.href);
        return route.continue();
      }
      external.push(url.href);
      return route.abort('blockedbyclient');
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
    for (const [link, heading] of [
      ['Add device', 'Add a device'],
      ['Groups', 'Groups'],
      ['Activity', 'Activity'],
      ['Connect a phone', 'Connect a phone'],
      ['Overview', 'Devices'],
    ] as const) {
      await page.getByRole('link', { name: link, exact: true }).click();
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    }
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();

    expect(external).toEqual([]);
    // Sanity: the app's own bundle really went through the recorder.
    expect(loaded.some((u) => /\/assets\/.+\.js$/.test(u))).toBe(true);
  });
});
