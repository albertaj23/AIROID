import { expect, test } from './support.js';

test.describe('Connect a phone (G8, SRS §8)', () => {
  test('[FR-UI-07] the e2e hub is loopback-only: the page explains that LAN mode is off', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Connect a phone' }).click();
    const note = page.getByRole('note', { name: 'LAN mode is off' });
    await expect(note).toBeVisible();
    await expect(note).toContainText('NEXUS_LAN=1');
    await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0);
  });

  test('[FR-UI-07] in LAN mode each URL is a QR code holding only nexus://connect?url=…', async ({
    page,
  }) => {
    // The e2e hub runs with NEXUS_LAN=0; answer /server/info as a LAN-mode hub would
    // (BE-010: LAN URLs only, no loopback entry) to check the production bundle's rendering.
    await page.route('**/api/v1/server/info', async (route) => {
      const res = await route.fetch();
      const info = (await res.json()) as Record<string, unknown>;
      await route.fulfill({
        response: res,
        json: { ...info, lan: true, urls: ['http://192.168.1.20:3000', 'http://10.0.0.7:3000'] },
      });
    });
    await page.goto('/connect');
    for (const url of ['http://192.168.1.20:3000', 'http://10.0.0.7:3000']) {
      const qr = page.getByRole('img', { name: `QR code for ${url}` });
      await expect(qr).toBeVisible();
      await expect(qr).toHaveAttribute(
        'data-qr-value',
        `nexus://connect?url=${encodeURIComponent(url)}`,
      );
    }
  });
});
