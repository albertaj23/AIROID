import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PASSWORD_CHANGED } from '../../src/pages/AccountPage';
import { PASSWORDS_DIFFER } from '../../src/components/PasswordFields';
import { TOO_MANY_ATTEMPTS } from '../../src/lib/formErrors';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { renderApp, slideConfirm } from './harness';

installMockApi();

const err = (status: number, code: string, message: string, details?: object) =>
  HttpResponse.json({ error: { code, message, ...(details ? { details } : {}) } }, { status });
const unauthenticated = () => err(401, 'UNAUTHENTICATED', 'Not signed in');
const sent = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === `/api/v1${path}`);

/** Signed out; GET /auth/setup answers `setup`. After sign-in, /auth/me works again. */
function signedOut(setup: { needsSetup: boolean; codeRequired: boolean; hosted?: boolean }) {
  let signedIn = false;
  server.use(
    http.get(api('/auth/me'), () =>
      signedIn ? HttpResponse.json(fixture('MeResponse.basic')) : unauthenticated(),
    ),
    http.get(api('/auth/setup'), () => HttpResponse.json(setup)),
  );
  return {
    signIn: () => {
      signedIn = true;
    },
  };
}

describe('First-run setup (WEB-007, ADR-0008)', () => {
  it('[FR-AUTH-01] needsSetup shows "Create your admin account" instead of sign-in; no code from this Mac', async () => {
    const s = signedOut({ needsSetup: true, codeRequired: false });
    const { user } = renderApp('/');
    expect(
      await screen.findByRole('heading', { name: 'Create your admin account' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in to AIROID' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Setup code')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Username'), ' owner ');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    s.signIn();
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument();
    expect(sent('POST', '/auth/setup')[0]?.body).toEqual({
      username: 'owner',
      password: 'a-long-test-password',
      clientType: 'web',
    });
  });

  it('[FR-AUTH-01][NFR-SEC-01] codeRequired adds the setup-code field with help; sends the tidied code', async () => {
    const s = signedOut({ needsSetup: true, codeRequired: true });
    const { user } = renderApp('/login');
    const code = await screen.findByLabelText('Setup code');
    expect(code).toHaveAccessibleDescription(/printed in the hub’s terminal/);
    await user.type(code, 'abcde 12345');
    await user.type(screen.getByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    s.signIn();
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument();
    expect(sent('POST', '/auth/setup')[0]?.body).toMatchObject({ setupCode: 'ABCDE12345' });
  });

  it('[FR-AUTH-01] an online hub says where its setup code comes from', async () => {
    signedOut({ needsSetup: true, codeRequired: true, hosted: true });
    renderApp('/login');
    const code = await screen.findByLabelText('Setup code');
    expect(code).toHaveAccessibleDescription(/NEXUS_SETUP_CODE/);
    expect(code).not.toHaveAccessibleDescription(/terminal/);
  });

  it('[NFR-SEC-01] a wrong setup code shows the hub’s 403 message', async () => {
    signedOut({ needsSetup: true, codeRequired: true });
    server.use(
      http.post(api('/auth/setup'), () =>
        err(
          403,
          'FORBIDDEN',
          'Setup code is missing or wrong (it is printed in the hub’s terminal)',
        ),
      ),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Setup code'), 'ZZZZZ-ZZZZZ');
    await user.type(screen.getByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Setup code is missing or wrong');
  });

  it('[FR-AUTH-01] mismatched passwords are caught before any request', async () => {
    signedOut({ needsSetup: true, codeRequired: false });
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'another-password');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PASSWORDS_DIFFER);
    expect(sent('POST', '/auth/setup')).toHaveLength(0);
  });

  it('[FR-AUTH-01] a short password shows the hub’s 400 issues (the client has no length rule)', async () => {
    signedOut({ needsSetup: true, codeRequired: false });
    server.use(
      http.post(api('/auth/setup'), () =>
        err(400, 'VALIDATION_FAILED', 'Request is invalid', {
          issues: [{ path: 'body.password', message: 'Too small: expected >=10 characters' }],
        }),
      ),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.type(screen.getByLabelText('Confirm password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Request is invalid. Password: Too small: expected >=10 characters',
    );
  });

  it('[FR-AUTH-01] 409 (someone finished setup first) switches to sign-in with the hub’s message', async () => {
    let done = false;
    server.use(
      http.get(api('/auth/me'), unauthenticated),
      http.get(api('/auth/setup'), () =>
        HttpResponse.json({ needsSetup: !done, codeRequired: false }),
      ),
      http.post(api('/auth/setup'), () => {
        done = true;
        return err(409, 'CONFLICT', 'This hub already has an account; sign in instead');
      }),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'This hub already has an account; sign in instead',
    );
  });

  it('[NFR-SEC-01] 429 on setup shows the rate-limit message', async () => {
    signedOut({ needsSetup: true, codeRequired: false });
    server.use(
      http.post(api('/auth/setup'), () =>
        err(429, 'RATE_LIMITED', 'Too many requests; retry in 42 s'),
      ),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(TOO_MANY_ATTEMPTS);
    expect(screen.getByRole('alert')).toHaveTextContent('retry in 42 s');
  });

  it('[FR-AUTH-01] an older hub without /auth/setup still shows plain sign-in', async () => {
    server.use(
      http.get(api('/auth/me'), unauthenticated),
      http.get(api('/auth/setup'), () => err(404, 'NOT_FOUND', 'Route not found')),
    );
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
  });
});

describe('Account page (WEB-007, ADR-0008)', () => {
  it('[FR-AUTH-02] the header links to the account page: username and role', async () => {
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'admin' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Account' }));
    expect(await screen.findByRole('heading', { name: 'Your account' })).toBeInTheDocument();
    const facts = screen.getByText('Role').closest('dl')!;
    expect(within(facts).getByText('Admin')).toBeInTheDocument();
    expect(within(facts).getByText('admin')).toBeInTheDocument();
  });

  it('[FR-AUTH-04] lists sessions with kind, times and a "This browser" badge', async () => {
    renderApp('/account');
    const list = await screen.findByRole('list', { name: 'Sessions' });
    const mine = within(list).getByRole('listitem', { name: 'Web browser (this browser)' });
    expect(within(mine).getByText('This browser')).toBeInTheDocument();
    expect(within(mine).queryByRole('button')).not.toBeInTheDocument();
    const phone = within(list).getByRole('listitem', { name: 'Android app' });
    for (const label of ['Signed in', 'Last seen', 'Expires'])
      expect(within(phone).getByText(label)).toBeInTheDocument();
    expect(within(phone).getByText('in 30 days')).toBeInTheDocument();
  });

  it('[FR-AUTH-04] signs out one session, then all others', async () => {
    const { user } = renderApp('/account');
    const list = await screen.findByRole('list', { name: 'Sessions' });
    await user.click(within(list).getByRole('button', { name: 'Sign out Android app session' }));
    await waitFor(() =>
      expect(sent('DELETE', '/auth/sessions/ses_01JF8Z3W5Q9V2K7M4N6P8R0002')).toHaveLength(1),
    );
    expect(await screen.findByText('That session was signed out.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out all other sessions' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Sign out all other sessions?' });
    expect(sent('POST', '/auth/sessions/revoke-others')).toHaveLength(0);
    await slideConfirm(
      user,
      within(dialog).getByRole('button', { name: 'Slide to sign out other sessions' }),
    );
    expect(await screen.findByText('Signed out 1 other session.')).toBeInTheDocument();
    expect(sent('POST', '/auth/sessions/revoke-others')).toHaveLength(1);
    // The list was reloaded after each.
    expect(sent('GET', '/auth/sessions').length).toBeGreaterThanOrEqual(3);
  });

  it('[FR-AUTH-04] with no other session, "Sign out all other sessions" is disabled; empty and error states', async () => {
    server.use(
      http.get(api('/auth/sessions'), () =>
        HttpResponse.json({
          items: fixture<{ items: object[] }>('SessionList.two').items.slice(0, 1),
        }),
      ),
    );
    renderApp('/account');
    await screen.findByRole('listitem', { name: 'Web browser (this browser)' });
    expect(screen.getByRole('button', { name: 'Sign out all other sessions' })).toBeDisabled();
  });

  it('[FR-AUTH-04] a failed session list shows the error', async () => {
    server.use(http.get(api('/auth/sessions'), () => err(500, 'INTERNAL', 'Storage error')));
    renderApp('/account');
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage error');
  });

  it('[FR-AUTH-04] a failed revoke shows the hub’s message', async () => {
    server.use(
      http.delete(api('/auth/sessions/:id'), () =>
        err(404, 'NOT_FOUND', 'Session ses_01JF8Z3W5Q9V2K7M4N6P8R0002 not found'),
      ),
    );
    const { user } = renderApp('/account');
    await user.click(await screen.findByRole('button', { name: 'Sign out Android app session' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not found');
  });

  it('[NFR-SEC-02] change password: says other sessions were signed out', async () => {
    const { user } = renderApp('/account');
    const form = await screen.findByRole('form', { name: 'Change password' });
    await user.type(within(form).getByLabelText('Current password'), 'old-test-password');
    await user.type(within(form).getByLabelText('New password'), 'new-test-password');
    await user.type(within(form).getByLabelText('Confirm new password'), 'new-test-password');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(await within(form).findByRole('status')).toHaveTextContent(PASSWORD_CHANGED);
    expect(sent('POST', '/auth/password')[0]?.body).toEqual({
      currentPassword: 'old-test-password',
      newPassword: 'new-test-password',
    });
    expect(within(form).getByLabelText('Current password')).toHaveValue('');
  });

  it('[NFR-SEC-02] a wrong current password shows the hub’s 403 message and stays signed in', async () => {
    server.use(
      http.post(api('/auth/password'), () => err(403, 'FORBIDDEN', 'Current password is wrong')),
    );
    const { user } = renderApp('/account');
    const form = await screen.findByRole('form', { name: 'Change password' });
    await user.type(within(form).getByLabelText('Current password'), 'wrong-password');
    await user.type(within(form).getByLabelText('New password'), 'new-test-password');
    await user.type(within(form).getByLabelText('Confirm new password'), 'new-test-password');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Current password is wrong');
    expect(screen.getByRole('heading', { name: 'Your account' })).toBeInTheDocument();
  });

  it('[NFR-SEC-02] new password and confirmation must match', async () => {
    const { user } = renderApp('/account');
    const form = await screen.findByRole('form', { name: 'Change password' });
    await user.type(within(form).getByLabelText('Current password'), 'old-test-password');
    await user.type(within(form).getByLabelText('New password'), 'new-test-password');
    await user.type(within(form).getByLabelText('Confirm new password'), 'other-password');
    await user.click(within(form).getByRole('button', { name: 'Change password' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(PASSWORDS_DIFFER);
    expect(sent('POST', '/auth/password')).toHaveLength(0);
  });

  it('[FR-AUTH-04] "Sign out of this browser" ends the session', async () => {
    const { user } = renderApp('/account');
    await user.click(await screen.findByRole('button', { name: 'Sign out of this browser' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(sent('POST', '/auth/logout')).toHaveLength(1);
  });
});
