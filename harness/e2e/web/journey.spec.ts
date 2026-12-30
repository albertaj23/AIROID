import type { Page } from '@playwright/test';
import { HUB_URL, addSimulatedDevice, expect, test, unique } from './support.js';

/** Creates a group holding `deviceIds` (a device already in another group would be moved). */
async function createGroup(page: Page, name: string, deviceIds: string[]): Promise<string> {
  const res = await page.request.post('/api/v1/groups', {
    headers: { Origin: HUB_URL },
    data: { name, deviceIds },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

test.describe('The last hour and rooms (design 18.5 and 18.6)', () => {
  test('[FR-LOG-04] @realtime a command from another tab becomes a new step in its room lane', async ({
    page,
  }) => {
    const device = unique('E2E Journey');
    const group = unique('E2E Lane');
    const id = await addSimulatedDevice(page, device);
    await createGroup(page, group, [id]);

    await page.goto('/events');
    const hour = page.getByRole('region', { name: 'The last hour' });
    const lane = hour.getByRole('list', { name: `${group} activity` });
    await expect(lane).toBeVisible();
    const before = await lane.getByRole('listitem').count();

    // Another tab sends the command; this one is not touched and must update by itself.
    const other = await page.context().newPage();
    await other.goto(`/devices/${id}`);
    const power = other.getByRole('group', { name: 'Power' });
    await power.getByRole('switch').click();
    await expect(power.getByText('Applied')).toBeVisible();

    // Whichever way the new lamp started, the step says where the switch ended up.
    const now = (await power.getByRole('switch').isChecked()) ? 'on' : 'off';
    await expect.poll(() => lane.getByRole('listitem').count()).toBeGreaterThan(before);
    await expect(lane.getByRole('listitem').last()).toContainText(`${device} ${now}`);
    await other.close();
  });

  test('[FR-LOG-04] the Room filter narrows the page to the room', async ({ page }) => {
    const inGroup = unique('E2E In');
    const outside = unique('E2E Out');
    const group = unique('E2E Filter');
    const inId = await addSimulatedDevice(page, inGroup);
    await addSimulatedDevice(page, outside);
    const gid = await createGroup(page, group, [inId]);

    await page.goto('/events');
    const lines = page.locator('.activity-line');
    const added = (name: string) => lines.filter({ hasText: `added ${name}` });
    await expect(added(outside)).toHaveCount(1);
    await expect(added(inGroup)).toHaveCount(1);

    await page.getByRole('button', { name: 'Filter' }).click();
    const room = page.getByRole('combobox', { name: 'Room' });
    await room.selectOption({ label: group });
    await expect(page).toHaveURL(new RegExp(`group=${gid}`));
    await expect(added(inGroup)).toHaveCount(1);
    await expect(added(outside)).toHaveCount(0);

    await room.selectOption({ label: 'Not in a room' });
    await expect(added(outside)).toHaveCount(1);
    await expect(added(inGroup)).toHaveCount(0);
  });
});
