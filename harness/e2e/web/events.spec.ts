import { addSimulatedDevice, expect, test, unique } from './support.js';

test.describe('Events page (G8, FR-LOG-04)', () => {
  test('[FR-LOG-04] registration and command outcome appear, filtered by device', async ({
    page,
  }) => {
    const name = unique('E2E Logged');
    await addSimulatedDevice(page, name);
    const power = page.getByRole('group', { name: 'Power' });
    await power.getByRole('switch').click();
    await expect(power.getByText('Applied')).toBeVisible();

    await page.getByRole('link', { name: 'Activity' }).click();
    await expect(page.getByRole('heading', { name: 'Events', level: 1 })).toBeVisible();
    // The selects' label text includes their options, so pick them by position.
    const filters = page.getByRole('group', { name: 'Filter events' }).getByRole('combobox');
    await filters.nth(0).selectOption({ label: name });
    await expect(page).toHaveURL(/deviceId=dev_/);
    // The journey above repeats events in its own lists; the timeline is the precise record.
    const list = page.locator('ol.events');
    await expect(list.getByText(`${name}: set power to On`)).toBeVisible();
    await expect(list.getByText(`${name} was registered`)).toBeVisible();

    await filters.nth(1).selectOption({ label: 'Command succeeded' });
    await expect(list.getByText(`${name} was registered`)).toHaveCount(0);
    await expect(list.getByText(`${name}: set power to On`)).toBeVisible();
  });
});
