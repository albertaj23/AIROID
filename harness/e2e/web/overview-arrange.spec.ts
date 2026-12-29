import type { Locator, Page } from '@playwright/test';
import { expect, HUB_URL, test, unique } from './support.js';

// UI4-02: Overview Arrange mode (docs/design/AIROID_DESIGN.md 19.4, ADR-0012) on the production
// build against the real hub. The hub is shared by every spec, so the test first removes all
// groups: the Stage then holds the clusters it creates plus "Ungrouped".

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

async function createGroup(page: Page, name: string, deviceIds: string[]): Promise<string> {
  const res = await page.request.post('/api/v1/groups', { headers, data: { name, deviceIds } });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function groupsOf(page: Page, deviceId: string): Promise<string[]> {
  const res = await page.request.get(`/api/v1/devices/${deviceId}`);
  return ((await res.json()) as { groupIds: string[] }).groupIds;
}

const cluster = (page: Page, id: string) => page.locator(`.stage__row [data-cluster="${id}"]`);
const object = (page: Page, name: string) =>
  page.locator('.stage__row').getByRole('button', { name: new RegExp(`^${name},`) });

/** A real mouse drag from an Object to the header of a cluster. */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.hover();
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 6, { steps: 3 });
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 30, { steps: 12 });
  await expect(to).toHaveAttribute('data-over', 'true');
  await page.mouse.up();
}

