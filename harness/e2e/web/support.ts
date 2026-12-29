/**
 * Shared helpers for the G8 web E2E specs (WEB-006). The hub is the production build started by
 * src/e2e-setup.ts; specs read NEXUS_E2E_URL / _USER / _PASSWORD from the environment.
 *
 * Sign-in: the hub allows 10 logins per minute per IP, so the specs do NOT sign in through the
 * form each time. One API login per worker produces a storage state (the HttpOnly session
 * cookie) that every page starts with. auth.spec.ts tests the form itself, on its own session.
 *
 * Specs whose title contains @realtime need the WebSocket hub (BE-008).
 */
import { randomUUID } from 'node:crypto';
import {
  expect,
  test as base,
  type APIRequestContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';

export const HUB_URL = required('NEXUS_E2E_URL');
export const USER = required('NEXUS_E2E_USER');
export const PASSWORD = required('NEXUS_E2E_PASSWORD');

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: run the specs through harness/playwright.config.ts`);
  return v;
}

type StorageState = Exclude<BrowserContextOptions['storageState'], string | undefined>;

export const test = base.extend<object, { authState: StorageState }>({
  authState: [
    async ({ playwright }, use) => {
      const ctx = await playwright.request.newContext({ baseURL: HUB_URL });
      const res = await ctx.post('/api/v1/auth/login', {
        headers: { Origin: HUB_URL },
        data: { username: USER, password: PASSWORD, clientType: 'web' },
      });
      expect(res.status(), await res.text()).toBe(200);
      const state = await ctx.storageState();
      await ctx.dispose();
      await use(state);
    },
    { scope: 'worker' },
  ],
  storageState: async ({ authState }, use) => use(authState),
});
export { expect };

/** A name no other test uses (all specs share one hub). */
export function unique(prefix: string): string {
  return `${prefix} ${randomUUID().slice(0, 8)}`;
}

/** Adds a simulated device through the Add device page; resolves on its detail page. */
export async function addSimulatedDevice(
  page: Page,
  name: string,
  profile = 'light',
): Promise<string> {
  await page.goto('/devices/new');
  const panel = page.getByRole('region', { name: 'Simulated device' });
  await panel.getByRole('combobox', { name: 'Device type' }).click();
  await panel.locator(`[role="option"][data-value="${profile}"]`).click();
  await panel.getByLabel('Name').fill(name);
  await panel.getByRole('button', { name: 'Add device' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').pop();
  if (!id?.startsWith('dev_')) throw new Error(`unexpected device URL ${page.url()}`);
  return id;
}

/** The device's reported state, read from the hub with the page context's session cookie. */
export async function reported(
  request: APIRequestContext,
  id: string,
): Promise<Record<string, unknown>> {
  const res = await request.get(`/api/v1/devices/${id}/state`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { reported: Record<string, unknown> }).reported;
}

/** Waits until the hub reports the given status for the device (REST, no realtime). */
export async function waitForStatus(
  request: APIRequestContext,
  id: string,
  status: 'online' | 'offline',
): Promise<void> {
  await expect
    .poll(async () => {
      const res = await request.get(`/api/v1/devices/${id}`);
      return ((await res.json()) as { status: string }).status;
    })
    .toBe(status);
}

/** Confirms a SlideToConfirm by keyboard: Enter held past its 400 ms charge. */
export async function slideConfirm(slide: Locator): Promise<void> {
  await slide.press('Enter', { delay: 600 });
}
