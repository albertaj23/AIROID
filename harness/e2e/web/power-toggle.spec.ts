import type { Page } from '@playwright/test';
import { addSimulatedDevice, expect, HUB_URL, reported, test, unique } from './support.js';

// UI7-03: the per-device power switch against the real hub.

/** A new simulated light alone in a new group, so it is on the Stage however full the hub is. */
async function lampInGroup(page: Page, label: string) {
  const name = unique(label);
  const id = await addSimulatedDevice(page, name, 'light');
  const res = await page.request.post('/api/v1/groups', {
    headers: { Origin: HUB_URL },
    data: { name: unique('E2E Power'), deviceIds: [id] },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return { id, name };
}

const power = async (page: Page, id: string) => (await reported(page.request, id)).power;

test.describe('Per-device power switch (UI7-03)', () => {
  test('[UI7-03] @realtime toggles a light from the Overview Stage', async ({ page }) => {
    const lamp = await lampInGroup(page, 'E2E Power Stage');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const sw = page.locator('.stage').getByRole('switch', { name: `Power, ${lamp.name}` });
    await expect(sw).toBeVisible();
    const before = (await power(page, lamp.id)) === true;
    await expect(sw).toHaveAttribute('aria-checked', String(before));

    await sw.click();
    await expect.poll(() => power(page, lamp.id)).toBe(!before);
    await expect(sw).toHaveAttribute('aria-checked', String(!before));
    await expect(sw).not.toHaveAttribute('data-pending', /./);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Keyboard: Space turns it back.
    await sw.focus();
    await page.keyboard.press('Space');
    await expect.poll(() => power(page, lamp.id)).toBe(before);
    await expect(sw).toHaveAttribute('aria-checked', String(before));

    // Arrange mode hides it.
    await page.getByRole('button', { name: 'Arrange' }).click();
    await expect(sw).toHaveCount(0);
  });

  test('[UI7-03] @realtime toggles a light from a Groups board chip', async ({ page }) => {
    const lamp = await lampInGroup(page, 'E2E Power Chip');
    await page.goto('/groups');
    const sw = page.getByRole('switch', { name: `Power, ${lamp.name}` });
    await expect(sw).toBeVisible();
    const before = (await power(page, lamp.id)) === true;

    await sw.click();
    await expect.poll(() => power(page, lamp.id)).toBe(!before);
    await expect(sw).toHaveAttribute('aria-checked', String(!before));

    // A press that moves is not a drag of the chip.
    const b = (await sw.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 200, b.y + 120, { steps: 5 });
    await expect(page.locator('.chip[data-dragging]')).toHaveCount(0);
    await page.mouse.up();
  });
});
