/** WEB-011: recovery, Google sign-up, email confirmation, deleting the account, privacy. */
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE_NEEDS_PASSWORD } from '../../src/components/accounts/DeleteAccount';
import { emailSent } from '../../src/lib/emailNote';
import { ACCOUNT_DELETED_NOTICE } from '../../src/auth/authController';
import { pageOrigin } from '../../src/lib/google';
import { PASSWORDS_DIFFER } from '../../src/components/PasswordFields';
import { FORGOT_NO_MAIL, FORGOT_SENT } from '../../src/pages/ForgotPasswordPage';
import { TICKET_EXPIRED } from '../../src/pages/GoogleSignupPage';
import { EMAIL_CONFIRMED, VERIFY_GONE } from '../../src/pages/VerifyEmailPage';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { hubError } from './networksWorld';
import { renderApp, slideConfirm } from './harness';

const TOKEN = 'T'.repeat(43);
const GOOGLE = { clientId: 'client.apps.example', web: true };

const sent = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === `/api/v1${path}`);

function setup(extra: Record<string, unknown> = {}) {
  server.use(
    http.get(api('/auth/setup'), () =>
      HttpResponse.json({ needsSetup: false, codeRequired: false, signupOpen: true, ...extra }),
    ),
  );
}

function signedOut(extra: Record<string, unknown> = {}) {
  setup(extra);
  server.use(http.get(api('/auth/me'), () => hubError(401, 'UNAUTHORIZED', 'Sign in')));
}

/** A signed-in account; `user` and `google` overlay the golden `me`. */
function signedIn(user: Record<string, unknown> = {}, google?: Record<string, unknown>) {
  const me = fixture<{ user: object }>('MeResponse.basic');
  server.use(
    http.get(api('/auth/me'), () =>
      HttpResponse.json({ ...me, user: { ...me.user, ...user }, ...(google && { google }) }),
    ),
  );
}

installMockApi();
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  requests.length = 0;
  vi.restoreAllMocks();
});