test.describe('Overview Arrange mode (UI4-02)', () => {
  test('[FR-DEV-07] drag between clusters, Undo, a keyboard move, and Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1400 });
    await page.goto('/');
    await clearGroups(page);
    const one = unique('E2E Arr one');
    const two = unique('E2E Arr two');
    const three = unique('E2E Arr three');
    const oneId = await addLamp(page, one);
    const twoId = await addLamp(page, two);
    const threeId = await addLamp(page, three);
    const alpha = unique('E2E Aa');
    const beta = unique('E2E Bb');
    const alphaId = await createGroup(page, alpha, [oneId, twoId]);
    const betaId = await createGroup(page, beta, [threeId]);
    const problems: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(m.text());
    });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto('/');

    const toggle = page.getByRole('button', { name: 'Arrange', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/Arranging groups/)).toBeVisible();
    await expect(cluster(page, 'new-group')).toBeVisible();
    await expect(page.locator('[data-iris-anchor]')).toHaveCount(1);

    // Mid-drag over Alpha the landing slot opens at the device's place by name (20.1);
    // leaving closes it.
    const names = (id: string) =>
      cluster(page, id)
        .locator('.cluster__row > li')
        .locator('.stage__name, .stage__landing-name')
        .allTextContents();
    const others = () => cluster(page, betaId).boundingBox();
    // hover() waits for the Object to stand still after the switch to Arrange mode.
    await object(page, three).hover();
    const from = (await object(page, three).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 6, { steps: 3 });
    const slot = page.locator('[data-landing-slot]');
    await expect(slot).toHaveCount(0);
    const target = (await cluster(page, alphaId).boundingBox())!;
    const beta0 = (await others())!;
    await page.mouse.move(target.x + target.width / 2, target.y + 30, { steps: 12 });
    await expect(cluster(page, alphaId).locator('[data-landing-slot]')).toContainText(three);
    // "one", "three", "two": the slot is between them.
    expect(await names(alphaId)).toEqual([one, three, two]);
    // The other cluster keeps its place.
    const beta1 = (await others())!;
    expect(Math.abs(beta1.y - beta0.y)).toBeLessThan(2);
    expect(Math.abs(beta1.x - beta0.x)).toBeLessThan(2);
    expect(Math.abs(beta1.width - beta0.width)).toBeLessThan(2);
    await page.keyboard.press('Escape');
    await expect(slot).toHaveCount(0);
    await page.mouse.up();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // Mouse drag into Beta: the hub agrees, no dialog, a toast with Undo.
    await drag(page, object(page, one), cluster(page, betaId));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      cluster(page, betaId).getByRole('button', { name: new RegExp(one) }),
    ).toBeVisible();
    await expect.poll(() => groupsOf(page, oneId)).toEqual([betaId]);
    const toast = page.getByRole('status').filter({ hasText: `Moved ${one} to ${beta}` });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => groupsOf(page, oneId)).toEqual([alphaId]);
    await expect(
      cluster(page, alphaId).getByRole('button', { name: new RegExp(one) }),
    ).toBeVisible();

    // The keyboard: pick up, step to the previous cluster, drop.
    const live = page.locator('[data-dnd-live]');
    await object(page, three).focus();
    await page.keyboard.press('Space');
    await expect(live).toContainText(`Picked up ${three}. In ${beta}.`);
    await page.keyboard.press('ArrowLeft');
    await expect(live).toHaveText(`Over ${alpha}, 2 devices`);
    await page.keyboard.press('Space');
    await expect(live).toHaveText(`Moved ${three} to ${alpha}. Undo available.`);
    await expect.poll(() => groupsOf(page, threeId)).toEqual([alphaId]);
    await expect(object(page, three)).toBeFocused();
    // The emptied group stays on the Stage as a drop zone while arranging.
    await expect(cluster(page, betaId)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(cluster(page, betaId)).toHaveCount(0);
    await expect(cluster(page, 'new-group')).toHaveCount(0);
    expect(await groupsOf(page, twoId)).toEqual([alphaId]);
    expect(problems).toEqual([]);
  });

  test('[FR-DEV-07] a slot that wraps grows the Stage smoothly; neighbours do not bounce', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1400 });
    await page.goto('/');
    await clearGroups(page);
    // Three in a full row of a grid cluster (four clusters make a grid), and one to drag in.
    const names = ['Ga', 'Gc', 'Gd', 'Gb'].map((n) => unique(`E2E ${n}`));
    const ids: string[] = [];
    for (const n of names) ids.push(await addLamp(page, n));
    const full = await createGroup(page, unique('E2E G1'), ids.slice(0, 3));
    // It starts in a group of the same grid row, so leftover ungrouped devices do not matter.
    await createGroup(page, unique('E2E G2'), ids.slice(3));
    await createGroup(page, unique('E2E G3'), []);
    await page.goto('/');
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    await expect(page.locator('.stage__row')).toHaveAttribute('data-mode', 'grid');

    const from = object(page, names[3]!);
    await from.hover();
    const a = (await from.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 6, { steps: 3 });
    const to = (await cluster(page, full).boundingBox())!;
    // Recorded in the page, frame by frame, from before the pointer arrives: the Stage's height,
    // the y of an Object that stays and of the one that wraps. (A string: no DOM types here.)
    await page.evaluate(`(() => {
      const frames = (window.nexusFrames = []);
      const y = (name) =>
        [...document.querySelectorAll('.stage__row .stage__obj')]
          .find((el) => el.getAttribute('aria-label').startsWith(name + ','))
          .getBoundingClientRect().y;
      const tick = () => {
        frames.push([
          document.querySelector('.stage-wrap').getBoundingClientRect().height,
          y(${JSON.stringify(names[0])}),
          y(${JSON.stringify(names[2])}),
        ]);
        if (frames.length < 90) requestAnimationFrame(tick);
      };
      tick();
    })()`);
    await page.mouse.move(to.x + to.width / 2, to.y + 30);
    await expect(cluster(page, full).locator('[data-landing-slot]')).toContainText(names[3]!);
    await expect.poll(() => page.evaluate('window.nexusFrames.length')).toBeGreaterThanOrEqual(90);
    const frames = await page.evaluate<number[][]>('window.nexusFrames');
    const [start, end] = [frames[0]!, frames.at(-1)!];
    // The third Object wraps to a second row, and the Stage grows over several frames.
    expect(end[2]! - start[2]!).toBeGreaterThan(50);
    expect(end[0]! - start[0]!).toBeGreaterThan(50);
    expect(frames.some((f) => f[0]! > start[0]! + 1 && f[0]! < end[0]! - 1)).toBe(true);
    // An Object that keeps its place never moves; the wrapping one does not overshoot far.
    for (const f of frames) {
      expect(Math.abs(f[1]! - start[1]!)).toBeLessThan(3);
      expect(f[2]!).toBeGreaterThan(start[2]! - 8);
      expect(f[2]!).toBeLessThan(end[2]! + 8);
    }
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await clearGroups(page);
  });
});
