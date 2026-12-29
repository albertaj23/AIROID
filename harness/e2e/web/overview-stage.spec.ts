import type { Locator } from '@playwright/test';
import { addSimulatedDevice, expect, reported, test, unique } from './support.js';

/**
 * A device's chip in the Dock. The hub is shared by every spec, so the Dock may be collapsed into
 * group chips (UI3-02, 18.1); the new devices are ungrouped, so focusing the "Ungrouped" group chip
 * expands them in place.
 */
async function dockChip(dock: Locator, name: string): Promise<Locator> {
  const chip = dock.getByRole('button', { name, exact: true });
  if ((await chip.count()) === 0) await dock.getByRole('button', { name: /^Ungrouped, / }).focus();
  return chip;
}

// UI2-06: Stage -> Dock -> Focus sheet on the production build, against the real hub.
test.describe('Overview Stage, Dock and Focus sheet (UI2-06)', () => {
  test('[UI2-06] Stage Objects, the Dock on scroll, and a command from the Focus sheet', async ({
    page,
  }) => {
    const names = [unique('E2E Stage Lamp'), unique('E2E Stage Plug'), unique('E2E Stage Heat')];
    const ids: string[] = [];
    ids.push(await addSimulatedDevice(page, names[0]!, 'light'));
    ids.push(await addSimulatedDevice(page, names[1]!, 'plug'));
    ids.push(await addSimulatedDevice(page, names[2]!, 'thermostat'));

    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeAttached();
    // The Stage: live Objects on the floor line (the hub is shared, so only the first 8 are shown).
    const stage = page.getByRole('list', { name: 'Devices on the Stage' });
    await expect(stage.locator('.obj').first()).toBeVisible();
    await expect(page.locator('[data-iris-anchor]')).toHaveCount(1);
    await expect(page.locator('.stage [data-iris-anchor]')).toHaveCount(1);

    // Scroll down: the Dock appears with a chip for each of the three devices.
    await expect(page.getByRole('toolbar', { name: 'Devices' })).toHaveCount(0);
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    const dock = page.getByRole('toolbar', { name: 'Devices' });
    await expect(dock).toBeVisible();
    for (const n of names) await expect(await dockChip(dock, n)).toBeVisible();
    // One Iris at a time: it has moved into the Dock.
    await expect(page.locator('[data-iris-anchor]')).toHaveCount(1);
    await expect(dock.locator('[data-iris-anchor]')).toHaveCount(1);

    // Open the plug's Focus sheet from its chip.
    const chip = await dockChip(dock, names[1]!);
    await chip.click();
    const sheet = page.getByRole('dialog', { name: names[1]! });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`focus=${ids[1]}`));

    // Hold the command for a moment so "Sending…" can be seen before the hub confirms it.
    await page.route('**/api/v1/devices/*/commands', async (route) => {
      if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 700));
      await route.continue();
    });
    const plug = sheet.getByRole('img', { name: new RegExp(`^${names[1]}, online, off`) });
    await expect(plug).toBeVisible();
    await sheet.locator('[data-zone="socket"]').click();
    await expect(sheet.getByText('Sending…').first()).toBeVisible();
    // The confirmed state: the Object's own label (from the reported state) now says "on".
    await expect(
      sheet.getByRole('img', { name: new RegExp(`^${names[1]}, online, on`) }),
    ).toBeVisible();
    await expect(sheet.getByText('Sending…')).toHaveCount(0);
    expect((await reported(page.request, ids[1]!)).power).toBe(true);

    // Escape closes the sheet and focus returns to the chip that opened it.
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page).not.toHaveURL(/focus=/);
    await expect(chip).toBeFocused();
  });

  test('[UI2-06] reduced motion: no scroll scaling, a plain sticky Dock once the Stage is out of view', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const name = unique('E2E Calm Lamp');
    await addSimulatedDevice(page, name, 'light');
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto('/');
    await expect(page.locator('.hero')).toHaveAttribute('data-scroll-fx', 'off');
    const row = page.locator('.stage__row');
    await expect(row).toBeVisible();
    await page.evaluate('window.scrollTo(0, 250)');
    // Scrolled part-way: nothing is scaled or shrunk (no inline style at all on the Stage parts).
    await expect(row).not.toHaveAttribute('style', /./);
    await expect(page.locator('.stage')).not.toHaveAttribute('style', /./);
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    const dock = page.getByRole('toolbar', { name: 'Devices' });
    await expect(dock).toBeVisible();
    await expect(await dockChip(dock, name)).toBeVisible();
  });
});
