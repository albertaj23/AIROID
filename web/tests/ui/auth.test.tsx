import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SESSION_EXPIRED_NOTICE, SIGNED_OUT_REMOTE_NOTICE } from '../../src/auth/authController';
import { RATE_LIMIT_MESSAGE } from '../../src/pages/LoginPage';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const unauthenticated = () =>
  HttpResponse.json(
    { error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } },
    { status: 401 },
  );

describe('Auth UI (WEB-002)', () => {
  it('[FR-AUTH-02] on startup GET /auth/me 401 sends the user to the login page', async () => {
    server.use(http.get(api('/auth/me'), unauthenticated));
    renderApp('/groups');
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: /session/i })).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] signs in with clientType web and returns to the page that was asked for', async () => {
    let signedIn = false;
    server.use(
      http.get(api('/auth/me'), () =>
        signedIn ? HttpResponse.json({}, { status: 500 }) : unauthenticated(),
      ),
    );
    const { user } = renderApp('/groups');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'test-password');
    signedIn = true;
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Groups' })).toBeInTheDocument();
    const login = requests.find((r) => r.path === '/api/v1/auth/login')!;
    expect(login.body).toEqual({ username: 'admin', password: 'test-password', clientType: 'web' });
    expect(screen.getByText('admin')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] shows the server error message on bad credentials', async () => {
    server.use(
      http.get(api('/auth/me'), unauthenticated),
      http.post(api('/auth/login'), () =>
        HttpResponse.json(
          { error: { code: 'UNAUTHENTICATED', message: 'Invalid username or password' } },
          { status: 401 },
        ),
      ),
    );
    const { user } = renderApp('/');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('[NFR-SEC-01] shows a rate-limit message on 429', async () => {
    server.use(
      http.get(api('/auth/me'), unauthenticated),
      http.post(api('/auth/login'), () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
          { status: 429 },
        ),
      ),
    );
    const { user } = renderApp('/');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(RATE_LIMIT_MESSAGE);
  });

  it('[FR-AUTH-04] sign out ends the session and returns to the login page', async () => {
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'admin' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('You have been signed out.');
    expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/auth/logout')).toBe(
      true,
    );
  });

  it('[FR-AUTH-03] a 401 from any call mid-session returns to login with a short message', async () => {
    renderApp('/events');
    expect(await screen.findByRole('heading', { name: 'Activity' })).toBeInTheDocument();
    server.use(http.get(api('/devices'), unauthenticated));
    await connectRealtime(); // the snapshot fetch now answers 401
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(SESSION_EXPIRED_NOTICE);
  });

  it('[FR-AUTH-03] the WebSocket refusing the session (4001) signs the user out with the reason (WEB-007)', async () => {
    renderApp('/');
    await screen.findByRole('heading', { name: 'Devices' });
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1));
    FakeWebSocket.last().serverClose(4001);
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(SIGNED_OUT_REMOTE_NOTICE);
    expect(SIGNED_OUT_REMOTE_NOTICE).toBe(
      'You were signed out (password changed or session ended).',
    );
  });

  it('[FR-UI-07] shows "cannot reach the hub" with a retry when /auth/me fails', async () => {
    server.use(http.get(api('/auth/me'), () => HttpResponse.error()));
    const { user } = renderApp('/');
    const card = await screen.findByRole('heading', { name: 'Cannot reach the hub' });
    server.resetHandlers();
    await user.click(within(card.parentElement!).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument();
  });

  it('[FR-AUTH-02] an authenticated user visiting /login is sent to the dashboard', async () => {
    renderApp('/login');
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument();
  });
});
