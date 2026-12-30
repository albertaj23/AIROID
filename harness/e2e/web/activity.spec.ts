/**
 * The Activity page and "Who can see activity" (WEB-012, ADR-0020) against a real hub: an admin
 * and a member in two browser contexts, the three choices and the per-member switch while the
 * member's page is open, then the page itself in both themes on a phone and a desktop.
 * Own hub, so its accounts don't touch the shared one. ACTIVITY_SHOTS=<dir> saves screenshots.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  CommandRecord,
  CreateDeviceRequest,
  Device,
  Group,
  NetworkList,
  SimulatorProfileList,
  User,
} from '@nexus/contracts';
import { HubClient, type Credentials } from '../../src/client.js';
import { startHub, type HubProcess } from '../../src/server.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
const OWNER: Credentials = { username: 'Priya', password: pw() };
const MEMBER: Credentials = { username: 'Sam', password: pw() };
const SHOTS = process.env.ACTIVITY_SHOTS;

let hub: HubProcess;
const contexts: BrowserContext[] = [];
let admin: HubClient;
let owner: Page;
let member: Page;
let networkId = '';
let lamp: Device;
let door: Device;

test.describe.configure({ mode: 'serial' });
test.use({ storageState: { cookies: [], origins: [] } });

async function signedIn(browser: Browser, who: Credentials): Promise<Page> {
  const context = await browser.newContext({ baseURL: hub.url });
  contexts.push(context);
  const res = await context.request.post('/api/v1/auth/login', {
    headers: { Origin: hub.url },
    data: { ...who, clientType: 'web' },
  });
  expect(res.status(), await res.text()).toBe(200);
  return context.newPage();
}

const command = (deviceId: string, capability: string, value: unknown) =>
  admin.post(
    `/devices/${deviceId}/commands`,
    { type: 'set', capability, value, idempotencyKey: randomUUID() },
    CommandRecord,
  );

const connect = (deviceId: string, online: boolean) =>
  admin.post(`/simulator/devices/${deviceId}/connectivity`, { online }, Device);

test.beforeAll(async ({ browser }) => {
  hub = await startHub({ seed: 7, bootstrap: OWNER });
  admin = new HubClient(hub.url);
  await admin.login(OWNER, 'android');
  await admin.post('/users', { ...MEMBER, role: 'member' }, User);
  networkId = (await admin.get('/networks', NetworkList)).items[0]!.id;
  const light = (await admin.get('/simulator/profiles', SimulatorProfileList)).items.find(
    (p) => p.profile === 'light',
  )!;
  const add = (name: string, capabilities: unknown, initialState: unknown) =>
    admin.post(
      '/devices',
      CreateDeviceRequest.parse({
        name,
        type: light.type,
        connection: 'simulator',
        capabilities,
        adapterConfig: { ...light.defaultConfig, latencyMs: 20 },
        initialState,
      }),
      Device,
    );
  lamp = await add('Desk lamp', light.capabilities, { ...light.defaultState, power: false });
  door = await add(
    'Front door',
    [{ name: 'locked', label: 'Lock', type: 'boolean', writable: true }],
    { locked: true },
  );
  await admin.post('/groups', { name: 'Office', deviceIds: [lamp.id] }, Group);
  await admin.post('/groups', { name: 'Hallway', deviceIds: [door.id] }, Group);
  await command(lamp.id, 'power', true);
  for (const value of [30, 52, 64, 70]) await command(lamp.id, 'brightness', value);
  owner = await signedIn(browser, OWNER);
  member = await signedIn(browser, MEMBER);
});

test.afterAll(async () => {
  for (const c of contexts) await c.close();
  await hub?.dispose();
});

const setting = () => owner.getByRole('region', { name: 'Who can see activity' });
const lines = (page: Page) => page.locator('.activity-line');
const activityLink = (page: Page) => page.getByRole('link', { name: 'Activity', exact: true });
const refused = (page: Page) => page.getByText('Only some people can see activity here.');

/** The member's page follows the hub: everything about activity is there, or none of it. */
async function memberSees(can: boolean) {
  if (can) {
    await expect(lines(member).first()).toBeVisible();
    await expect(activityLink(member).first()).toBeVisible();
    await expect(refused(member)).toHaveCount(0);
  } else {
    await expect(refused(member)).toBeVisible();
    await expect(activityLink(member)).toHaveCount(0);
    await expect(lines(member)).toHaveCount(0);
    await expect(member.getByRole('region', { name: 'The last hour' })).toHaveCount(0);
  }
}

