/**
 * G8 networks (WEB-010, ADR-0016) on a FRESH production hub this spec starts itself: open sign-up,
 * the two doors, codes, approval, the switcher and removal, with three people in three browser
 * contexts. Passwords are generated per run; codes are only ever typed or pasted into a field.
 *
 * Order matters (serial): hub code → create a network → join with approval → a device appears →
 * removed while watching → the old code is dead → two networks and the switcher.
 */
import { randomBytes } from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';
import { slideConfirm } from './support.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
const OWNER = { username: 'owner', password: pw() };
const PRIYA = { username: 'priya', password: pw() };
const SAM = { username: 'sam', password: pw() };
const CODE = /^[0-9A-Z]{5}-[0-9A-Z]{5}$/;

let hub: HubProcess;
const contexts: BrowserContext[] = [];
let owner: Page;
let priya: Page;
let sam: Page;
let hubCode = '';
let firstJoinCode = '';

test.describe.configure({ mode: 'serial' });
test.use({ storageState: { cookies: [], origins: [] } });

async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: hub.url });
  contexts.push(ctx);
  return ctx.newPage();
}

test.beforeAll(async ({ browser }) => {
  hub = await startHub({ bootstrap: OWNER });
  owner = await newPage(browser);
  priya = await newPage(browser);
  sam = await newPage(browser);
});

test.afterAll(async () => {
  for (const c of contexts) await c.close();
  await hub?.dispose();
});

/** Nothing that was typed or shown as a code may be left in the browser. */
async function expectNoTrace(page: Page, code: string) {
  const bare = code.replace('-', '');
  // A string: this package's TypeScript has no DOM types.
  const held = await page.evaluate<string>(
    'JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }])',
  );
  expect(held).not.toContain(code);
  expect(held).not.toContain(bare);
}

async function signUp(page: Page, who: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Username').fill(who.username);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByLabel('Confirm password').fill(who.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: `Welcome, ${who.username}` })).toBeFocused();
}

test('[FR-AUTH-01] the owner makes a hub code, shown once', async () => {
  await owner.goto('/login');
  await owner.getByLabel('Username').fill(OWNER.username);
  await owner.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await owner.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(owner.locator('.sync[data-status]')).toBeVisible();
  await owner.goto('/admin/users');
  await owner.getByRole('button', { name: 'Make a hub code' }).click();
  const dialog = owner.getByRole('dialog', { name: 'New hub code' });
  hubCode = (await dialog.getByRole('status', { name: 'The hub code' }).textContent())!;
  expect(hubCode).toMatch(CODE);
  await owner.keyboard.press('Escape');
  await expect(owner.getByText(hubCode)).toHaveCount(0);
  await expectNoTrace(owner, hubCode);
});

test('[FR-AUTH-01][NFR-ACC] a stranger signs up and creates a network by keyboard', async () => {
  await signUp(priya, PRIYA);
  await priya.keyboard.press('Tab');
  await expect(priya.getByRole('button', { name: /Join a network/ })).toBeFocused();
  await priya.keyboard.press('Tab');
  await priya.keyboard.press('Enter');
  await expect(priya.getByLabel('Network name')).toBeFocused();
  await priya.keyboard.type('Lake house');
  await priya.keyboard.press('Tab');
  // Typed the way people type it: lower case, with the dash.
  await priya.keyboard.type(hubCode.toLowerCase());
  await expect(priya.getByLabel('Hub code')).toHaveValue(hubCode.replace('-', ''));
  await priya.keyboard.press('Enter');
  await expect(priya.getByRole('heading', { name: 'Lake house is ready' })).toBeFocused();
  firstJoinCode = (await priya.getByRole('status', { name: 'The join code' }).textContent())!;
  expect(firstJoinCode).toMatch(CODE);
  await expectNoTrace(priya, firstJoinCode);
  await expectNoTrace(priya, hubCode);
  await priya.getByRole('button', { name: 'Done, go to your home' }).click();
  await expect(priya.getByRole('link', { name: 'User groups' }).first()).toBeVisible();
  // A network admin is not the hub's owner.
  await expect(priya.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0);

  await priya.getByRole('link', { name: 'Networks', exact: true }).first().click();
  // The rail opens under the pointer and lies over the page until the pointer leaves it.
  await priya.mouse.move(700, 500);
  await priya.getByRole('link', { name: 'Lake house' }).click();
  await priya.getByRole('checkbox', { name: /Approve new people/ }).click();
  await expect(priya.getByText('New people now wait for approval.')).toBeVisible();
});

test('[FR-AUTH-01] a second stranger asks to join, waits, and enters when approved', async () => {
  await signUp(sam, SAM);
  await sam.getByRole('button', { name: /Join a network/ }).click();
  await sam.getByLabel('Join code').fill(` ${firstJoinCode} `);
  await sam.getByRole('button', { name: 'Check code' }).click();
  await expect(sam.getByRole('heading', { name: 'Lake house' })).toBeFocused();
  await expect(sam.getByText('Run by priya.')).toBeVisible();
  await sam.getByRole('button', { name: 'Ask to join' }).click();
  await expect(sam.getByText(/Waiting for priya to approve you/)).toBeVisible();
  // [NFR-ACC] The waiting dot stands still under reduced motion.
  await sam.emulateMedia({ reducedMotion: 'reduce' });
  await expect(sam.locator('.waiting__pulse')).toHaveCSS('animation-name', 'none');
  await sam.emulateMedia({ reducedMotion: null });
  await expectNoTrace(sam, firstJoinCode);

  // The admin's open page finds the request by itself.
  await priya.getByRole('button', { name: 'Approve sam' }).click({ timeout: 15_000 });
  // And the waiting person enters without touching anything.
  await expect(sam.getByText('You are in Lake house now.')).toBeVisible({ timeout: 10_000 });
  await expect(sam.getByRole('link', { name: 'Groups', exact: true }).first()).toBeVisible();
});

