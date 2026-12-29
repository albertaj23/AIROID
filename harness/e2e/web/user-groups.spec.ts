/**
 * WEB-009 (ADR-0015) on a hub this spec starts itself, so its accounts, grants and sign-ins don't
 * touch the shared hub: an admin grants one device group to a new member, who sees only that; the
 * admin takes the grant back and the member's open page follows. Passwords are generated per run.
 */
import { randomBytes } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';
import { addSimulatedDevice, slideConfirm } from './support.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
const ADMIN = { username: 'owner', password: pw() };
const MEMBER = { username: 'sam', password: pw() };

let hub: HubProcess;

test.use({ storageState: { cookies: [], origins: [] } });

test.beforeAll(async () => {
  hub = await startHub({ seed: 7, bootstrap: ADMIN });
});
test.afterAll(async () => {
  await hub?.dispose();
});

async function signedIn(browser: Browser, who: typeof ADMIN): Promise<Page> {
  const context = await browser.newContext({ baseURL: hub.url });
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: hub.url },
    data: { ...who, clientType: 'web' },
  });
  expect(res.status(), await res.text()).toBe(200);
  return context.newPage();
}

async function post(page: Page, path: string, data: object): Promise<string> {
  const res = await page.request.post(`/api/v1${path}`, { headers: { Origin: hub.url }, data });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

test.describe('User groups and access (WEB-009, ADR-0015) @realtime', () => {
  test('[UI-001][ADR-0015] many device groups and long names fit a phone', async ({ browser }) => {
    const admin = await signedIn(browser, ADMIN);
    const made: string[] = [];
    for (const name of ['Kitchen', 'Bedroom', 'Garage', 'Workshop', 'Devicegroup'.repeat(5)])
      made.push(await post(admin, '/groups', { name, deviceIds: [] }));
    const account = await post(admin, '/users', {
      username: 'longname'.repeat(8),
      password: MEMBER.password,
      role: 'member',
    });
    await admin.setViewportSize({ width: 375, height: 700 });
    await admin.goto('/admin/user-groups');
    // A new hub shares every device group with "Everyone" (D4), so all of them are listed.
    const row = admin.getByRole('listitem', { name: 'Everyone' });
    for (const name of ['Kitchen', 'Devicegroup'.repeat(5), 'longname'.repeat(8)])
      await expect(row.getByText(name)).toBeVisible();
    expect(
      await admin.evaluate<number>('document.documentElement.scrollWidth - window.innerWidth'),
    ).toBeLessThanOrEqual(0);
    for (const url of [...made.map((id) => `/groups/${id}`), `/users/${account}`])
      expect(
        (await admin.request.delete(`/api/v1${url}`, { headers: { Origin: hub.url } })).status(),
      ).toBe(204);
    await admin.context().close();
  });

  test('[FR-AUTH-01][NFR-SEC-01] a member sees only granted devices and no management; revoking and re-granting apply live', async ({
    browser,
  }) => {
    const admin = await signedIn(browser, ADMIN);
    // A new hub's "Everyone" shares every device group (D4); this hub's owner decides per person.
    const list = await admin.request.get('/api/v1/user-groups');
    for (const g of ((await list.json()) as { items: { id: string }[] }).items) {
      const gone = await admin.request.delete(`/api/v1/user-groups/${g.id}`, {
        headers: { Origin: hub.url },
      });
      expect(gone.status()).toBe(204);
    }
    const hall = await addSimulatedDevice(admin, 'Hall lamp');
    await addSimulatedDevice(admin, 'Office lamp');
    const hallway = await post(admin, '/groups', { name: 'Hallway', deviceIds: [hall] });
    const sam = await post(admin, '/users', { ...MEMBER, role: 'member' });

    // Create the user group, then its member and grant, on the admin page.
    await admin.goto('/admin/user-groups');
    const form = admin.getByRole('form', { name: 'New user group' });
    await form.getByLabel('Name').fill('Guests');
    await form.getByRole('button', { name: 'Create user group' }).click();
    const row = admin
      .getByRole('list', { name: 'User groups' })
      .getByRole('listitem', { name: 'Guests' });

    await row.getByRole('button', { name: 'Members' }).click();
    const members = admin.getByRole('dialog', { name: 'Members of Guests' });
    await members.getByRole('checkbox', { name: MEMBER.username }).check();
    await members.getByRole('button', { name: 'Save' }).click();
    await expect(row).toContainText(`1 member: ${MEMBER.username}`);

    await row.getByRole('button', { name: 'Device groups' }).click();
    const grants = admin.getByRole('dialog', { name: 'Device groups for Guests' });
    await grants.getByRole('checkbox', { name: /Hallway/ }).check();
    await grants.getByRole('button', { name: 'Save' }).click();
    await expect(row).toContainText('Hallway');

    // The member sees that group's device and nothing else, with controls but no management.
    const member = await signedIn(browser, MEMBER);
    const problems: string[] = [];
    member.on('pageerror', (e) => problems.push(e.message));
    await member.goto('/');
    await expect(member.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online');
    const card = member.getByRole('article', { name: 'Hall lamp' });
    await expect(card).toBeVisible();
    await expect(member.getByRole('article')).toHaveCount(1);
    await expect(card.getByRole('switch')).toBeVisible();
    await expect(member.getByRole('link', { name: 'Add device' })).toHaveCount(0);
    await expect(member.getByRole('button', { name: 'Arrange' })).toHaveCount(0);
    await expect(member.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);

    await member.goto('/groups');
    await expect(member.getByRole('group', { name: 'Hallway', exact: true })).toBeVisible();
    await expect(
      member.getByRole('button', { name: /^(Drag|Move|Add devices|Create)/ }),
    ).toHaveCount(0);
    await expect(member.getByRole('group', { name: 'Ungrouped' })).toHaveCount(0);

    await member.goto(`/devices/${hall}`);
    await expect(member.getByRole('heading', { name: 'Hall lamp', level: 1 })).toBeVisible();
    await expect(member.getByRole('link', { name: 'Edit' })).toHaveCount(0);
    await expect(member.getByRole('button', { name: 'Remove' })).toHaveCount(0);
    await expect(member.locator('.sync[data-status]')).toHaveAttribute('data-status', 'online');

    // Deleting the user group takes the grant back: the open page follows, without a reload.
    await row.getByRole('button', { name: 'Delete' }).click();
    await slideConfirm(admin.getByRole('button', { name: 'Slide to delete user group' }));
    await expect(row).toHaveCount(0);
    await expect(member.getByText('Hall lamp is no longer shared with you.')).toBeVisible();
    await expect(member).toHaveURL(`${hub.url}/`);
    await expect(member.getByRole('article')).toHaveCount(0);
    await expect(
      member.getByText('Ask an admin to give you access to a group').first(),
    ).toBeVisible();

    // Granted again, the same page gets the device back: dropping it was not a delete.
    await post(admin, '/user-groups', {
      name: 'Back again',
      userIds: [sam],
      deviceGroupIds: [hallway],
    });
    await expect(member.getByRole('article', { name: 'Hall lamp' })).toBeVisible();
    await expect(member.getByRole('article')).toHaveCount(1);
    expect(problems).toEqual([]);

    await admin.context().close();
    await member.context().close();
  });
});