test('[FR-LOG-04] a member sees plain sentences, with the slider folded into one line', async () => {
  await member.goto('/events');
  await expect(member.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  const folded = lines(member).filter({ hasText: 'Priya changed Desk lamp brightness to 70 %' });
  await expect(folded).toContainText('4 changes in');
  await folded.getByRole('button', { name: 'Show each change' }).click();
  await expect(folded.getByRole('listitem')).toHaveCount(4);
  await expect(lines(member).filter({ hasText: 'Priya turned on Desk lamp' })).toHaveCount(1);
  await expect(member.getByText('Everyone in ')).toBeVisible();
  // A member may read who can see it, not change it.
  await expect(member.getByRole('link', { name: /can see this/ })).toHaveCount(0);
});

test('[FR-AUTH-01] "Only admins" takes it away from an open page at once', async () => {
  await owner.goto('/events');
  await owner.getByRole('link', { name: /Everyone in .* can see this/ }).click();
  await expect(setting().getByRole('radio', { name: /^Everyone in/ })).toBeChecked();
  await setting().getByRole('radio', { name: 'Only admins' }).check();
  await expect(setting().getByText('Only admins can see activity.')).toBeVisible();
  await memberSees(false);

  await member.goto('/');
  await expect(member.getByRole('article', { name: 'Desk lamp' })).toBeVisible();
  await expect(member.getByRole('region', { name: 'Recent activity' })).toHaveCount(0);
  await member.goto(`/devices/${lamp.id}`);
  await expect(member.getByRole('heading', { name: 'Controls' })).toBeVisible();
  await expect(member.getByRole('region', { name: 'Command history' })).toHaveCount(0);
  await member.goto('/events');
  await memberSees(false);
  // The admin still has it.
  await owner.goto('/events');
  await expect(lines(owner).first()).toBeVisible();
});

test('[FR-AUTH-01] "People I choose": the switch gives and takes it while their page is open', async () => {
  await owner.goto(`/networks/${networkId}`);
  await setting().getByRole('radio', { name: 'People I choose' }).check();
  const sam = setting().getByRole('switch', { name: 'Sam' });
  await expect(sam).not.toBeChecked();
  await memberSees(false);
  await sam.check();
  await expect(sam).toBeEnabled();
  await memberSees(true);
  await sam.uncheck();
  await memberSees(false);
  await sam.check();
  await memberSees(true);
});

test('[FR-AUTH-01] "Everyone" gives it back', async () => {
  await setting().getByRole('radio', { name: 'Only admins' }).check();
  await memberSees(false);
  await setting()
    .getByRole('radio', { name: /^Everyone in/ })
    .check();
  await memberSees(true);
});

test('[FR-CMD-05] "Try again" repeats a failed command, and an unlock asks first', async () => {
  await connect(door.id, false);
  await command(door.id, 'locked', false);
  await connect(door.id, true);
  await member.goto('/events?show=problem');
  const failed = lines(member).filter({ hasText: 'Front door was offline' });
  await expect(failed).toContainText('Priya tried to unlock it');
  await failed.getByRole('button', { name: 'Try again: Front door' }).click();
  await member.getByRole('button', { name: 'Slide to unlock' }).press('Enter', { delay: 600 });
  await expect(failed.getByText('Done')).toBeVisible();
  await member.goto('/events');
  await expect(lines(member).filter({ hasText: 'Sam unlocked Front door' })).toHaveCount(1);
});

for (const [size, viewport] of [
  ['phone', { width: 375, height: 812 }],
  ['desktop', { width: 1440, height: 900 }],
] as const) {
  for (const scheme of ['dark', 'light'] as const) {
    test(`[NFR-ACC] ${size}, ${scheme}: fits, large enough to touch, nothing moving`, async () => {
      await member.setViewportSize(viewport);
      await member.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await member.goto('/events');
      await expect(lines(member).first()).toBeVisible();
      await expect(member.getByRole('region', { name: 'The last hour' })).toContainText(
        'Desk lamp',
      );
      // A string: this package's TypeScript has no DOM types.
      expect(
        await member.evaluate<number>(
          'document.documentElement.scrollWidth - document.documentElement.clientWidth',
        ),
      ).toBeLessThanOrEqual(0);
      const targets = member.locator(
        '.page-events button:visible, .page-events summary, .page-events .who',
      );
      for (const box of await Promise.all((await targets.all()).map((t) => t.boundingBox())))
        expect(box!.height).toBeGreaterThanOrEqual(44);
      // Trends starts closed and draws nothing until opened.
      await expect(member.locator('.trends canvas')).toHaveCount(0);
      if (SHOTS) {
        await member.screenshot({
          path: `${SHOTS}/activity-${size}-${scheme}.png`,
          fullPage: true,
        });
        await owner.setViewportSize(viewport);
        await owner.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        await owner.goto(`/networks/${networkId}`);
        await setting().getByRole('radio', { name: 'People I choose' }).check();
        await expect(setting().getByRole('switch', { name: 'Sam' })).toBeVisible();
        await setting().screenshot({ path: `${SHOTS}/setting-${size}-${scheme}.png` });
        await setting()
          .getByRole('radio', { name: /^Everyone in/ })
          .check();
      }
      await member.getByText('Trends').click();
      await expect(member.locator('.trends canvas').first()).toBeVisible();
    });
  }
}
