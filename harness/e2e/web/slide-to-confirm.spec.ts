import type { Page } from '@playwright/test';
import { expect, slideConfirm, test, unique } from './support.js';

/** A new empty group on the Groups page, with its "Delete group?" dialog open. */
async function openDelete(page: Page) {
  const name = unique('E2E Slide');
  await page.goto('/groups');
  const form = page.getByRole('form', { name: 'New group' });
  await form.getByLabel('Name').fill(name);
  await form.getByRole('button', { name: 'Create group' }).click();
  const row = page.getByRole('listitem', { name });
  await row.getByLabel(`Options for ${name}`).click();
  await row.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('alertdialog', { name: `Delete group ${name}?` });
  const slide = dialog.getByRole('button', { name: 'Slide to delete group' });
  await expect(slide).toBeVisible();
  return { row, dialog, slide };
}

test.describe('Slide to confirm (G8, design 21)', () => {
  test('[FR-DEV-07] a real mouse drag deletes a group; letting go early does not', async ({
    page,
  }) => {
    const { row, dialog, slide } = await openDelete(page);
    const box = await slide.boundingBox();
    if (!box) throw new Error('the slider has no box');
    const y = box.y + box.height / 2;
    const start = box.x + 28;
    const travel = box.width - 58;

    await page.mouse.move(start, y);
    await page.mouse.down();
    await page.mouse.move(start + travel / 2, y, { steps: 10 });
    await page.waitForTimeout(150); // at rest, so the release is not a flick
    await page.mouse.up();
    await expect.poll(() => slide.evaluate((el) => el.style.getPropertyValue('--p'))).toBe('0');
    await expect(dialog).toBeVisible();

    await page.mouse.move(start, y);
    await page.mouse.down();
    await page.mouse.move(start + travel + 10, y, { steps: 10 });
    await page.mouse.up();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(0);
  });

  test('[FR-DEV-07] the keyboard deletes a group', async ({ page }) => {
    const { row, dialog, slide } = await openDelete(page);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await slide.focus();
    await page.keyboard.press('Enter'); // a tap is not enough
    await expect(dialog).toBeVisible();
    await slideConfirm(slide);
    await expect(row).toHaveCount(0);
  });
});
