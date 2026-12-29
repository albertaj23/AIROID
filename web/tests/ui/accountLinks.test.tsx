import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PASSWORDS_DIFFER } from '../../src/components/PasswordFields';
import { LINK_GONE, PASSWORD_RESET_DONE } from '../../src/pages/AccountLinkPages';
import { GOOGLE_ELSEWHERE, googleErrorText, pageOrigin } from '../../src/lib/google';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { renderApp } from './harness';

installMockApi();
afterEach(() => vi.restoreAllMocks());

const TOKEN = 'test-join-token-not-a-secret-000000000000';
const err = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });
const sent = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === `/api/v1${path}`);

const GOOGLE = { clientId: 'test-client.apps.example', web: true };
/** Signed out until `signIn()`; /auth/setup says whether Google is set up. */
function signedOut(google?: typeof GOOGLE) {
  let signedIn = false;
  server.use(
    http.get(api('/auth/me'), () =>
      signedIn
        ? HttpResponse.json(fixture('MeResponse.basic'))
        : err(401, 'UNAUTHENTICATED', 'Not signed in'),
    ),
    http.get(api('/auth/setup'), () =>
      HttpResponse.json({ needsSetup: false, codeRequired: false, ...(google ? { google } : {}) }),
    ),
  );
  return {
    signIn: () => {
      signedIn = true;
    },
  };
}

async function choosePassword(
  user: ReturnType<typeof renderApp>['user'],
  label: string,
  button: string,
  confirm = 'a-long-test-password',
) {
  await user.type(await screen.findByLabelText(label), 'a-long-test-password');
  await user.type(screen.getByLabelText(`Confirm ${label.toLowerCase()}`), confirm);
  await user.click(screen.getByRole('button', { name: button }));
}

