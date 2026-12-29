/**
 * G8 web accounts (WEB-007/008, ADR-0014) on a FRESH production hub that this spec starts itself:
 * empty temp data dir, no NEXUS_BOOTSTRAP_* user (harness/src/server.ts). The shared hub from
 * src/e2e-setup.ts is not used, so first-run setup is really the first account, and this spec's
 * sign-ins don't count against the shared hub's rate limits.
 *
 * Mail uses the `file` transport: the join and reset tokens are read from the .eml files in the
 * hub's temp data dir (outbox/). Google is a local OpenID issuer (the backend tests' one, behind
 * a consent page of our own), honoured only because NEXUS_ENV=test. No Google, no SMTP.
 *
 * The browser uses http://localhost (the only origin Google redirects to). Passwords are
 * generated per run.
 *
 * Order matters (serial): setup → invite + join → reset → disable → Google → sessions → restart.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  startIssuer,
  type Issuer,
} from '../../../backend/tests/helpers/oidc-issuer.js';
import { startHub, type HubProcess } from '../../src/server.js';
import { slideConfirm } from './support.js';

const SIGNED_OUT = 'You were signed out (password changed or session ended).';
const pw = () => `pw-${randomBytes(9).toString('base64url')}`;

const ADMIN = { username: 'owner', password: pw() };
const MEMBER = { username: 'sam', password: pw(), email: 'sam@example.com' };

let hub: HubProcess;
let base: string;
let adminCtx: BrowserContext;
let admin: Page;
let google: Awaited<ReturnType<typeof startGoogle>>;

/**
 * The hub redirects the browser to `<issuer>/authorize`, which the backend's issuer does not
 * serve: this front adds that page (instant consent as `who`) and passes /jwks and /token through.
 */
async function startGoogle() {
  const issuer: Issuer = await startIssuer();
  const who = { sub: 'google-sub-kim', email: 'kim@example.com' };
  let url = '';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      void (async () => {
        const at = new URL(req.url!, url);
        if (at.pathname === '/authorize') {
          const { code, state } = await issuer.authorize(at.href, { ...who, iss: url });
          const back = new URL(at.searchParams.get('redirect_uri')!);
          back.search = new URLSearchParams({ code, state }).toString();
          res.writeHead(302, { location: back.href }).end();
          return;
        }
        const through = await fetch(`${issuer.url}${at.pathname}`, {
          method: req.method!,
          ...(body ? { body, headers: { 'content-type': req.headers['content-type']! } } : {}),
        });
        res
          .writeHead(through.status, { 'content-type': 'application/json' })
          .end(await through.text());
      })();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    url,
    who,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await issuer.close();
    },
  };
}

const seenTokens = new Set<string>();
/** The token of the newest not-yet-returned join or reset mail in the hub's outbox. */
async function mailedToken(kind: 'join' | 'reset'): Promise<string> {
  const dir = path.join(hub.dataDir, 'outbox');
  let found: string | undefined;
  await expect
    .poll(() => {
      found = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
        .map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/=\r?\n/g, ''))
        .map((m) => new RegExp(`/${kind}/([A-Za-z0-9_-]{43})`).exec(m)?.[1])
        .find((t) => t !== undefined && !seenTokens.has(t));
      return !!found;
    })
    .toBe(true);
  seenTokens.add(found!);
  return found!;
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: { cookies: [], origins: [] } });

const indicator = (page: Page) => page.locator('.sync[data-status]');

/** Screenshots for the card report (reports/ is not committed). */
const SHOTS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../reports/web-008',
);
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

async function newPage(
  browser: Browser,
  baseURL = base,
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL });
  return { ctx, page: await ctx.newPage() };
}

