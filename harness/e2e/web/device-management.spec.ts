import type { Page } from '@playwright/test';
import { addSimulatedDevice, expect, HUB_URL, slideConfirm, test, unique } from './support.js';

// UI7-01: rename in place, "Add devices" from inside a group, keyboard selection and Delete, on the
// production build against the real hub.

const headers = { Origin: HUB_URL };

async function createGroup(page: Page, name: string): Promise<string> {
  const res = await page.request.post('/api/v1/groups', { headers, data: { name } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function device(page: Page, id: string) {
  const res = await page.request.get(`/api/v1/devices/${id}`);
  if (res.status() === 404) return undefined;
  return (await res.json()) as { name: string; groupIds: string[] };
}

test.describe('Device management (UI7-01)', () => {
  test('[FR-DEV-04][FR-DEV-07] rename in place, add two from inside a group, delete them', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    const one = unique('E2E Manage one');
    const two = unique('E2E Manage two');
    const oneId = await addSimulatedDevice(page, one);
    const twoId = await addSimulatedDevice(page, two);
    const groupName = unique('E2E Manage group');
    const groupId = await createGroup(page, groupName);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(m.text());
    });

    // Rename on the device page: click the name, type, Enter.
    const renamed = unique('E2E Renamed');
    await page.goto(`/devices/${oneId}`);
    await page.getByRole('heading', { level: 1 }).getByRole('button', { name: one }).click();
    const field = page.getByRole('textbox', { name: `Name of ${one}` });
    await field.fill(renamed);
    await field.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible();
    await expect.poll(async () => (await device(page, oneId))?.name).toBe(renamed);

    // Add both from inside the group.
    await page.goto('/groups');
    const zone = page.getByRole('group', { name: groupName, exact: true });
    await zone.getByRole('button', { name: `Add devices to ${groupName}` }).click();
    const picker = page.getByRole('dialog', { name: `Add devices to ${groupName}` });
    for (const name of [renamed, two]) {
      await picker.getByRole('searchbox').fill(name);
      await picker.getByRole('checkbox', { name }).check();
    }
    await picker.getByRole('button', { name: 'Add 2 devices' }).click();
    await expect(zone.getByRole('link', { name: renamed })).toBeVisible();
    await expect(zone.getByRole('link', { name: two })).toBeVisible();
    await expect.poll(async () => (await device(page, twoId))?.groupIds).toEqual([groupId]);

    // F2 renames a chip.
    const chipName = unique('E2E Chip');
    await zone.getByRole('checkbox', { name: `Select ${two}` }).focus();
    await page.keyboard.press('F2');
    await zone.getByRole('textbox', { name: `Name of ${two}` }).fill(chipName);
    await page.keyboard.press('Enter');
    await expect(zone.getByRole('link', { name: chipName })).toBeVisible();
    await expect(zone.getByRole('checkbox', { name: `Select ${chipName}` })).toBeFocused();

    // Select both with the keyboard and delete them.
    await page.keyboard.press('ControlOrMeta+a');
    await expect(page.locator('[data-selection-live]')).toHaveText('2 devices selected');
    await page.keyboard.press('Delete');
    const confirm = page.getByRole('alertdialog', { name: 'Delete 2 devices?' });
    await expect(confirm).toContainText(renamed);
    await slideConfirm(confirm.getByRole('button', { name: 'Slide to delete 2 devices' }));
    await expect(confirm).toHaveCount(0);
    await expect(zone.getByRole('link')).toHaveCount(0);
    expect(await device(page, oneId)).toBeUndefined();
    expect(await device(page, twoId)).toBeUndefined();
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);

    await page.request.delete(`/api/v1/groups/${groupId}`, { headers });
  });
});