describe('Join by emailed link (WEB-008, ADR-0014)', () => {
  it('[FR-AUTH-01] shows who joins, sets a password and signs in', async () => {
    const s = signedOut();
    const { user } = renderApp(`/join/${TOKEN}`);
    expect(await screen.findByText('sam@example.com')).toBeInTheDocument();
    expect(screen.getByText('sam')).toBeInTheDocument();
    expect(screen.getByText('Link expires')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);
    s.signIn();
    await choosePassword(user, 'Password', 'Join');
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument();
    expect(sent('POST', '/auth/join/info')[0]?.body).toEqual({ token: TOKEN });
    expect(sent('POST', '/auth/join')[0]?.body).toEqual({
      token: TOKEN,
      password: 'a-long-test-password',
      clientType: 'web',
    });
  });

  it.each([
    [410, 'GONE'],
    [400, 'VALIDATION_FAILED'],
  ])('[NFR-SEC-02] a dead link (%i) says to ask the admin', async (status, code) => {
    signedOut();
    server.use(http.post(api('/auth/join/info'), () => err(status, code, 'no')));
    renderApp(`/join/${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(LINK_GONE);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] another failure can be retried', async () => {
    signedOut();
    let ok = false;
    server.use(
      http.post(api('/auth/join/info'), () =>
        ok
          ? HttpResponse.json(fixture('AccountTokenInfo.basic'))
          : err(429, 'RATE_LIMITED', 'Too many requests'),
      ),
    );
    const { user } = renderApp(`/join/${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts');
    ok = true;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] mismatched passwords never reach the hub; the hub’s 400 is shown', async () => {
    signedOut();
    server.use(
      http.post(api('/auth/join'), () => err(400, 'VALIDATION_FAILED', 'Password is too common')),
    );
    const { user } = renderApp(`/join/${TOKEN}`);
    await choosePassword(user, 'Password', 'Join', 'different-password');
    expect(screen.getByRole('alert')).toHaveTextContent(PASSWORDS_DIFFER);
    expect(sent('POST', '/auth/join')).toHaveLength(0);
    await user.clear(screen.getByLabelText('Confirm password'));
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('Password is too common')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] a link used up meanwhile (410 on submit) says so', async () => {
    signedOut();
    server.use(http.post(api('/auth/join'), () => err(410, 'GONE', 'used')));
    const { user } = renderApp(`/join/${TOKEN}`);
    await choosePassword(user, 'Password', 'Join');
    expect(await screen.findByRole('alert')).toHaveTextContent(LINK_GONE);
  });

  it('[NFR-SEC-01] a signed-in browser must sign out before accepting', async () => {
    const { user } = renderApp(`/join/${TOKEN}`);
    expect(await screen.findByText(/This browser is signed in as/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out and continue' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] on localhost with Google set up: a top-level link that carries the invitation', async () => {
    signedOut(GOOGLE);
    renderApp(`/join/${TOKEN}`);
    expect(await screen.findByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
      'href',
      `/api/v1/auth/google/start?join=${TOKEN}`,
    );
  });

  it('[FR-AUTH-01] from a LAN address: no Google button, an explanation instead', async () => {
    vi.spyOn(pageOrigin, 'hostname').mockReturnValue('192.168.1.20');
    signedOut(GOOGLE);
    renderApp(`/join/${TOKEN}`);
    expect(await screen.findByText(GOOGLE_ELSEWHERE)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] without Google configured: says so', async () => {
    signedOut();
    renderApp(`/join/${TOKEN}`);
    expect(await screen.findByText(/Google sign-in is not set up/)).toBeInTheDocument();
  });
});

describe('Password reset by emailed link (WEB-008)', () => {
  it('[NFR-SEC-02] sets a new password and sends the person to sign-in', async () => {
    signedOut();
    const { user } = renderApp(`/reset/${TOKEN}`);
    await choosePassword(user, 'New password', 'Set new password');
    expect(await screen.findByRole('status')).toHaveTextContent(PASSWORD_RESET_DONE);
    expect(sent('POST', '/auth/reset/info')[0]?.body).toEqual({ token: TOKEN });
    expect(sent('POST', '/auth/reset')[0]?.body).toEqual({
      token: TOKEN,
      password: 'a-long-test-password',
    });
    await user.click(screen.getByRole('link', { name: 'Go to sign in' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
  });

  it('[NFR-SEC-02] someone else’s reset link does not sign this browser out', async () => {
    const { user } = renderApp(`/reset/${TOKEN}`);
    await choosePassword(user, 'New password', 'Set new password');
    await screen.findByRole('status');
    expect(sent('POST', '/auth/logout')).toHaveLength(0);
  });

  it('[NFR-SEC-02] a used link shows the same message as an expired one', async () => {
    signedOut();
    server.use(http.post(api('/auth/reset/info'), () => err(410, 'GONE', 'used')));
    renderApp(`/reset/${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(LINK_GONE);
  });

  it('[NFR-SEC-02] a link used up meanwhile (410 on submit) says so', async () => {
    signedOut();
    server.use(http.post(api('/auth/reset'), () => err(410, 'GONE', 'used')));
    const { user } = renderApp(`/reset/${TOKEN}`);
    await choosePassword(user, 'New password', 'Set new password');
    expect(await screen.findByRole('alert')).toHaveTextContent(LINK_GONE);
  });
});

describe('Sign-in with Google (WEB-008)', () => {
  it('[FR-AUTH-01] the button appears on localhost when the web flow is set up', async () => {
    signedOut(GOOGLE);
    renderApp('/login');
    expect(await screen.findByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
      'href',
      '/api/v1/auth/google/start',
    );
    expect(screen.queryByRole('link', { name: /invite code/ })).not.toBeInTheDocument();
  });

  it.each([
    ['LAN address', '192.168.1.20', GOOGLE],
    ['no web flow', 'localhost', { ...GOOGLE, web: false }],
    ['not configured', 'localhost', undefined],
  ])('[FR-AUTH-01] no button: %s', async (_why, host, google) => {
    vi.spyOn(pageOrigin, 'hostname').mockReturnValue(host);
    signedOut(google);
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in to AIROID' });
    await waitFor(() => expect(sent('GET', '/auth/setup').length).toBeGreaterThan(0));
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });

  it.each([
    'not_configured',
    'localhost_only',
    'join_invalid',
    'state',
    'cancelled',
    'not_invited',
    'disabled',
    'email_mismatch',
    'already_linked',
    'failed',
  ])('[FR-AUTH-01] ?google_error=%s becomes a sentence', async (code) => {
    signedOut(GOOGLE);
    renderApp(`/login?google_error=${code}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(googleErrorText(code));
    expect(screen.getByRole('alert')).not.toHaveTextContent(code.includes('_') ? code : '_');
  });

  it('[NFR-SEC-01] an unknown code is never echoed', async () => {
    signedOut(GOOGLE);
    renderApp('/login?google_error=<img src=x>');
    expect(await screen.findByRole('alert')).toHaveTextContent(googleErrorText('failed'));
  });

  it('[FR-AUTH-01] signed_out from a link attempt survives the redirect to sign-in', async () => {
    signedOut(GOOGLE);
    renderApp('/?google_error=signed_out');
    expect(await screen.findByRole('alert')).toHaveTextContent(googleErrorText('signed_out'));
  });
});

describe('Account › Google (WEB-008)', () => {
  /** Signed in; /auth/me carries the Google state. */
  function account(
    google: { configured: boolean; linked: boolean; email?: string; hasPassword?: boolean },
    web = true,
  ) {
    server.use(
      http.get(api('/auth/me'), () =>
        HttpResponse.json({ ...fixture<object>('MeResponse.basic'), google }),
      ),
      http.get(api('/auth/setup'), () =>
        HttpResponse.json({
          needsSetup: false,
          codeRequired: false,
          google: { ...GOOGLE, web },
        }),
      ),
    );
  }
  const panel = () => screen.findByRole('region', { name: 'Google sign-in' });

  it('[FR-AUTH-01] on localhost, linking navigates to Google', async () => {
    const assign = vi.spyOn(pageOrigin, 'assign').mockImplementation(() => {});
    account({ configured: true, linked: false });
    server.use(
      http.post(api('/auth/google/link'), () =>
        HttpResponse.json(fixture('LinkGoogleResponse.web')),
      ),
    );
    const { user } = renderApp('/account');
    const p = await panel();
    expect(within(p).getByText('Not linked')).toBeInTheDocument();
    // R-1: the current password is required before the redirect
    await user.click(await within(p).findByRole('button', { name: 'Link Google account' }));
    expect(sent('POST', '/auth/google/link')).toHaveLength(0);
    await user.type(within(p).getByLabelText('Current password'), 'my-current-pw');
    await user.click(within(p).getByRole('button', { name: 'Link Google account' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        fixture<{ authorizationUrl: string }>('LinkGoogleResponse.web').authorizationUrl,
      ),
    );
    expect(sent('POST', '/auth/google/link')[0]?.body).toEqual({
      currentPassword: 'my-current-pw',
    });
  });

  it('[FR-AUTH-01] a wrong password is shown and the field is cleared', async () => {
    account({ configured: true, linked: false, hasPassword: true });
    server.use(
      http.post(api('/auth/google/link'), () => err(403, 'FORBIDDEN', 'Current password is wrong')),
    );
    const { user } = renderApp('/account');
    const p = await panel();
    const field = await within(p).findByLabelText('Current password');
    await user.type(field, 'wrong-pw');
    await user.click(within(p).getByRole('button', { name: 'Link Google account' }));
    expect(await within(p).findByRole('alert')).toHaveTextContent('Current password is wrong');
    expect(field).toHaveValue('');
  });

  it('[FR-AUTH-01] an account without a password links without one', async () => {
    vi.spyOn(pageOrigin, 'assign').mockImplementation(() => {});
    account({ configured: true, linked: false, hasPassword: false });
    server.use(
      http.post(api('/auth/google/link'), () =>
        HttpResponse.json(fixture('LinkGoogleResponse.web')),
      ),
    );
    const { user } = renderApp('/account');
    const p = await panel();
    expect(within(p).queryByLabelText('Current password')).not.toBeInTheDocument();
    await user.click(await within(p).findByRole('button', { name: 'Link Google account' }));
    await waitFor(() => expect(sent('POST', '/auth/google/link')[0]?.body).toEqual({}));
  });

  it('[FR-AUTH-01] elsewhere it explains how, with no link button', async () => {
    vi.spyOn(pageOrigin, 'hostname').mockReturnValue('192.168.1.20');
    vi.spyOn(pageOrigin, 'port').mockReturnValue('3100');
    account({ configured: true, linked: false });
    renderApp('/account');
    const p = await panel();
    expect(await within(p).findByText(/http:\/\/localhost:3100/)).toBeInTheDocument();
    expect(within(p).queryByRole('button')).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] a linked account can be unlinked; a refusal is shown', async () => {
    account({ configured: true, linked: true, email: 'sam@example.com' });
    server.use(
      http.delete(api('/auth/google/link'), () =>
        err(409, 'CONFLICT', 'This account has no password; without Google it could not sign in'),
      ),
    );
    const { user } = renderApp('/account');
    const p = await panel();
    expect(within(p).getByText('Linked')).toBeInTheDocument();
    expect(within(p).getByText(/to sam@example\.com/)).toBeInTheDocument();
    await user.click(within(p).getByRole('button', { name: 'Unlink Google account' }));
    expect(await within(p).findByRole('alert')).toHaveTextContent('no password');
    server.use(
      http.delete(api('/auth/google/link'), () => new HttpResponse(null, { status: 204 })),
    );
    await user.click(within(p).getByRole('button', { name: 'Unlink Google account' }));
    expect(await screen.findByText('Google account unlinked.')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] a hub without Google shows no panel', async () => {
    account({ configured: false, linked: false });
    renderApp('/account');
    await screen.findByRole('heading', { name: 'Your account' });
    await waitFor(() => expect(sent('GET', '/auth/me').length).toBeGreaterThan(1));
    expect(screen.queryByRole('region', { name: 'Google sign-in' })).not.toBeInTheDocument();
  });

  it.each([
    ['/?google=linked', 'Google account linked.'],
    ['/?google_error=email_mismatch', googleErrorText('email_mismatch')],
  ])('[FR-AUTH-01] %s ends on the Account page with a message', async (url, text) => {
    account({ configured: true, linked: false });
    renderApp(url);
    expect(await screen.findByRole('heading', { name: 'Your account' })).toBeInTheDocument();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