test('[FR-DEV-01] a device the admin adds appears for the member, without controls', async () => {
  await priya.goto('/devices/new');
  const panel = priya.getByRole('region', { name: 'Simulated device' });
  await panel.getByLabel('Name').fill('Porch lamp');
  await panel.getByRole('button', { name: 'Add device' }).click();
  await expect(priya.getByRole('heading', { name: 'Porch lamp', level: 1 })).toBeVisible();

  // A member sees what a user group gives them; this network's "Everyone" holds its groups.
  await priya.goto('/groups');
  const form = priya.getByRole('form', { name: 'New group' });
  await form.getByLabel('Name').fill('Outside');
  await form.getByRole('button', { name: 'Create group' }).click();
  await priya.getByRole('button', { name: /move porch lamp/i }).click();
  await priya.getByRole('menuitem', { name: /Outside/ }).click();

  await expect(sam.getByText('Porch lamp').first()).toBeVisible({ timeout: 10_000 });
  await expect(sam.getByRole('link', { name: /add device/i })).toHaveCount(0);
  // The hub's owner is in no part of this network and never sees it.
  await owner.goto('/');
  await expect(owner.locator('.sync[data-status]')).toBeVisible();
  await expect(owner.getByText('Porch lamp')).toHaveCount(0);
});

test('[FR-AUTH-01][SEC-R05] removed while watching; the old code no longer works', async () => {
  await priya.goto('/networks');
  await priya.getByRole('link', { name: 'Lake house' }).click();
  await priya.getByRole('button', { name: 'Remove sam' }).click();
  const dialog = priya.getByRole('alertdialog');
  await expect(dialog).toContainText('cancels the current join code');
  await slideConfirm(dialog.getByRole('button', { name: 'Slide to remove' }));

  await expect(sam.getByRole('heading', { name: 'Welcome, sam' })).toBeVisible({ timeout: 10_000 });
  await expect(sam.getByText('Porch lamp')).toHaveCount(0);
  await expect(sam.getByText('You are no longer in Lake house.').first()).toBeVisible();

  await sam.getByRole('button', { name: /Join a network/ }).click();
  await sam.getByLabel('Join code').fill(firstJoinCode);
  await sam.getByLabel('Join code').press('Enter');
  await expect(sam.getByRole('alert')).toHaveText('This code is not valid or has expired');
});

test('[FR-UI-01] in two networks, the switcher keeps them apart', async () => {
  // The owner needs no code for a network of their own.
  await owner.goto('/welcome?add');
  await owner.getByRole('button', { name: /Create a network/ }).click();
  await expect(owner.getByLabel('Hub code')).toHaveCount(0);
  await owner.getByLabel('Network name').fill('Workshop');
  await owner.getByRole('button', { name: 'Create network' }).click();
  const code = (await owner.getByRole('status', { name: 'The join code' }).textContent())!;
  await owner.getByRole('button', { name: 'Done, go to your home' }).click();

  await priya.goto('/welcome?add');
  await priya.getByRole('button', { name: /Join a network/ }).click();
  await priya.getByLabel('Join code').fill(code);
  await priya.getByRole('button', { name: 'Check code' }).click();
  await priya.getByRole('button', { name: /^(Join this network|Ask to join)$/ }).click();

  await priya.goto('/');
  const switcher = priya.getByRole('combobox', { name: 'Network shown' });
  await expect(switcher).toBeVisible();
  await expect(priya.getByText('Porch lamp').first()).toBeVisible();
  await switcher.selectOption({ label: 'Workshop' });
  await expect(priya.getByText('Porch lamp')).toHaveCount(0);
  await priya.goto('/groups');
  await expect(priya.getByRole('heading', { name: 'Outside' })).toHaveCount(0);
  await switcher.selectOption({ label: 'Lake house' });
  await expect(priya.getByRole('heading', { name: 'Outside' })).toBeVisible();

  // 375 px: the switcher stays in the bar and nothing scrolls sideways.
  await priya.setViewportSize({ width: 375, height: 800 });
  await priya.goto('/');
  await expect(switcher).toBeVisible();
  const wide = () =>
    priya.evaluate<number>(
      'document.documentElement.scrollWidth - document.documentElement.clientWidth',
    );
  expect(await wide()).toBeLessThanOrEqual(0);
  await priya.goto('/networks');
  await priya.getByRole('link', { name: 'Lake house' }).click();
  await expect(priya.getByRole('heading', { name: 'People' })).toBeVisible();
  expect(await wide()).toBeLessThanOrEqual(0);
});
