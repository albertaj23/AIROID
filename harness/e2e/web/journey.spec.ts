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

test.describe('Activity journey and groups (UI3-03, design 18.5 and 18.6)', () => {
  test('[FR-LOG-04] @realtime a command from another tab becomes a new step in its group lane', async ({
    page,
  }) => {
    const device = unique('E2E Journey');
    const group = unique('E2E Lane');
    const id = await addSimulatedDevice(page, device);
    await createGroup(page, group, [id]);

    await page.goto('/events');
    const journey = page.getByRole('region', { name: 'Activity journey' });
    await expect(journey.getByText("Lanes show each device's current group")).toBeVisible();
    const lane = journey.getByRole('list', { name: `${group} activity` });
    await expect(lane).toBeVisible();
    const before = await lane.getByRole('listitem').count();
    await expect(lane.getByText(`${device}: set power to On`)).toHaveCount(0);

    // Another tab sends the command; this one is not touched and must update by itself.
    const other = await page.context().newPage();
    await other.goto(`/devices/${id}`);
    const power = other.getByRole('group', { name: 'Power' });
    await power.getByRole('switch').click();
    await expect(power.getByText('Applied')).toBeVisible();

    await expect(lane.getByText(`${device}: set power to On`)).toBeVisible();
    expect(await lane.getByRole('listitem').count()).toBeGreaterThan(before);
    await other.close();
  });

  test('[FR-LOG-04] the Group filter narrows the timeline to the group', async ({ page }) => {
    const inGroup = unique('E2E In');
    const outside = unique('E2E Out');
    const group = unique('E2E Filter');
    const inId = await addSimulatedDevice(page, inGroup);
    await addSimulatedDevice(page, outside);
    const gid = await createGroup(page, group, [inId]);

    await page.goto('/events');
    const timeline = page.locator('ol.events');
    await expect(timeline.getByText(`${outside} was registered`)).toBeVisible();
    await expect(timeline.getByText(`${inGroup} was registered`)).toBeVisible();

    // The selects' label text includes their options, so pick them by position: Device, Type, Group.
    const filters = page.getByRole('group', { name: 'Filter events' }).getByRole('combobox');
    await filters.nth(2).selectOption({ label: group });
    await expect(page).toHaveURL(new RegExp(`group=${gid}`));
    await expect(timeline.getByText(`${inGroup} was registered`)).toBeVisible();
    await expect(timeline.getByText(`${outside} was registered`)).toHaveCount(0);
    // Each row of that group carries the group tag.
    await expect(timeline.locator('.event__group').first()).toHaveText(group);

    await filters.nth(2).selectOption({ label: 'Ungrouped' });
    await expect(timeline.getByText(`${outside} was registered`)).toBeVisible();
    await expect(timeline.getByText(`${inGroup} was registered`)).toHaveCount(0);
  });
});
