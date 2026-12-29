import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './support.js';

const FORWARD = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../contracts/fixtures/forward/DeviceListResponse.unknown_capability.json',
);

test.describe('Forward compatibility in the production bundle (G8, ADR-0007)', () => {
  test('[FR-UI-04] a device list from a newer hub loads; the unknown control shows "unsupported"', async ({
    page,
  }) => {
    // The real hub cannot hold a capability type it does not define, so the device list is
    // answered with the contract's forward fixture; everything else is the real hub.
    const body = fs.readFileSync(FORWARD, 'utf8');
    await page.route(
      (url) => url.pathname === '/api/v1/devices' && url.searchParams.get('include') === 'state',
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body }),
    );
    await page.goto('/');
    const door = page
      .getByRole('region', { name: 'Unknown devices' })
      .getByRole('article', { name: 'Garage Door' });
    await expect(door).toBeVisible();
    await expect(page.getByRole('article', { name: 'Bedroom Light' })).toBeVisible();

    await door.getByRole('link', { name: 'Garage Door' }).click();
    await expect(page.getByRole('heading', { name: 'Garage Door', level: 1 })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Open / close' })).toContainText(
      'Unsupported control (action)',
    );
    await expect(page.getByRole('switch', { name: 'Power' })).toBeEnabled();
  });
});
