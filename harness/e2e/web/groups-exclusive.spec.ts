import { addSimulatedDevice, expect, reported, test, unique } from './support.js';
import type { Page } from '@playwright/test';

async function createGroup(page: Page, name: string) {
  await page.goto('/groups');
  const form = page.getByRole('form', { name: 'New group' });
  await form.getByLabel('Name').fill(name);
  await form.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('listitem', { name })).toBeVisible();
}

test.describe('Exclusive groups and group actions (ADR-0011)', () => {
  test('[FR-DEV-07] a device moved on the board is in one group, group actions report per member, and pickers ask first', async ({
    page,
  }) => {
    const lamp = unique('E2E Lamp');
    const spare = unique('E2E Spare');
    const alpha = unique('E2E Alpha');
    const beta = unique('E2E Beta');
    const lampId = await addSimulatedDevice(page, lamp);
    const spareId = await addSimulatedDevice(page, spare);
    await createGroup(page, alpha);
    await createGroup(page, beta);

    const membersOf = (group: string) => page.getByRole('group', { name: `Devices in ${group}` });
    const moveTo = async (device: string, group: string) => {
      await page.getByRole('button', { name: `Move ${device} to…` }).click();
      await page.getByRole('menuitem', { name: group, exact: true }).click();
      await expect(membersOf(group).getByRole('link', { name: device })).toBeVisible();
    };

    // Alpha gets both devices, then one moves on to Beta: a move from the board never asks.
    await moveTo(lamp, alpha);
    await moveTo(spare, alpha);
    await moveTo(lamp, beta);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect
      .poll(async () => (await page.request.get(`/api/v1/devices/${spareId}`)).json())
      .toHaveProperty('groupIds.length', 1);
    await page.reload();
    await expect(membersOf(alpha).getByRole('link', { name: spare })).toBeVisible();
    await expect(membersOf(alpha).getByRole('link', { name: lamp })).toHaveCount(0);
    await expect(membersOf(beta).getByRole('link', { name: lamp })).toBeVisible();

    // Group action: every submitted member reaches its own final result.
    const alphaAgain = page.getByRole('listitem', { name: alpha });
    await alphaAgain.getByRole('button', { name: 'All on' }).click();
    await expect(alphaAgain.locator('.group-results__summary')).toHaveText('1 done');
    await expect(alphaAgain.getByRole('list', { name: 'Results per device' })).toContainText(spare);
    await expect.poll(async () => (await reported(page.request, spareId))['power']).toBe(true);
    await alphaAgain.getByRole('button', { name: 'All off' }).click();
    await expect.poll(async () => (await reported(page.request, spareId))['power']).toBe(false);
    // The device in the other group was not touched by Alpha's action.
    expect((await reported(page.request, lampId))['power']).not.toBe(true);

    // The device editor is single choice and asks before moving too.
    await page.goto(`/devices/${lampId}/edit`);
    const picker = page.getByRole('group', { name: 'Group' });
    await expect(picker.getByRole('radio', { name: beta })).toBeChecked();
    await picker.getByRole('radio', { name: alpha }).click();
    await expect(page.getByRole('alertdialog')).toContainText(
      `Move ${lamp} from ${beta} to ${alpha}?`,
    );
    await page.getByRole('alertdialog').getByRole('button', { name: 'Move' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { name: lamp, level: 1 })).toBeVisible();
    const device = await (await page.request.get(`/api/v1/devices/${lampId}`)).json();
    expect(device.groupIds).toHaveLength(1);
  });
});
