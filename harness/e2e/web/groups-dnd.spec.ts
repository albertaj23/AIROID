import type { Locator, Page } from '@playwright/test';
import { addSimulatedDevice, expect, HUB_URL, test, unique } from './support.js';

// UI4-01: drag-and-drop membership on the Groups board (docs/design/AIROID_DESIGN.md 19.1-19.3,
// ADR-0012), on the production build against the real hub. The hub is shared by every spec, so
// each test first removes all groups: the board then holds only the zones it creates.

const headers = { Origin: HUB_URL };

async function clearGroups(page: Page): Promise<void> {
  const res = await page.request.get('/api/v1/groups');
  const { items } = (await res.json()) as { items: { id: string }[] };
  for (const g of items) {
    const del = await page.request.delete(`/api/v1/groups/${g.id}`, { headers });
    expect(del.ok(), await del.text()).toBe(true);
  }
}

async function createGroup(page: Page, name: string, deviceIds: string[] = []): Promise<string> {
  const res = await page.request.post('/api/v1/groups', { headers, data: { name, deviceIds } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function groupsOf(page: Page, deviceId: string): Promise<string[]> {
  const res = await page.request.get(`/api/v1/devices/${deviceId}`);
  return ((await res.json()) as { groupIds: string[] }).groupIds;
}

const zone = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const chip = (page: Page, name: string) =>
  page.getByRole('button', { name: `Drag ${name}`, exact: true });

/**
 * Makes the window as tall as the page, so nothing can be scrolled out of it. The shared hub's
 * devices all sit in Ungrouped, so the board can be far taller than any fixed height; and while the
 * chips still move after a load, a click's retries may leave the page scrolled. A box measured then
 * is above the window, where the pointer reaches no zone (the flake of 'several selected devices').
 */
async function fitWindow(page: Page): Promise<void> {
  const height = await page.evaluate<number>('document.documentElement.scrollHeight');
  await page.setViewportSize({ width: 1280, height: Math.max(1600, height) });
  await expect.poll(() => page.evaluate('window.scrollY')).toBe(0);
}

/** A real mouse drag from the chip's handle to the top of a zone. */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  await fitWindow(page);
  // hover() waits until the chip has stopped moving (it may still be flying back after an Undo)
  // and nothing covers it; a press at a box measured mid-flight would miss it.
  await from.hover();
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 6, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + 40, { steps: 12 });
  await expect(to).toHaveAttribute('data-over', 'true');
  await page.mouse.up();
}

/** Two lamps in Alpha and an empty Beta. */
async function board(page: Page) {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await clearGroups(page);
  const one = unique('E2E Dnd one');
  const two = unique('E2E Dnd two');
  const oneId = await addSimulatedDevice(page, one);
  const twoId = await addSimulatedDevice(page, two);
  const alpha = unique('E2E Aa');
  const beta = unique('E2E Bb');
  const alphaId = await createGroup(page, alpha, [oneId, twoId]);
  const betaId = await createGroup(page, beta);
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/groups');
  await expect(zone(page, alpha).getByRole('link', { name: one })).toBeVisible();
  return { one, two, oneId, twoId, alpha, beta, alphaId, betaId, problems };
}

test.describe('Drag-and-drop membership (ADR-0012)', () => {
  test('[FR-DEV-07] drag between groups, Undo, drag out, and drag onto New group', async ({
    page,
  }) => {
    const b = await board(page);

    // Into Beta: no confirmation, a toast with Undo, and the hub agrees.
    await drag(page, chip(page, b.one), zone(page, b.beta));
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(zone(page, b.beta).getByRole('link', { name: b.one })).toBeVisible();
    await expect.poll(() => groupsOf(page, b.oneId)).toEqual([b.betaId]);
    const toast = page.getByRole('status').filter({ hasText: `Moved ${b.one} to ${b.beta}` });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => groupsOf(page, b.oneId)).toEqual([b.alphaId]);
    await expect(zone(page, b.alpha).getByRole('link', { name: b.one })).toBeVisible();

    // Out to Ungrouped.
    await drag(page, chip(page, b.one), zone(page, 'Ungrouped'));
    await expect.poll(() => groupsOf(page, b.oneId)).toEqual([]);
    await expect(zone(page, 'Ungrouped').getByRole('link', { name: b.one })).toBeVisible();

    // Onto New group: name it, and it survives a reload.
    const gamma = unique('E2E Cc');
    await drag(page, chip(page, b.one), zone(page, 'New group'));
    const field = page.getByRole('textbox', { name: 'Group name' });
    await expect(field).toBeFocused();
    await field.fill(gamma);
    await field.press('Enter');
    await expect(zone(page, gamma).getByRole('link', { name: b.one })).toBeVisible();
    await expect.poll(async () => (await groupsOf(page, b.oneId)).length).toBe(1);
    await page.reload();
    await expect(zone(page, gamma).getByRole('link', { name: b.one })).toBeVisible();
    await expect(zone(page, b.alpha).getByRole('link', { name: b.two })).toBeVisible();
    expect(b.problems).toEqual([]);
  });

  test('[FR-DEV-07] several selected devices move together, and the keyboard moves one back', async ({
    page,
  }) => {
    const b = await board(page);

    await page.getByRole('checkbox', { name: `Select ${b.one}` }).check();
    await page.getByRole('checkbox', { name: `Select ${b.two}` }).check();
    await drag(page, chip(page, b.one), zone(page, b.beta));
    await expect.poll(() => groupsOf(page, b.oneId)).toEqual([b.betaId]);
    await expect.poll(() => groupsOf(page, b.twoId)).toEqual([b.betaId]);
    await expect(
      page.getByRole('status').filter({ hasText: `Moved 2 devices to ${b.beta}` }),
    ).toBeVisible();

    const live = page.locator('[data-dnd-live]');
    await chip(page, b.two).focus();
    await page.keyboard.press('Space');
    await expect(live).toContainText(`Picked up ${b.two}. In ${b.beta}.`);
    await page.keyboard.press('ArrowLeft');
    await expect(live).toHaveText(`Over ${b.alpha}, 0 devices`);
    await page.keyboard.press('Space');
    await expect(live).toHaveText(`Moved ${b.two} to ${b.alpha}. Undo available.`);
    await expect.poll(() => groupsOf(page, b.twoId)).toEqual([b.alphaId]);
    await expect(chip(page, b.two)).toBeFocused();

    // Escape leaves it where it is.
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(live).toHaveText(`Cancelled. ${b.two} stays in ${b.alpha}.`);
    expect(await groupsOf(page, b.twoId)).toEqual([b.alphaId]);
    expect(b.problems).toEqual([]);
  });
});
