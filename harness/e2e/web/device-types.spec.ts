import { expect, reported, test, unique, addSimulatedDevice } from './support.js';

test.describe('Device types and unknown devices (UI7-02)', () => {
  test('filter the explorer to Sensors; add an unknown device and control it', async ({ page }) => {
    const lamp = unique('E2E Type Lamp');
    const sensor = unique('E2E Type Sensor');
    await addSimulatedDevice(page, lamp, 'light');
    await addSimulatedDevice(page, sensor, 'sensor');

    await page.goto('/');
    const explorer = page.locator('#devices');
    const show = explorer.getByRole('combobox', { name: 'Show' });
    await show.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('sen');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/[?&]show=sensors/);
    await expect(explorer.getByRole('article', { name: sensor })).toBeVisible();
    await expect(explorer.getByRole('article', { name: lamp })).toHaveCount(0);
    await page.reload();
    await expect(show).toContainText('Sensors');
    await expect(explorer.getByRole('article', { name: lamp })).toHaveCount(0);

    const name = unique('E2E Gadget');
    await page.goto('/devices/new');
    const panel = page.getByRole('region', { name: 'Simulated device' });
    await panel.getByRole('combobox', { name: 'Device type' }).click();
    await panel.getByRole('option', { name: 'Unknown device' }).click();
    const one = panel.getByRole('group', { name: 'Feature 1' });
    await one.getByLabel('Feature name').fill('Valve');
    await panel.getByRole('button', { name: 'Add feature' }).click();
    const two = panel.getByRole('group', { name: 'Feature 2' });
    await two.getByLabel('Feature name').fill('Pressure');
    await two.getByLabel('Kind').selectOption('number');
    await two.getByLabel('Access').selectOption('read');
    await two.getByLabel('Minimum').fill('2');
    await two.getByLabel('Unit').fill('bar');
    await expect(panel.locator('figure')).toContainText('2 bar');
    await panel.getByLabel('Name', { exact: true }).fill(name);
    await panel.getByRole('button', { name: 'Add device' }).click();

    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    const id = new URL(page.url()).pathname.split('/').pop()!;
    const valve = page.getByRole('group', { name: 'Valve' });
    await valve.getByRole('switch').click();
    await expect(valve.getByText('Applied')).toBeVisible();
    await expect(valve.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(await reported(page.request, id)).toEqual({ valve: true, pressure: 2 });
    await expect(page.getByRole('group', { name: 'Pressure' })).toContainText('2 bar');

    await page.goto('/?show=unknown');
    await expect(
      page.getByRole('region', { name: 'Unknown devices' }).getByRole('article', { name }),
    ).toBeVisible();
  });
});
