/** WEB-010: sign-up, the welcome screen and the two doors. */
import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { NO_EMAIL_NOTE, SIGNUP_CLOSED } from '../../src/pages/SignupPage';
import { fixture } from '../mocks/fixtures';
import { api, errorFrom, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { accessFor, HOME, homeAdmin, hubError, member, world } from './networksWorld';
import { connectRealtime, renderApp, serverPush } from './harness';

const posts = (path: string) =>
  requests.filter((r) => r.method === 'POST' && r.path === `/api/v1${path}`);

function signedOut(signupOpen: boolean) {
  server.use(
    http.get(api('/auth/me'), () => hubError(401, 'UNAUTHORIZED', 'Sign in')),
    http.get(api('/auth/setup'), () =>
      HttpResponse.json({ needsSetup: false, codeRequired: false, signupOpen }),
    ),
  );
}

/** Everything a code must never be found in. */
function everywhere(queryClient: QueryClient): string {
  const cache = queryClient
    .getQueryCache()
    .getAll()
    .map((q) => [q.queryKey, q.state.data]);
  const mutations = queryClient
    .getMutationCache()
    .getAll()
    .map((m) => [m.state.variables, m.state.data]);
  return JSON.stringify([
    cache,
    mutations,
    { ...localStorage },
    { ...sessionStorage },
    window.location.href,
    window.history.state,
  ]);
}

installMockApi();
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  requests.length = 0;
});

