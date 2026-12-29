/**
 * QA-003 (N11): the Wave 7 pages (sign-in, sign-up, welcome, networks) also load everything from
 * the hub. offline.spec.ts covers only the pages an existing admin opens.
 */
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { startHub, type HubProcess } from '../../src/server.js';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'no-preference' });

let hub: HubProcess;
test.beforeAll(async () => {
  const admin = { username: 'owner', password: randomBytes(12).toString('base64url') };
  hub = await startHub({ bootstrap: admin });
});
test.afterAll(async () => {
  await hub?.dispose();
});

test('[AC10][NFR-SEC-06] sign-in, sign-up, welcome and networks ask no host but the hub', async ({
  page,
}) => {
  const host = new URL(hub.url).host;
  const external: string[] = [];
  const note = (url: string) => {
    const u = new URL(url);
    if (!['data:', 'blob:'].includes(u.protocol) && u.host !== host) external.push(url);
  };
  await page.context().route('**/*', (route) => {
    const u = new URL(route.request().url());
    note(u.href);
    return u.host === host || u.protocol === 'data:' || u.protocol === 'blob:'
      ? route.continue()
      : route.abort('blockedbyclient');
  });
  page.on('websocket', (ws) => note(ws.url()));

  await page.goto(`${hub.url}/login`);
  await page.getByRole('link', { name: 'Create an account' }).click();
  const secret = randomBytes(12).toString('base64url');
  await page.getByLabel('Username').fill('visitor');
  await page.getByLabel('Password', { exact: true }).fill(secret);
  await page.getByLabel('Confirm password').fill(secret);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, visitor' })).toBeVisible();
  await page.getByRole('button', { name: /Join a network/ }).click();
  await expect(page.getByLabel('Join code')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome, visitor' })).toBeVisible();
  await page.goto(`${hub.url}/networks`);
  await page.waitForLoadState('networkidle');

  expect(external).toEqual([]);
});