async function fillSignIn(page: Page, who: { username: string; password: string }) {
  await page.getByLabel('Username').fill(who.username);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

const overview = (page: Page) => page.getByRole('heading', { name: 'Devices', level: 1 });

async function signIn(page: Page, who: { username: string; password: string }) {
  await page.goto('/login');
  await fillSignIn(page, who);
  await expect(overview(page)).toBeVisible();
}

async function invite(page: Page, username: string, email: string) {
  const form = page.getByRole('form', { name: 'Invite someone' });
  await form.getByLabel('Username').fill(username);
  await form.getByLabel('Email').fill(email);
  await form.getByRole('button', { name: 'Send invitation' }).click();
}

async function choosePassword(page: Page, label: string, password: string, button: string) {
  await page.getByLabel(label, { exact: true }).fill(password);
  await page.getByLabel(`Confirm ${label.toLowerCase()}`).fill(password);
  await page.getByRole('button', { name: button, exact: true }).click();
}

const row = (name: string) => admin.getByRole('listitem', { name, exact: true });

test.beforeAll(async ({ browser }) => {
  google = await startGoogle();
  hub = await startHub({
    seed: 7, // no bootstrap: the hub starts with no account
    env: {
      NEXUS_MAIL_TRANSPORT: 'file',
      NEXUS_ENV: 'test',
      NEXUS_OIDC_TEST_ISSUER: google.url,
      NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
      NEXUS_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    },
  });
  base = `http://localhost:${hub.port}`;
  ({ ctx: adminCtx, page: admin } = await newPage(browser));
});

test.afterAll(async () => {
  await adminCtx?.close();
  if (process.env.NEXUS_E2E_KEEP_LOGS === '1') console.log(hub?.logTail(120));
  await hub?.dispose();
  await google?.close();
});

test.describe('Accounts (G8, WEB-007/008) @realtime', () => {
  test('[FR-AUTH-01] first-run setup on a fresh hub creates the admin and signs in', async ({
    request,
  }) => {
    const before = await request.get(`${hub.url}/api/v1/auth/setup`);
    expect(await before.json()).toMatchObject({ needsSetup: true, codeRequired: false });

    await admin.goto('/');
    await expect(admin).toHaveURL(/\/login$/);
    await expect(admin.getByRole('heading', { name: 'Create your admin account' })).toBeVisible();
    await expect(admin.getByRole('heading', { name: 'Sign in to AIROID' })).toHaveCount(0);
    await expect(admin.getByLabel('Setup code'), 'no code from the hub’s own Mac').toHaveCount(0);
    await shot(admin, '1-first-run-setup');
    await admin.getByLabel('Username').fill(ADMIN.username);
    await admin.getByLabel('Password', { exact: true }).fill(ADMIN.password);
    await admin.getByLabel('Confirm password').fill(ADMIN.password);
    await admin.getByRole('button', { name: 'Create admin account' }).click();

    await expect(admin.getByRole('heading', { name: 'Devices', level: 1 })).toBeVisible();
    await expect(admin.getByRole('navigation', { name: 'Admin' })).toBeVisible();
    await expect(indicator(admin)).toHaveAttribute('data-status', 'online');
    const after = await request.get(`${hub.url}/api/v1/auth/setup`);
    expect(await after.json()).toMatchObject({ needsSetup: false, codeRequired: false });
    expect(hub.logs(), 'the setup code is never logged').not.toMatch(/"setupCode"/);
  });

  test('[FR-AUTH-01][NFR-SEC-02] admin invites a member by email; a resend voids the first link; the member joins with a password', async ({
    browser,
  }) => {
    await admin
      .getByRole('navigation', { name: 'Admin' })
      .getByRole('link', { name: 'Users' })
      .click();
    await expect(admin.getByRole('link', { name: 'Invites' })).toHaveCount(0);
    await invite(admin, MEMBER.username, MEMBER.email);
    await expect(row(MEMBER.username)).toContainText('Invited');
    await expect(row(MEMBER.username)).toContainText('Invitation email sent.');
    await expect(admin.getByRole('dialog'), 'with mail no link is shown').toHaveCount(0);
    const first = await mailedToken('join');

    await row(MEMBER.username).getByRole('button', { name: 'Resend invitation' }).click();
    await expect(admin.getByText('Invitation sent to sam again.')).toBeVisible();
    const second = await mailedToken('join');
    await shot(admin, '2-users-invited');

    const { ctx, page: member } = await newPage(browser);
    try {
      await member.goto(`/join/${first}`);
      await expect(member.getByRole('alert')).toContainText('expired or was used');
      await member.goto(`/join/${second}`);
      await expect(member.getByText(MEMBER.email)).toBeVisible();
      await shot(member, '3-join');
      await choosePassword(member, 'Password', MEMBER.password, 'Join');
      await expect(overview(member)).toBeVisible();
      await expect(member).toHaveURL(`${base}/`);
      await expect(member.getByRole('button', { name: MEMBER.username })).toBeVisible();
      await expect(member.getByRole('navigation', { name: 'Admin' })).toHaveCount(0);
      await member.goto('/admin/users');
      await expect(
        member.getByText('Only an admin can do this, so you were taken back.'),
      ).toBeVisible();
      await expect(member).toHaveURL(`${base}/`);

      await admin.reload();
      await expect(row(MEMBER.username)).toContainText('Active');
      await expect(admin.getByRole('list', { name: 'Account activity' })).toContainText(
        'sam: Joined',
      );
      await shot(admin, '4-users-joined');
    } finally {
      await ctx.close();
    }
    for (const token of [first, second]) expect(hub.logs()).not.toContain(token);
  });

  test('[FR-AUTH-01][NFR-SEC-02] password reset by email link signs the member out; the link works once', async ({
    browser,
  }) => {
    const a = await newPage(browser);
    const b = await newPage(browser);
    try {
      await signIn(a.page, MEMBER);
      await expect(indicator(a.page)).toHaveAttribute('data-status', 'online');
      await row(MEMBER.username).getByRole('button', { name: 'Send password reset' }).click();
      await expect(admin.getByText('Password reset email for sam is on its way.')).toBeVisible();
      const token = await mailedToken('reset');

      MEMBER.password = pw();
      await b.page.goto(`/reset/${token}`);
      await choosePassword(b.page, 'New password', MEMBER.password, 'Set new password');
      await expect(b.page.getByRole('status')).toContainText('Your password was changed');

      await expect(a.page.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
      await expect(a.page.getByText(SIGNED_OUT)).toBeVisible();
      await signIn(a.page, MEMBER);
      await b.page.reload();
      await expect(b.page.getByRole('alert')).toContainText('expired or was used');
      expect(hub.logs()).not.toContain(token);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  test('[FR-AUTH-01][FR-AUTH-04] disabling signs the member out (realtime closes); enabling lets them back', async ({
    browser,
  }) => {
    const { ctx, page: member } = await newPage(browser);
    try {
      await signIn(member, MEMBER);
      await expect(indicator(member)).toHaveAttribute('data-status', 'online');
      await row(MEMBER.username).getByRole('button', { name: 'Disable' }).click();
      await slideConfirm(admin.getByRole('button', { name: 'Slide to disable account' }));
      await expect(row(MEMBER.username)).toContainText('Disabled');
      await expect(member.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
      await expect(member.getByText(SIGNED_OUT)).toBeVisible();
      await fillSignIn(member, MEMBER);
      await expect(member.getByRole('alert')).toBeVisible();
      await expect(overview(member)).toHaveCount(0);

      await row(MEMBER.username).getByRole('button', { name: 'Enable' }).click();
      await expect(row(MEMBER.username)).toContainText('Active');
      await signIn(member, MEMBER);
    } finally {
      await ctx.close();
    }
  });

  test('[FR-AUTH-01] Google against the test issuer: join, sign in, refusal, link and unlink', async ({
    browser,
  }) => {
    await invite(admin, 'kim', 'kim@example.com');
    await expect(row('kim')).toContainText('Invitation email sent.');
    const token = await mailedToken('join');
    const { ctx, page } = await newPage(browser);
    try {
      google.who.sub = 'google-sub-kim';
      google.who.email = 'kim@example.com';
      await page.goto(`/join/${token}`);
      await page.getByRole('link', { name: 'Continue with Google' }).click();
      await expect(overview(page)).toBeVisible();
      await expect(page.getByRole('button', { name: 'kim' })).toBeVisible();

      // Signed out again: the sign-in page's button.
      await page.getByRole('button', { name: 'kim' }).click();
      await page.getByRole('menuitem', { name: 'Sign out' }).click();
      await page.getByRole('link', { name: 'Continue with Google' }).click();
      await expect(overview(page)).toBeVisible();

      // A Google account nobody invited.
      await ctx.clearCookies();
      google.who.sub = 'google-sub-stranger';
      google.who.email = 'stranger@example.com';
      await page.goto('/login');
      await page.getByRole('link', { name: 'Continue with Google' }).click();
      await expect(page).toHaveURL(/google_error=not_invited/);
      await expect(page.getByRole('alert')).toContainText('Ask an admin to invite you');
      await shot(page, '5-google-not-invited');

      // Linking from the Account page.
      google.who.sub = 'google-sub-sam';
      google.who.email = MEMBER.email;
      await fillSignIn(page, MEMBER);
      await expect(overview(page)).toBeVisible();
      await page.goto('/account');
      const panel = page.getByRole('region', { name: 'Google sign-in' });
      // SEC-R12: linking needs the account's current password.
      await panel.getByLabel('Current password').fill(MEMBER.password);
      await panel.getByRole('button', { name: 'Link Google account' }).click();
      await expect(page.getByText('Google account linked.')).toBeVisible();
      await expect(panel.getByText('Linked', { exact: true })).toBeVisible();
      await shot(page, '6-account-google-linked');
      await panel.getByRole('button', { name: 'Unlink Google account' }).click();
      await expect(panel.getByText('Not linked')).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test('[FR-AUTH-01][NFR-SEC-02] without mail: a banner, and the join link shown once to share', async ({
    browser,
  }) => {
    const bare = await startHub({ seed: 7 });
    const url = `http://127.0.0.1:${bare.port}`;
    const a = await newPage(browser, url);
    const b = await newPage(browser, url);
    try {
      await a.page.goto('/');
      await a.page.getByLabel('Username').fill(ADMIN.username);
      await choosePassword(a.page, 'Password', ADMIN.password, 'Create admin account');
      await expect(overview(a.page)).toBeVisible();
      await a.page.goto('/admin/users');
      await expect(a.page.getByText('Email isn’t set up')).toBeVisible();
      await invite(a.page, 'lee', 'lee@example.com');
      const dialog = a.page.getByRole('dialog', { name: 'Invitation link for lee' });
      const link = await dialog.getByLabel('Invitation link').inputValue();
      await shot(a.page, '7-share-link');
      await dialog.getByRole('button', { name: 'Done' }).click();
      await a.page.reload();
      await expect(a.page.getByRole('listitem', { name: 'lee' })).toContainText(
        'Share the link yourself',
      );
      expect(await a.page.content()).not.toContain(link.split('/').pop()!);

      await b.page.goto(new URL(link).pathname);
      await expect(b.page.getByText('Google sign-in is not set up')).toBeVisible();
      await choosePassword(b.page, 'Password', pw(), 'Join');
      await expect(overview(b.page)).toBeVisible();
    } finally {
      await a.ctx.close();
      await b.ctx.close();
      await bare.dispose();
    }
  });

  test('[FR-AUTH-04] the account page signs out another session', async ({ browser }) => {
    const { ctx, page: other } = await newPage(browser);
    try {
      await signIn(other, ADMIN);
      await expect(indicator(other)).toHaveAttribute('data-status', 'online');

      await admin.getByRole('button', { name: ADMIN.username }).click();
      await admin.getByRole('menuitem', { name: 'Account' }).click();
      await expect(admin.getByRole('heading', { name: 'Your account' })).toBeVisible();
      await expect(admin.getByText('Role')).toBeVisible();
      const sessions = admin.getByRole('list', { name: 'Sessions' });
      await expect(
        sessions.getByRole('listitem', { name: 'Web browser (this browser)', exact: true }),
      ).toContainText('This browser');
      const theirs = sessions.getByRole('listitem', { name: 'Web browser', exact: true });
      await expect(theirs).toHaveCount(1);
      await shot(admin, '5-account-page');
      await theirs.getByRole('button', { name: 'Sign out Web browser session' }).click();
      await expect(admin.getByText('That session was signed out.')).toBeVisible();
      await expect(theirs).toHaveCount(0);

      await expect(other.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
      await expect(other.getByText(SIGNED_OUT)).toBeVisible();
      await other.reload();
      await expect(other.getByRole('heading', { name: 'Sign in to AIROID' })).toBeVisible();
      await expect(admin.getByRole('heading', { name: 'Your account' })).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test('[FR-RT-03][FR-RT-04][FR-UI-07] sync status: Reconnecting → Live after a hub restart, then Resync now', async () => {
    await admin.goto('/');
    await expect(indicator(admin)).toHaveAttribute('data-status', 'online');
    await expect(indicator(admin)).toContainText('Live · synced');

    let sockets = 0;
    admin.on('websocket', () => sockets++);
    await hub.stop();
    await expect(indicator(admin)).toHaveAttribute('data-status', 'reconnecting');
    await expect(indicator(admin)).toContainText('Reconnecting…');
    await expect(indicator(admin)).toContainText(/attempt \d+/);
    await indicator(admin).getByRole('button').click();
    const panel = admin.getByRole('group', { name: 'Sync status' });
    await expect(panel).toContainText('Next retry');
    await shot(admin, '6-sync-reconnecting-panel');
    await admin.keyboard.press('Escape');

    await hub.restart(); // same port and data dir; a new bootId
    await expect(indicator(admin)).toHaveAttribute('data-status', 'online', { timeout: 20_000 });
    await expect(indicator(admin)).toContainText('Live · synced');
    await expect(admin.getByText('Resynced: the hub restarted')).toBeVisible();
    await shot(admin, '7-resynced-after-restart');

    // Resync now: a new socket, subscribe, and a fresh snapshot.
    const before = sockets;
    await indicator(admin).getByRole('button').click();
    const snapshot = admin.waitForRequest((r) => r.url().endsWith('/api/v1/devices?include=state'));
    const subscribed = admin.waitForEvent('websocket').then(
      (ws) =>
        new Promise<void>((resolve) =>
          ws.on('framesent', (f) => {
            if (String(f.payload).includes('"client:subscribe"')) resolve();
          }),
        ),
    );
    await admin
      .getByRole('group', { name: 'Sync status' })
      .getByRole('button', { name: 'Resync now' })
      .click();
    await subscribed;
    await snapshot;
    await expect(indicator(admin)).toHaveAttribute('data-status', 'online');
    expect(sockets).toBe(before + 1);
  });
});
