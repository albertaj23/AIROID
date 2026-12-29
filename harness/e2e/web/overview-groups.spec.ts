import type { Locator, Page } from '@playwright/test';
import { expect, HUB_URL, test, unique } from './support.js';

// UI3-02: one cluster per group on the Overview Stage (docs/design/AIROID_DESIGN.md 18.1), the
// grouped Dock and the group Focus sheet (18.2), on the production build against the real hub.
// The hub is shared by every spec, so the first thing each test does is remove all groups: after
// that the clusters are exactly the groups the test creates plus "Ungrouped" (devices left
// without a group, which a test adds on purpose).

const headers = { Origin: HUB_URL };

async function clearGroups(page: Page): Promise<void> {
  const res = await page.request.get('/api/v1/groups');
  const { items } = (await res.json()) as { items: { id: string }[] };
  for (const g of items) {
    const del = await page.request.delete(`/api/v1/groups/${g.id}`, { headers });
    expect(del.ok(), await del.text()).toBe(true);
  }
}

async function addLamp(page: Page, name: string): Promise<string> {
  const profiles = await page.request.get('/api/v1/simulator/profiles');
  const body = (await profiles.json()) as {
    items: { profile: string; type: string; capabilities: unknown[]; defaultConfig: object }[];
  };
  const p = body.items.find((x) => x.profile === 'light')!;
  const res = await page.request.post('/api/v1/devices', {
    headers,
    data: {
      name,
      type: p.type,
      connection: 'simulator',
      capabilities: p.capabilities,
      adapterConfig: p.defaultConfig,
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

/** A group with `size` new lamps; resolves with its id, name and the lamp names. */
async function addGroup(page: Page, label: string, size: number) {
  const name = unique(label);
  const lamps = Array.from({ length: size }, (_, i) => `${name} lamp ${i + 1}`);
  const deviceIds: string[] = [];
  for (const l of lamps) deviceIds.push(await addLamp(page, l));
  const res = await page.request.post('/api/v1/groups', { headers, data: { name, deviceIds } });
  expect(res.ok(), await res.text()).toBe(true);
  const id = ((await res.json()) as { id: string }).id;
  return { id, name, lamps, deviceIds };
}

const cluster = (page: Page, id: string) => page.locator(`.stage__row [data-cluster="${id}"]`);
const stageRow = (page: Page) => page.locator('.stage__row');

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('element has no box');
  return b;
}

test.describe('Overview clusters, grouped Dock and group Focus (UI3-02)', () => {
  test('[UI3-02] one cluster per group, side by side at desktop widths and a grid beyond three', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await clearGroups(page);
    await addLamp(page, unique('E2E Loose'));
    const small = await addGroup(page, 'E2E Small', 1);
    const big = await addGroup(page, 'E2E Big', 3);

    await page.goto('/');
    // Two groups and the ungrouped lamp: three clusters, side by side.
    await expect(stageRow(page)).toHaveAttribute('data-mode', 'side');
    await expect(page.locator('.stage__row > .cluster')).toHaveCount(3);
    await expect(cluster(page, small.id).getByRole('heading', { name: small.name })).toBeVisible();
    await expect(cluster(page, big.id).getByText('3 devices')).toBeVisible();
    await expect(cluster(page, '_none').getByRole('heading', { name: 'Ungrouped' })).toBeVisible();
    // Ungrouped is last.
    const ids = await page
      .locator('.stage__row > .cluster')
      .evaluateAll((els) =>
        els.map((e) => (e as unknown as { dataset: { cluster: string } }).dataset.cluster),
      );
    expect(ids.at(-1)).toBe('_none');

    const a = await box(cluster(page, small.id));
    const b = await box(cluster(page, big.id));
    const u = await box(cluster(page, '_none'));
    // One row: the clusters' tops are equal or their vertical extents overlap, and x increases.
    const bottoms = [a, b, u].map((r) => r.y + r.height);
    for (const r of [a, b, u]) expect(r.y).toBeLessThan(Math.min(...bottoms));
    // Groups by name ("Big" before "Small"), Ungrouped last: x increases in that order.
    expect(ids).toEqual([big.id, small.id, '_none']);
    expect(b.x).toBeLessThan(a.x);
    expect(a.x).toBeLessThan(u.x);
    for (const r of [a, b, u]) expect(r.width).toBeGreaterThanOrEqual(279);
    // Widths follow the member count (the weight is the count, never narrower than 280 px): the
    // group of three is at least as wide as the group of one. The hub also holds devices from other
    // specs, so a large Ungrouped cluster can push both groups down to the 280 px minimum.
    expect(b.width).toBeGreaterThanOrEqual(a.width - 1);
    await expect(cluster(page, big.id)).toHaveCSS('flex-grow', '3');
    await expect(cluster(page, small.id)).toHaveCSS('flex-grow', '1');

    // Two more groups: five clusters with Ungrouped, so a 3-column grid of card Objects. Clusters
    // stand on their floor lines (aligned at the bottom), so rows are compared by their bottoms.
    await addGroup(page, 'E2E Third', 1);
    await addGroup(page, 'E2E Fourth', 2);
    await page.reload();
    await expect(stageRow(page)).toHaveAttribute('data-mode', 'grid');
    await expect(stageRow(page)).toHaveAttribute('data-cols', '3');
    await expect(stageRow(page)).toHaveAttribute('data-size', 'card');
    const bottomsGrid = await page
      .locator('.stage__row > .cluster')
      .evaluateAll((els) =>
        els.map((e) =>
          Math.round(
            (
              e as unknown as { getBoundingClientRect(): { bottom: number } }
            ).getBoundingClientRect().bottom,
          ),
        ),
      );
    expect(bottomsGrid).toHaveLength(5);
    // Three in the first row, two in the second (below the first).
    expect(Math.abs(bottomsGrid[0]! - bottomsGrid[1]!)).toBeLessThanOrEqual(1);
    expect(Math.abs(bottomsGrid[0]! - bottomsGrid[2]!)).toBeLessThanOrEqual(1);
    expect(Math.abs(bottomsGrid[3]! - bottomsGrid[4]!)).toBeLessThanOrEqual(1);
    expect(bottomsGrid[3]!).toBeGreaterThan(bottomsGrid[0]!);

    // Resizing re-lays the Stage out without a reload: tablet = 2 per row, phone = stacked.
    await page.setViewportSize({ width: 800, height: 900 });
    await expect(stageRow(page)).toHaveAttribute('data-cols', '2');
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(stageRow(page)).toHaveAttribute('data-mode', 'stack');
    const stacked = await page.locator('.stage__row > .cluster').evaluateAll((els) =>
      els.map((e) => {
        const r = (
          e as unknown as { getBoundingClientRect(): { top: number; bottom: number; left: number } }
        ).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left };
      }),
    );
    for (let i = 1; i < stacked.length; i++) {
      expect(stacked[i]!.top).toBeGreaterThanOrEqual(stacked[i - 1]!.bottom - 1);
      expect(Math.abs(stacked[i]!.left - stacked[0]!.left)).toBeLessThanOrEqual(1);
    }
  });

  test('[UI3-02] a single cluster is one wide cluster; phone stacks two', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await clearGroups(page);
    await addLamp(page, unique('E2E Loose'));
    await page.reload();
    // Every device is ungrouped.
    await expect(stageRow(page)).toHaveAttribute('data-mode', 'wide');
    await expect(page.locator('.stage__row > .cluster')).toHaveCount(1);
    await expect(page.locator('[data-iris-anchor]')).toHaveCount(1);

    const g = await addGroup(page, 'E2E Pair', 2);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.reload();
    await expect(stageRow(page)).toHaveAttribute('data-mode', 'stack');
    const first = await box(cluster(page, g.id));
    const second = await box(cluster(page, '_none'));
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1);
  });

  test('[UI3-02] the group Focus sheet: members, a member with a back arrow, Escape returns focus', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await clearGroups(page);
    const g = await addGroup(page, 'E2E Sheet', 2);
    await page.goto('/');

    const header = cluster(page, g.id).locator('.cluster__name');
    await header.click();
    const sheet = page.getByRole('dialog', { name: g.name, exact: true });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/focus=group(:|%3A)grp_/);
    await expect(sheet.getByText('2 devices')).toBeVisible();
    await expect(sheet.locator('.gfocus__member')).toHaveCount(2);
    await expect(sheet.locator('.obj[data-interactive="true"]')).toHaveCount(2);

    // Tab stays inside the dialog.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(
        await sheet.evaluate((el) =>
          (el as unknown as { contains(n: unknown): boolean }).contains(
            (globalThis as unknown as { document: { activeElement: unknown } }).document
              .activeElement,
          ),
        ),
      ).toBe(true);
    }

    // A member switches the sheet to that device; the back arrow returns to the group.
    await sheet.getByRole('button', { name: `Open ${g.lamps[0]}` }).click();
    const device = page.getByRole('dialog', { name: g.lamps[0]! });
    await expect(device).toBeVisible();
    await expect(page).toHaveURL(/from=grp_/);
    await device.getByRole('button', { name: `Back to ${g.name}` }).click();
    await expect(page.getByRole('dialog', { name: g.name, exact: true })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).not.toHaveURL(/focus=/);
    await expect(header).toBeFocused();

    // A shared link opens the group straight away.
    await page.goto(`/?focus=group:${g.id}`);
    await expect(page.getByRole('dialog', { name: g.name, exact: true })).toBeVisible();
  });

  test('[UI3-02] the Dock groups its chips; a group chip opens the group sheet', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await page.goto('/');
    await clearGroups(page);
    const g = await addGroup(page, 'E2E Dockers', 2);
    await page.goto('/');
    await expect(page.locator('.stage__row')).toBeVisible();
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    const dock = page.getByRole('toolbar', { name: 'Devices' });
    await expect(dock).toBeVisible();
    // The hub may hold other devices too, so the Dock is full or collapsed depending on its width:
    // both ways the group is there, and Enter on its group chip (or its label's chips) works.
    const group = dock.getByRole('group', { name: g.name });
    await expect(group).toBeVisible();
    const collapsed =
      (await dock.locator('.odock__chips').getAttribute('data-mode')) === 'collapsed';
    if (collapsed) {
      const chip = group.getByRole('button', { name: new RegExp(`^${g.name}, 2 devices$`) });
      await chip.focus();
      await expect(group.getByRole('button', { name: g.lamps[0]! })).toBeVisible(); // expands on focus
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: g.name, exact: true })).toBeVisible();
    } else {
      await expect(group.getByText(g.name)).toBeVisible();
      await expect(group.getByRole('button')).toHaveCount(2);
      await group.getByRole('button', { name: g.lamps[1]! }).click();
      await expect(page.getByRole('dialog', { name: g.lamps[1]! })).toBeVisible();
    }
    await expect(page.locator('[data-iris-anchor]')).toHaveCount(1);
  });
});
