import { addSimulatedDevice, expect, test, unique } from './support.js';

// Everything in this file needs the WebSocket hub (BE-008).
test.describe('Realtime (G8, FR-RT) @realtime', () => {
  test('[FR-UI-07] the connection indicator goes live @realtime', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online');
    await expect(page.locator('.sync[data-status]')).toContainText('Live');
  });

  test('[FR-RT-02] a new device turns "online" without a reload @realtime', async ({ page }) => {
    await addSimulatedDevice(page, unique('E2E Fresh'));
    await expect(page.getByText('Online', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Take offline' })).toBeVisible();
  });

  test('[FR-RT-01][FR-UI-06] two browser contexts stay in sync @realtime', async ({
    page,
    browser,
    storageState,
  }) => {
    const name = unique('E2E Shared');
    const id = await addSimulatedDevice(page, name);

    const other = await browser.newContext({ storageState });
    try {
      const watcher = await other.newPage();
      await watcher.goto(`/devices/${id}`);
      await expect(watcher.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online');
      const theirs = watcher.getByRole('switch', { name: 'Power' });
      await expect(theirs).toHaveAttribute('aria-checked', 'false');

      await page.getByRole('switch', { name: 'Power' }).click();
      await expect(theirs).toHaveAttribute('aria-checked', 'true', { timeout: 2_000 });

      // A device created in one context appears on the other's dashboard.
      await watcher.getByRole('link', { name: 'Overview' }).click();
      const added = unique('E2E Pushed');
      await addSimulatedDevice(page, added);
      await expect(watcher.getByRole('article', { name: added })).toBeVisible({ timeout: 2_000 });
    } finally {
      await other.close();
    }
  });
});
