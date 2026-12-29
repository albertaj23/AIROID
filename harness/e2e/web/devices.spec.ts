import { addSimulatedDevice, expect, reported, test, unique, waitForStatus } from './support.js';

test.describe('Devices and controls (G8, FR-UI, FR-CMD)', () => {
  test('[FR-DEV-01] add a simulated light; it is listed on the dashboard, also after a reload', async ({
    page,
  }) => {
    const name = unique('E2E Light');
    await addSimulatedDevice(page, name);
    await page.getByRole('link', { name: 'Overview' }).click();
    const lights = page.getByRole('region', { name: 'Lights' });
    await expect(lights.getByRole('article', { name })).toBeVisible();
    await page.reload();
    await expect(lights.getByRole('article', { name })).toBeVisible();
  });

  test('[FR-UI-05] toggle power: the switch shows the value the device confirmed', async ({
    page,
  }) => {
    const id = await addSimulatedDevice(page, unique('E2E Power'));
    const power = page.getByRole('group', { name: 'Power' });
    const sw = power.getByRole('switch', { name: 'Power' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await sw.click();
    await expect(power.getByText('Applied')).toBeVisible();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    expect((await reported(page.request, id)).power).toBe(true);
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    expect((await reported(page.request, id)).power).toBe(false);
  });

  test('[FR-UI-05] brightness: the number input and the slider both set the reported value', async ({
    page,
  }) => {
    const id = await addSimulatedDevice(page, unique('E2E Dimmer'));
    const group = page.getByRole('group', { name: 'Brightness' });
    const input = group.getByRole('spinbutton', { name: 'Brightness' });
    await input.fill('35');
    await input.press('Enter');
    await expect(group.getByText('Applied')).toBeVisible();
    await expect(input).toHaveValue('35');
    expect((await reported(page.request, id)).brightness).toBe(35);

    const slider = group.getByRole('slider', { name: 'Brightness slider' });
    await expect(slider).toBeEnabled();
    await slider.focus();
    await slider.press('ArrowRight');
    await expect.poll(async () => (await reported(page.request, id)).brightness).toBe(36);
    await expect(slider).toHaveValue('36');
  });

  test('[FR-SIM-05] take a device offline, then "Bring online"', async ({ page }) => {
    const id = await addSimulatedDevice(page, unique('E2E Flaky'));
    await waitForStatus(page.request, id, 'online');
    await page.reload(); // without realtime, the page-load snapshot brings the status
    await page.getByRole('button', { name: 'Take offline' }).click();
    await expect(page.getByRole('note')).toContainText('This device is offline');
    await expect(page.getByRole('button', { name: 'Take offline' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Bring online' }).click();
    await expect(page.getByRole('button', { name: 'Take offline' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bring online' })).toHaveCount(0);
    await waitForStatus(page.request, id, 'online');
  });

  test('[FR-CMD-05] command history lists the commands sent from the page', async ({ page }) => {
    await addSimulatedDevice(page, unique('E2E History'));
    const power = page.getByRole('group', { name: 'Power' });
    await power.getByRole('switch').click();
    await expect(power.getByText('Applied')).toBeVisible();
    const history = page.getByRole('region', { name: 'Command history' });
    await expect(history.getByText('Set power to On')).toBeVisible();
    await expect(history.getByText('Succeeded')).toBeVisible();
  });

  test('[FR-CMD-01] each click sends a fresh idempotency key (CCR-REV-001)', async ({ page }) => {
    await addSimulatedDevice(page, unique('E2E Keys'));
    const keys: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/commands')) {
        keys.push((r.postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      }
    });
    const sw = page.getByRole('switch', { name: 'Power' });
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(keys[0]).not.toBe(keys[1]);
  });
});
