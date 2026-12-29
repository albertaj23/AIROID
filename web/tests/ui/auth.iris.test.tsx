/** UI2-08a: the Iris on the auth screens (lids, celebration), and the brand text. */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as IrisContext from '../../src/components/brand/IrisContext';
import { api, http, HttpResponse } from '../mocks/handlers';
import { fixture } from '../mocks/fixtures';
import { installMockApi, server } from '../mocks/server';
import { renderApp } from './harness';

const celebrate = vi.hoisted(() => vi.fn());
vi.mock('../../src/components/brand/IrisContext', async (orig) => ({
  ...(await orig<typeof IrisContext>()),
  useIris: () => ({ celebrate }),
}));

installMockApi();

const unauthenticated = () =>
  HttpResponse.json(
    { error: { code: 'UNAUTHENTICATED', message: 'Sign in required' } },
    { status: 401 },
  );

beforeEach(() => {
  celebrate.mockClear();
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Auth screens (UI2-08a)', () => {
  it('[UI2-08a] sign-in shows the xl Iris with the wordmark and no "Nexus" anywhere', async () => {
    server.use(http.get(api('/auth/me'), unauthenticated));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    const iris = document.querySelector('[data-iris-anchor]');
    expect(iris).toHaveClass('iris--xl');
    expect(document.body.textContent).not.toMatch(/nexus/i);
    expect(screen.getByText('AIROID', { selector: '.wordmark__text' })).toBeInTheDocument();
  });

  it('[UI2-09] auth routes ask the Field for the dense mote set, and clear it elsewhere', async () => {
    server.use(http.get(api('/auth/me'), unauthenticated));
    const { unmount } = renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in to AIROID' });
    expect(document.documentElement).toHaveAttribute('data-field-density', 'dense');
    unmount();
    expect(document.documentElement).not.toHaveAttribute('data-field-density');
  });

  it('[UI2-08a] the lids close while a password field has focus and input, and open on blur', async () => {
    server.use(http.get(api('/auth/me'), unauthenticated));
    const { user } = renderApp('/login');
    const pw = await screen.findByLabelText('Password');
    const iris = () => document.querySelector('[data-iris-anchor]');
    expect(iris()).not.toHaveAttribute('data-iris-lids', 'closed');
    await user.type(pw, 'secret');
    expect(iris()).toHaveAttribute('data-iris-lids', 'closed');
    await user.click(screen.getByLabelText('Username'));
    expect(iris()).not.toHaveAttribute('data-iris-lids', 'closed');
  });

  it('[UI2-08a] setup: both password fields close the lids (PasswordFields)', async () => {
    server.use(
      http.get(api('/auth/me'), unauthenticated),
      http.get(api('/auth/setup'), () =>
        HttpResponse.json({
          ...fixture<object>('SetupStatus.done'),
          needsSetup: true,
          codeRequired: false,
        }),
      ),
    );
    const { user } = renderApp('/login');
    const iris = () => document.querySelector('[data-iris-anchor]');
    await user.type(await screen.findByLabelText('Confirm password'), 'abc');
    expect(iris()).toHaveAttribute('data-iris-lids', 'closed');
    await user.click(screen.getByLabelText('Username'));
    await user.type(screen.getByLabelText('Password'), 'abc');
    expect(iris()).toHaveAttribute('data-iris-lids', 'closed');
  });

  it('[UI2-08a] a successful setup celebrates exactly once; a failed one does not', async () => {
    let attempts = 0;
    server.use(
      http.get(api('/auth/me'), unauthenticated),
      http.get(api('/auth/setup'), () =>
        HttpResponse.json({
          ...fixture<object>('SetupStatus.done'),
          needsSetup: true,
          codeRequired: false,
        }),
      ),
      http.post(api('/auth/setup'), () => {
        attempts += 1;
        if (attempts === 1)
          return HttpResponse.json(
            { error: { code: 'VALIDATION_FAILED', message: 'Password too short' } },
            { status: 400 },
          );
        server.use(
          http.get(api('/auth/me'), () => HttpResponse.json(fixture('MeResponse.basic') as object)),
        );
        return HttpResponse.json(fixture('LoginResponse.web') as object);
      }),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'a-long-test-password');
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-test-password');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Password too short');
    await new Promise((r) => setTimeout(r, 600));
    expect(celebrate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Create admin account' }));
    await waitFor(() => expect(celebrate).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 700));
    expect(celebrate).toHaveBeenCalledTimes(1);
  });
});