describe('sign in and sign up', () => {
  it('[FR-AUTH-01] sign-in links to recovery and privacy', async () => {
    signedOut();
    renderApp('/login');
    expect(await screen.findByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot',
    );
    expect(screen.getByRole('link', { name: /Privacy/ })).toHaveAttribute('href', '/privacy');
  });

  it('[FR-AUTH-01] a hosted hub offers Google on any address, a home hub only on localhost', async () => {
    vi.spyOn(pageOrigin, 'hostname').mockReturnValue('airoid.example');
    signedOut({ google: GOOGLE, hosted: true });
    const first = renderApp('/login');
    expect(await screen.findByRole('link', { name: 'Continue with Google' })).toBeInTheDocument();
    first.unmount();
    signedOut({ google: GOOGLE });
    renderApp('/login');
    await screen.findByRole('link', { name: 'Create an account' });
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull();
  });

  it.each([
    ['email_in_use', /already has an account/],
    ['signup_closed', /not taking new sign-ups/],
    ['expired', /took too long/],
  ])('[FR-AUTH-01] says %s in plain words', async (reason, text) => {
    signedOut();
    renderApp(`/login?google_error=${reason}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('[FR-AUTH-01] asks for an optional email when the hub can send mail, then says to check it', async () => {
    signedOut({ recovery: true });
    server.use(
      http.post(api('/auth/signup'), () => {
        const res = fixture<{ user: object }>('LoginResponse.web');
        const user = { ...res.user, pendingEmail: 'nia@example.com' };
        signedIn(user);
        return HttpResponse.json({ ...res, user });
      }),
    );
    const { user } = renderApp('/signup');
    const email = await screen.findByLabelText('Email (optional)');
    expect(email).not.toBeRequired();
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Username'), 'nia');
    await user.type(email, 'nia@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.type(screen.getByLabelText('Confirm password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() =>
      expect(sent('POST', '/auth/signup')[0]?.body).toMatchObject({ email: 'nia@example.com' }),
    );
  });

  it('[FR-AUTH-01] the email is required when the hub says so', async () => {
    signedOut({ recovery: true, emailRequired: true });
    renderApp('/signup');
    expect(await screen.findByLabelText('Email')).toBeRequired();
  });
});

describe('forgot password', () => {
  it('[FR-AUTH-01] sends the identifier and answers the same whatever it was', async () => {
    signedOut({ recovery: true });
    const { user } = renderApp('/forgot');
    await user.type(await screen.findByLabelText('Username or email'), ' nobody ');
    await user.click(screen.getByRole('button', { name: 'Send link' }));
    expect(await screen.findByText(FORGOT_SENT)).toBeInTheDocument();
    expect(sent('POST', '/auth/forgot')[0]?.body).toEqual({ identifier: 'nobody' });
  });

  it('[FR-AUTH-01] says who can help when the hub cannot send mail', async () => {
    signedOut();
    renderApp('/forgot');
    expect(await screen.findByText(FORGOT_NO_MAIL)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('choose a username after Google', () => {
  it('[FR-AUTH-01] suggests a name, keeps everything when it is taken, and finishes', async () => {
    signedOut();
    let taken = true;
    server.use(
      http.post(api('/auth/google/signup'), () => {
        if (taken) return hubError(409, 'CONFLICT', 'Username "meera" is taken');
        signedIn();
        return HttpResponse.json(fixture('LoginResponse.web') as object);
      }),
    );
    const { user } = renderApp('/signup/google');
    const name = await screen.findByLabelText('Username');
    expect(name).toHaveValue('meera');
    expect(screen.getByText('meera@example.com')).toBeInTheDocument();
    await user.click(screen.getByText('Add a password (optional)'));
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.type(screen.getByLabelText('Confirm password'), 'something else');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByRole('alert')).toHaveTextContent(PASSWORDS_DIFFER);
    await user.clear(screen.getByLabelText('Confirm password'));
    await user.type(screen.getByLabelText('Confirm password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Username "meera" is taken')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('correct horse battery');
    taken = false;
    await user.type(name, 'k');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() =>
      expect(sent('POST', '/auth/google/signup').at(-1)?.body).toEqual({
        username: 'meerak',
        password: 'correct horse battery',
        clientType: 'web',
      }),
    );
  });

  it('[FR-AUTH-01] an empty password is left out', async () => {
    signedOut();
    const { user } = renderApp('/signup/google');
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    await waitFor(() =>
      expect(sent('POST', '/auth/google/signup')[0]?.body).toEqual({
        username: 'meera',
        clientType: 'web',
      }),
    );
  });

  it('[FR-AUTH-01] an expired ticket offers to start again', async () => {
    signedOut();
    server.use(
      http.post(api('/auth/google/signup/info'), () => hubError(410, 'NOT_FOUND', 'Gone')),
    );
    renderApp('/signup/google');
    expect(await screen.findByRole('alert')).toHaveTextContent(TICKET_EXPIRED);
    expect(screen.getByRole('link', { name: 'Start again' })).toHaveAttribute(
      'href',
      '/api/v1/auth/google/start',
    );
  });
});

describe('confirm an email', () => {
  it('[FR-AUTH-01] only on the button, signed out; the token stays in the body', async () => {
    signedOut();
    const { user } = renderApp(`/verify/${TOKEN}`);
    const button = await screen.findByRole('button', { name: 'Confirm my email' });
    expect(sent('POST', '/auth/email/verify')).toHaveLength(0);
    await user.click(button);
    expect(await screen.findByText(EMAIL_CONFIRMED)).toBeInTheDocument();
    expect(sent('POST', '/auth/email/verify')[0]).toMatchObject({
      body: { token: TOKEN },
      search: '',
    });
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toBeInTheDocument();
  });

  it('[FR-AUTH-01] a used link says so, signed in', async () => {
    server.use(http.post(api('/auth/email/verify'), () => hubError(410, 'NOT_FOUND', 'Gone')));
    const { user } = renderApp(`/verify/${TOKEN}`);
    await user.click(await screen.findByRole('button', { name: 'Confirm my email' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(VERIFY_GONE);
    expect(screen.getByRole('link', { name: 'Go to your account' })).toBeInTheDocument();
  });
});

describe('signed in', () => {
  it('[FR-AUTH-01] the banner sends again and can be dismissed for the session', async () => {
    signedIn({ pendingEmail: 'new@example.com' });
    const { user, unmount } = renderApp('/account');
    const note = await screen.findByRole('region', { name: 'Confirm your email' });
    await user.click(within(note).getByRole('button', { name: 'Send again' }));
    expect(await within(note).findByText('Sent again.')).toBeInTheDocument();
    await user.click(within(note).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('region', { name: 'Confirm your email' })).toBeNull();
    unmount();
    renderApp('/account');
    await screen.findByRole('heading', { name: 'Your account' });
    expect(screen.queryByRole('region', { name: 'Confirm your email' })).toBeNull();
  });

  it('[FR-AUTH-01] sets an email with the password', async () => {
    setup({ recovery: true });
    const { user } = renderApp('/account');
    await user.click(await screen.findByRole('button', { name: 'Add email' }));
    const form = screen.getByRole('form', { name: 'Add email' });
    await user.type(within(form).getByLabelText('New email'), 'me@example.com');
    await user.type(within(form).getByLabelText('Your password'), 'correct horse battery');
    await user.click(within(form).getByRole('button', { name: 'Send link' }));
    expect(await screen.findByText(emailSent('me@example.com'))).toBeInTheDocument();
    expect(sent('POST', '/auth/email')[0]?.body).toEqual({
      email: 'me@example.com',
      currentPassword: 'correct horse battery',
    });
  });

  it('[NFR-SEC-01] an account without a password must set one before changing its email', async () => {
    setup({ recovery: true });
    signedIn({}, { configured: true, linked: true, hasPassword: false });
    renderApp('/account#email');
    expect(await screen.findByText(/^To change your email, first/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /(Add|Change) email/ })).toBeNull();
    expect(screen.queryByRole('form', { name: /(Add|Change) email/ })).toBeNull();
  });

  it('[FR-AUTH-01] deleting asks for the password and shows the hub’s refusal', async () => {
    const refusal = 'You are the only admin of Home. Hand it over or delete it first.';
    let refuse = true;
    server.use(
      http.delete(api('/auth/me'), () => {
        if (refuse) return hubError(409, 'CONFLICT', refusal);
        server.use(http.get(api('/auth/me'), () => hubError(401, 'UNAUTHORIZED', 'Sign in')));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp('/account');
    await user.click(await screen.findByRole('button', { name: 'Delete my account…' }));
    const dialog = screen.getByRole('alertdialog');
    const slide = () => within(dialog).getByRole('button', { name: /delete my account|Failed/i });
    await slideConfirm(user, slide());
    expect(await within(dialog).findByText(DELETE_NEEDS_PASSWORD)).toBeInTheDocument();
    expect(sent('DELETE', '/auth/me')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Password'), 'correct horse battery');
    await slideConfirm(user, slide());
    expect(await within(dialog).findByText(refusal)).toBeInTheDocument();
    refuse = false;
    await slideConfirm(user, slide());
    expect(await screen.findByText(ACCOUNT_DELETED_NOTICE)).toBeInTheDocument();
  });

  it('[FR-AUTH-01] a Google-only account is told to add a password first', async () => {
    signedIn({}, { configured: true, linked: true, hasPassword: false });
    renderApp('/account');
    expect(
      await screen.findByRole('link', { name: 'set a password by email' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete my account…' })).toBeNull();
  });
});

describe('privacy', () => {
  it('is public', async () => {
    signedOut();
    renderApp('/privacy');
    expect(await screen.findByRole('heading', { name: 'Privacy' })).toBeInTheDocument();
  });
});