describe('sign up (FR-AUTH-01)', () => {
  it('[FR-AUTH-01] is offered only while the hub takes sign-ups', async () => {
    signedOut(true);
    renderApp('/login');
    expect(await screen.findByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/signup',
    );
  });

  it('[FR-AUTH-01] closed: sign-in keeps the invitation text and /signup explains', async () => {
    signedOut(false);
    const first = renderApp('/login');
    expect(await screen.findByText(/Your admin sends you an invitation/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();
    first.unmount();
    renderApp('/signup');
    expect(await screen.findByText(SIGNUP_CLOSED)).toBeInTheDocument();
    expect(screen.queryByLabelText('Username')).toBeNull();
  });

  async function fill(confirm = 'correct horse battery') {
    const app = renderApp('/signup');
    await app.user.type(await screen.findByLabelText('Username'), 'nia');
    await app.user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await app.user.type(screen.getByLabelText('Confirm password'), confirm);
    await app.user.click(screen.getByRole('button', { name: 'Create account' }));
    return app;
  }

  it('[FR-AUTH-01] asks for no email, says what that costs, and checks the two passwords', async () => {
    signedOut(true);
    await fill('something else entirely');
    expect(screen.queryByLabelText(/email/i)).toBeNull();
    expect(screen.getByText(NO_EMAIL_NOTE)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('not the same');
    expect(posts('/auth/signup')).toHaveLength(0);
  });

  it('[FR-AUTH-01] a new account lands on the welcome screen with its two doors', async () => {
    signedOut(true);
    server.use(
      http.post(api('/auth/signup'), () => {
        world([]);
        return HttpResponse.json(fixture('LoginResponse.web') as object);
      }),
    );
    const { services } = await fill();
    expect(await screen.findByRole('button', { name: /Join a network/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create a network/ })).toBeInTheDocument();
    expect(posts('/auth/signup')[0]!.body).toEqual({
      username: 'nia',
      password: 'correct horse battery',
      clientType: 'web',
    });
    expect(everywhere(services.queryClient)).not.toContain('correct horse');
  });

  it.each([
    [409, 'CONFLICT', 'That username is taken', 'username_taken'],
    [409, 'CONFLICT', 'This hub has as many accounts as it allows', 'account_limit'],
  ])('[FR-AUTH-01] shows the hub’s reason (%i %s, %s)', async (status, code, message, reason) => {
    signedOut(true);
    server.use(http.post(api('/auth/signup'), () => hubError(status, code, message, { reason })));
    await fill();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
  });

  it('[FR-AUTH-01] a hub with no admin yet sends them to set-up first', async () => {
    signedOut(true);
    server.use(
      http.post(api('/auth/signup'), () => {
        server.use(
          http.get(api('/auth/setup'), () =>
            HttpResponse.json({ needsSetup: true, codeRequired: false }),
          ),
        );
        return hubError(409, 'CONFLICT', 'Set the hub up first', { reason: 'setup_required' });
      }),
    );
    await fill();
    expect(
      await screen.findByRole('heading', { name: 'Create your admin account' }),
    ).toBeInTheDocument();
  });

  it('[FR-AUTH-01] sign-up switched off while the form was open', async () => {
    signedOut(true);
    server.use(
      http.post(api('/auth/signup'), () => {
        signedOut(false);
        return hubError(403, 'FORBIDDEN', 'Sign-up is off on this hub');
      }),
    );
    await fill();
    expect(await screen.findByRole('heading', { name: 'Sign-up is closed' })).toBeInTheDocument();
    expect(screen.getByText('Sign-up is off on this hub')).toBeInTheDocument();
  });

  it('[SEC-R05] too many sign-ups says when to try again', async () => {
    signedOut(true);
    server.use(
      http.post(api('/auth/signup'), () =>
        hubError(429, 'RATE_LIMITED', 'Too many requests', undefined, { 'retry-after': '45' }),
      ),
    );
    await fill();
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 45 seconds.');
  });
});

describe('an account in no network (FR-UI-01)', () => {
  it.each(['/', '/groups', '/events', '/devices/new', '/networks'])(
    '[FR-UI-01] %s shows the welcome screen, not empty device pages',
    async (path) => {
      world([]);
      renderApp(path);
      expect(await screen.findByRole('heading', { name: 'Welcome, nia' })).toBeInTheDocument();
    },
  );

  it('[FR-UI-01] the account page stays reachable, with no device navigation', async () => {
    world([]);
    renderApp('/account');
    expect(await screen.findByRole('heading', { name: /account/i, level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Groups' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Get started' }).length).toBeGreaterThan(0);
  });

  it('[FR-AUTH-01] the hub owner in no network reaches the owner pages', async () => {
    world([], 'admin');
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('link', { name: 'Hub accounts and codes' }));
    expect(await screen.findByRole('heading', { name: 'Hub codes' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Networks on this hub' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'User groups' })).toBeNull();
    expect(requests.some((r) => r.path === '/api/v1/user-groups')).toBe(false);
  });

  it('[FR-AUTH-01] someone with a network is not held on the welcome screen', async () => {
    world([homeAdmin]);
    renderApp('/welcome');
    await connectRealtime();
    expect(await screen.findByRole('link', { name: 'Devices' })).toBeInTheDocument();
  });
});

describe('join a network (SEC-R05, FR-AUTH-01)', () => {
  async function toJoin() {
    const w = world([]);
    const app = renderApp('/welcome');
    await app.user.click(await screen.findByRole('button', { name: /Join a network/ }));
    const input = screen.getByLabelText('Join code');
    expect(input).toHaveFocus();
    return { ...app, w, input: input as HTMLInputElement };
  }

  it('[SEC-R05] nothing is asked while typing; one request per submit', async () => {
    const { user, input } = await toJoin();
    await user.type(input, 'abcde-12345');
    expect(input).toHaveValue('ABCDE12345');
    expect(posts('/networks/join/preview')).toHaveLength(0);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Priya home' })).toHaveFocus();
    expect(screen.getByText('Run by priya.')).toBeInTheDocument();
    expect(posts('/networks/join/preview').map((r) => r.body)).toEqual([{ code: 'ABCDE12345' }]);
    expect(posts('/networks/join')).toHaveLength(0);
  });

  it.each(['ABCDE-12345', 'abcde12345', ' abcde 12345 '])(
    '[FR-AUTH-01] a pasted “%s” fills the ten cells',
    async (pasted) => {
      const { user, input } = await toJoin();
      await user.click(input);
      await user.paste(pasted);
      expect(input).toHaveValue('ABCDE12345');
    },
  );

  it('[FR-AUTH-01] a short code is not sent', async () => {
    const { user, input } = await toJoin();
    await user.type(input, 'abc{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('10 characters');
    expect(posts('/networks/join/preview')).toHaveLength(0);
  });

  it('[SEC-R05] a bad code shows only the hub’s sentence and is not tried twice', async () => {
    const { user, input } = await toJoin();
    server.use(
      http.post(api('/networks/join/preview'), () =>
        hubError(403, 'FORBIDDEN', 'This code is not valid or has expired'),
      ),
    );
    await user.type(input, 'abcde12345{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/^This code is not valid or has expired$/);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: 'Check code' }));
    expect(posts('/networks/join/preview')).toHaveLength(1);
  });

  it('[SEC-R05] the limit on tries says when to try again, and the same code may then be sent', async () => {
    const { user, input } = await toJoin();
    server.use(
      http.post(api('/networks/join/preview'), () =>
        hubError(429, 'RATE_LIMITED', 'Too many requests', undefined, { 'retry-after': '60' }),
      ),
    );
    await user.type(input, 'abcde12345{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 60 seconds.');
    await user.click(screen.getByRole('button', { name: 'Check code' }));
    await waitFor(() => expect(posts('/networks/join/preview')).toHaveLength(2));
  });

  it('[SEC-R05] joining keeps the code out of the address, storage and every cache', async () => {
    const { user, input, w, services } = await toJoin();
    server.use(
      http.post(api('/networks/join'), () => {
        w.set([member(HOME, 'Home')]);
        return HttpResponse.json(member(HOME, 'Home'));
      }),
    );
    await user.type(input, 'abcde12345{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Join this network' }));
    await connectRealtime();
    expect(await screen.findByRole('link', { name: 'Devices' })).toBeInTheDocument();
    expect(posts('/networks/join')[0]!.body).toEqual({ code: 'ABCDE12345' });
    expect(everywhere(services.queryClient)).not.toContain('ABCDE12345');
  });

  it('[FR-AUTH-01] waiting for approval names the admin, and entering happens by itself', async () => {
    const { user, input, w, services } = await toJoin();
    const pending = member(HOME, 'Priya home', 'member', 'pending');
    server.use(
      http.post(api('/networks/join/preview'), () =>
        HttpResponse.json({ networkName: 'Priya home', admins: ['priya'], approveJoins: true }),
      ),
      http.post(api('/networks/join'), () => {
        w.set([pending]);
        return HttpResponse.json(pending);
      }),
    );
    await user.type(input, 'abcde12345{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByText(/Waiting for priya to approve you/)).toBeInTheDocument();
    expect(everywhere(services.queryClient)).not.toContain('ABCDE12345');

    const ws = await connectRealtime();
    const active = [member(HOME, 'Priya home')];
    w.set(active);
    await serverPush(ws, {
      ...fixture<object>('AccessChangedMessage.member'),
      data: { access: accessFor(active) },
    });
    expect(await screen.findByRole('link', { name: 'Devices' })).toBeInTheDocument();
    expect(screen.getByText('You are in Priya home now.')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] being turned down is said, and withdrawing removes the request', async () => {
    const w = world([member(HOME, 'Priya home', 'member', 'pending')]);
    renderApp('/welcome');
    await screen.findByText(/Waiting for an admin to approve you/);
    const ws = await connectRealtime();
    w.set([]);
    await serverPush(ws, {
      ...fixture<object>('AccessChangedMessage.member'),
      data: { access: accessFor([]) },
    });
    const card = screen.getByRole('region', { name: 'Welcome, nia' });
    expect(await within(card).findByText(/was turned down/)).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for/)).toBeNull();
  });

  it('[FR-AUTH-01] withdrawing a request leaves it with no “removed” message', async () => {
    const w = world([member(HOME, 'Priya home', 'member', 'pending')]);
    server.use(
      http.delete(api('/networks/:id/members/:userId'), () => {
        w.set([]);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp('/welcome');
    await user.click(await screen.findByRole('button', { name: 'Withdraw request' }));
    await waitFor(() => expect(screen.queryByText(/Waiting for/)).toBeNull());
    expect(screen.queryByText(/turned down/)).toBeNull();
  });
});

describe('create a network (FR-AUTH-01)', () => {
  async function toCreate(role: 'admin' | 'member') {
    const w = world([], role);
    server.use(
      http.post(api('/networks'), () => {
        w.set([homeAdmin]);
        return HttpResponse.json(
          {
            ...fixture<object>('CreateNetworkResponse.basic'),
            joinCode: fixture('IssuedJoinCode.basic'),
          },
          { status: 201 },
        );
      }),
    );
    const app = renderApp('/welcome');
    await app.user.click(await screen.findByRole('button', { name: /Create a network/ }));
    expect(screen.getByLabelText('Network name')).toHaveFocus();
    await app.user.type(screen.getByLabelText('Network name'), 'Home');
    return app;
  }

  it('[FR-AUTH-01] needs a hub code, shows the join code once, then forgets it', async () => {
    const { user, services } = await toCreate('member');
    await user.click(screen.getByLabelText('Hub code'));
    await user.paste('zzzzz-99999');
    await user.click(screen.getByRole('button', { name: 'Create network' }));
    expect(await screen.findByRole('heading', { name: 'Home is ready' })).toHaveFocus();
    expect(screen.getByRole('status', { name: 'The join code' })).toHaveTextContent('ABCDE-12345');
    expect(posts('/networks')[0]!.body).toEqual({ name: 'Home', hubCode: 'ZZZZZ99999' });
    for (const secret of ['ABCDE-12345', 'ZZZZZ99999'])
      expect(everywhere(services.queryClient)).not.toContain(secret);
    await user.click(screen.getByRole('button', { name: 'Done, go to your home' }));
    await connectRealtime();
    expect(await screen.findByRole('link', { name: 'Devices' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('ABCDE-12345');
  });

  it('[FR-AUTH-01] the hub owner needs no code', async () => {
    const { user } = await toCreate('admin');
    expect(screen.queryByLabelText('Hub code')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create network' }));
    await screen.findByRole('heading', { name: 'Home is ready' });
    expect(posts('/networks')[0]!.body).toEqual({ name: 'Home' });
  });

  it('[FR-AUTH-01] the network limit is the hub’s message', async () => {
    const { user } = await toCreate('admin');
    server.use(
      http.post(api('/networks'), () =>
        hubError(409, 'CONFLICT', 'You already run as many networks as this hub allows', {
          reason: 'network_limit',
        }),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Create network' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('as many networks');
  });

  it('[SEC-R05] a bad hub code gets the same sentence', async () => {
    const { user } = await toCreate('member');
    server.use(http.post(api('/networks'), () => errorFrom('ErrorResponse.validation', 400)));
    await user.click(screen.getByRole('button', { name: 'Create network' }));
    expect(screen.getByRole('alert')).toHaveTextContent('10 characters');
  });
});
