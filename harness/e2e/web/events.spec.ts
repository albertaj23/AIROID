import { USER, addSimulatedDevice, expect, test, unique } from './support.js';

test.describe('Activity page (G8, FR-LOG-04)', () => {
  test('[FR-LOG-04] registration and command outcome appear, filtered by device', async ({
    page,
  }) => {
    const name = unique('E2E Logged');
    await addSimulatedDevice(page, name);
    const power = page.getByRole('group', { name: 'Power' });
    await power.getByRole('switch').click();
    await expect(power.getByText('Applied')).toBeVisible();

    await page.getByRole('link', { name: 'Activity' }).click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Filter' }).click();
    await page.getByRole('combobox', { name: 'Device' }).selectOption({ label: name });
    await expect(page).toHaveURL(/deviceId=dev_/);
    // The picture above repeats events; the lines are the precise record.
    const lines = page.locator('.activity-line');
    await expect(lines.filter({ hasText: `${USER} turned on ${name}` })).toHaveCount(1);
    await expect(lines.filter({ hasText: `added ${name}` })).toHaveCount(1);

    await page.getByRole('button', { name: 'By people' }).click();
    await expect(page).toHaveURL(/show=people/);
    await expect(lines.filter({ hasText: `${USER} turned on ${name}` })).toHaveCount(1);
  });
});
