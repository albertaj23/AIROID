import { PASSWORD, USER, expect, test } from './support.js';

// This spec drives the sign-in form itself, so it starts without the shared session.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('Sign in and out (G8, FR-AUTH)', () => {
  test('[FR-AUTH-01][FR-AUTH-04] wrong password is refused; sign in, then sign out', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel('Username').fill(USER);
    await page.getByLabel('Password').fill(`${PASSWORD}-wrong`);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
    await expect(page.getByText(USER, { exact: true })).toBeVisible();

    // Sign out revokes the session: back to the login page, and a reload stays there.
    await page.getByRole('button', { name: USER }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByText('You have been signed out.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
  });
});
