/**
 * WEB-011 account pages against a real hub. The first block runs on the shared hub, which sends no
 * mail and has no Google. The other two start their own hubs: one writes mail to files, one uses a
 * local OpenID issuer in place of Google (sign-up with Google, BE-018).
 * Passwords are generated per run.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { CLIENT_ID, CLIENT_SECRET } from '../../../backend/tests/helpers/oidc-issuer.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { startGoogle } from './google-issuer.js';
import { expect, slideConfirm, test } from './support.js';

const pw = () => `pw-${randomBytes(9).toString('base64url')}`;
const signedOut = { storageState: { cookies: [], origins: [] } };

async function createAccount(page: Page, username: string, password: string, email?: string) {
  await page.goto('/signup');
  await page.getByLabel('Username', { exact: true }).fill(username);
  if (email) await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: `Welcome, ${username}` })).toBeVisible();
}

test.describe('Account pages on a hub without mail', () => {
  test.use(signedOut);

  test('[FR-AUTH-01] sign-in links to recovery, which says who can help', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
    await expect(page.getByText(/Ask the hub’s owner/)).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
  });

  test('[NFR-SEC-01] the privacy page is public and opens in its own tab', async ({ page }) => {
    await page.goto('/login');
    const tab = page.waitForEvent('popup');
    await page.getByRole('link', { name: /Privacy/ }).click();
    await expect((await tab).getByRole('heading', { name: 'Privacy' })).toBeVisible();
  });

  test('[FR-AUTH-01] a confirmation link does nothing until the button is pressed', async ({
    page,
  }) => {
    const posts: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/auth/email/verify')) posts.push(r.url());
    });
    await page.goto(`/verify/${randomBytes(32).toString('base64url')}`);
    await expect(page.getByRole('button', { name: 'Confirm my email' })).toBeVisible();
    expect(posts).toHaveLength(0);
  });
});

test.describe('Email, recovery and deleting the account', () => {
  test.describe.configure({ mode: 'serial' });
  test.use(signedOut);

  let hub: HubProcess;
  const person = { username: 'priya', password: pw(), next: pw(), email: 'priya@example.com' };
  const used = new Set<string>();

  /** The token of the newest mail of this kind that has not been returned before. */
  async function mailed(kind: 'verify' | 'reset'): Promise<string> {
    const dir = path.join(hub.dataDir, 'outbox');
    let found: string | undefined;
    await expect
      .poll(() => {
        found = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
          .map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/=\r?\n/g, ''))
          .map((m) => new RegExp(`/${kind}/([A-Za-z0-9_-]{43})`).exec(m)?.[1])
          .find((t) => t !== undefined && !used.has(t));
        return !!found;
      })
      .toBe(true);
    used.add(found!);
    return found!;
  }

  test.beforeAll(async () => {
    hub = await startHub({
      bootstrap: { username: 'owner', password: pw() },
      env: { NEXUS_MAIL_TRANSPORT: 'file', NEXUS_ENV: 'test' },
    });
  });
  test.afterAll(async () => hub?.dispose());

  test('[FR-AUTH-01] sign up with an email, confirm it from the link', async ({ page }) => {
    await page.goto(`${hub.url}/signup`);
    await page.getByLabel('Username', { exact: true }).fill(person.username);
    await page.getByLabel(/^Email/).fill(person.email);
    await page.getByLabel('Password', { exact: true }).fill(person.password);
    await page.getByLabel('Confirm password').fill(person.password);
    await page.getByRole('button', { name: 'Create account' }).click();
    const note = page.getByRole('region', { name: 'Check your email' });
    await expect(note).toContainText(person.email);

    await page.goto(`${hub.url}/verify/${await mailed('verify')}`);
    await page.getByRole('button', { name: 'Confirm my email' }).click();
    await expect(page.getByText('Your email is confirmed.')).toBeVisible();
  });

  test('[FR-AUTH-01] forgot the password: the same answer for any name, then a new one', async ({
    page,
  }) => {
    for (const name of ['nobody-here', person.username]) {
      await page.goto(`${hub.url}/forgot`);
      await page.getByLabel('Username or email').fill(name);
      await page.getByRole('button', { name: 'Send link' }).click();
      await expect(page.getByText('If an account matches, we’ve sent a link.')).toBeVisible();
    }
    await page.goto(`${hub.url}/reset/${await mailed('reset')}`);
    await page.getByLabel('New password', { exact: true }).fill(person.next);
    await page.getByLabel('Confirm new password').fill(person.next);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByText(/every session was signed out/)).toBeVisible();
  });

  test('[FR-AUTH-01] delete my account', async ({ page }) => {
    await page.goto(`${hub.url}/login`);
    await page.getByLabel('Username', { exact: true }).fill(person.username);
    await page.getByLabel('Password', { exact: true }).fill(person.next);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Welcome, ${person.username}` })).toBeVisible();
    await page.getByRole('link', { name: 'Your account' }).click();
    await page.getByRole('button', { name: 'Delete my account…' }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByLabel('Password').fill(person.next);
    await slideConfirm(dialog.getByRole('button', { name: 'Slide to delete my account' }));
    await expect(page.getByText('Your account was deleted.')).toBeVisible();
  });
});

test.describe('Sign up with Google', () => {
  test.describe.configure({ mode: 'serial' });
  test.use(signedOut);

  let hub: HubProcess;
  let base: string;
  let google: Awaited<ReturnType<typeof startGoogle>>;

  test.beforeAll(async () => {
    google = await startGoogle();
    google.who.sub = 'google-sub-meera';
    google.who.email = 'meera@example.com';
    hub = await startHub({
      bootstrap: { username: 'owner', password: pw() },
      env: {
        NEXUS_ENV: 'test',
        NEXUS_OIDC_TEST_ISSUER: google.url,
        NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
        NEXUS_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      },
    });
    base = `http://localhost:${hub.port}`; // the only origin Google redirects to
  });
  test.afterAll(async () => {
    await hub?.dispose();
    await google?.close();
  });

  test('[FR-AUTH-01] a taken name keeps the form; another one creates the account', async ({
    page,
    browser,
  }) => {
    const other = await browser.newContext({ baseURL: base });
    await createAccount(await other.newPage(), 'taken-name', pw());
    await other.close();

    await page.goto(`${base}/login`);
    await page.getByRole('link', { name: 'Continue with Google' }).click();
    await expect(page).toHaveURL(`${base}/signup/google`);
    await expect(page.getByText(google.who.email)).toBeVisible();
    await page.getByLabel('Username', { exact: true }).fill('taken-name');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByLabel('Username', { exact: true })).toHaveValue('taken-name');
    await page.getByLabel('Username', { exact: true }).fill('meera');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, meera' })).toBeVisible();
  });

  test('[FR-AUTH-01] without a ticket the page offers to start again', async ({ page }) => {
    await page.goto(`${base}/signup/google`);
    await expect(page.getByRole('link', { name: 'Start again' })).toBeVisible();
  });
});
