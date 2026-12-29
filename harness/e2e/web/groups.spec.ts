import { addSimulatedDevice, expect, test, unique } from './support.js';

test.describe('Groups (G8, FR-DEV-07)', () => {
  test('[FR-DEV-07] create a group, add a device, see it grouped on the dashboard', async ({
    page,
  }) => {
    const device = unique('E2E Grouped');
    const group = unique('E2E Room');
    await addSimulatedDevice(page, device);

    await page.getByRole('link', { name: 'Groups', exact: true }).click();
    const form = page.getByRole('form', { name: 'New group' });
    await form.getByLabel('Name').fill(group);
    await form.getByRole('button', { name: 'Create group' }).click();
    const row = page.getByRole('listitem', { name: group });
    await expect(row).toBeVisible();

    await page.getByRole('button', { name: `Move ${device} to…` }).click();
    const saved = page.waitForResponse((r) => r.url().endsWith('/members') && r.ok());
    await page.getByRole('menuitem', { name: group, exact: true }).click();
    await saved;
    await expect(row.getByRole('link', { name: device })).toBeVisible();

    await page.goto('/?by=group');
    const section = page.getByRole('region', { name: group });
    await expect(section.getByRole('article', { name: device })).toBeVisible();
    await page.reload(); // membership is stored on the hub, not just in this page
    await expect(section.getByRole('article', { name: device })).toBeVisible();
  });
});
