/** UI8-02: the "First light" scene around the signed-out pages (docs/design 22.3). */
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUCCESS_HOLD_MS } from '../../src/components/auth/sceneContext';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { fixture } from '../mocks/fixtures';
import { installMockApi, server } from '../mocks/server';
import { renderApp } from './harness';

const motion = vi.hoisted(() => ({
  loads: 0,
  arrive: vi.fn(),
  bloom: vi.fn(),
  revert: vi.fn(),
}));
vi.mock('../../src/lib/gsap/auth', () => {
  motion.loads += 1;
  return {
    gsap: { context: (fn: () => void) => (fn(), { revert: motion.revert }) },
    arrive: motion.arrive,
    bloom: motion.bloom,
    raiseWords: vi.fn(),
    captureCard: vi.fn(),
    reshapeCard: vi.fn(),
  };
});

installMockApi();

/** The suite's default is reduced motion; these tests choose. */
function setReducedMotion(reduce: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: reduce && query.includes('prefers-reduced-motion: reduce'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList;
}

const err = (status: number, message: string) =>
  HttpResponse.json({ error: { code: 'UNAUTHENTICATED', message } }, { status });

function signedOut() {
  let signedIn = false;
  server.use(
    http.get(api('/auth/me'), () =>
      signedIn ? HttpResponse.json(fixture('MeResponse.basic')) : err(401, 'Sign in required'),
    ),
  );
  return () => {
    signedIn = true;
  };
}

const lit = () => document.querySelectorAll('.sketch__item[data-on="true"]').length;
const scene = () => document.querySelector('.auth-scene');

beforeEach(() => {
  motion.arrive.mockClear();
  motion.bloom.mockClear();
  window.localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe('Auth scene (UI8-02)', () => {
  it('[UI8-02] reduced motion never loads the GSAP chunk, and everything is there', async () => {
    signedOut();
    renderApp('/login');
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(document.querySelector('.auth-scene__headline')).toHaveTextContent('Welcome back.');
    expect(document.querySelectorAll('.sketch__item')).toHaveLength(4);
    expect(document.querySelector('.sketch')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('fog')).not.toBeInTheDocument();
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(motion.loads).toBe(0);
  });

  it('[UI8-02] one outline lights per filled field, clearing dims it, a refusal puts them out', async () => {
    signedOut();
    server.use(http.post(api('/auth/login'), () => err(401, 'Invalid username or password')));
    const { user } = renderApp('/login');
    const name = await screen.findByLabelText('Username');
    expect(lit()).toBe(0);
    await user.type(name, 'admin');
    expect(lit()).toBe(1);
    await user.clear(name);
    expect(lit()).toBe(0);
    await user.type(name, 'admin');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    expect(lit()).toBe(2);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    await waitFor(() => expect(scene()).toHaveAttribute('data-mood', 'refused'));
    expect(lit()).toBe(0);
    await user.type(screen.getByLabelText('Password'), 'x');
    expect(scene()).toHaveAttribute('data-mood', 'idle');
    expect(lit()).toBe(2);
  });

  it('[UI8-02] while the hub has not answered, the scene says it is submitting', async () => {
    signedOut();
    let answer = () => {};
    server.use(
      http.post(api('/auth/login'), async () => {
        await new Promise<void>((done) => (answer = done));
        return err(401, 'no');
      }),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(scene()).toHaveAttribute('data-mood', 'submitting'));
    act(() => answer());
    await waitFor(() => expect(scene()).toHaveAttribute('data-mood', 'refused'));
  });

  it('[UI8-02] success lights every outline and holds the redirect for at most 450 ms', async () => {
    setReducedMotion(false);
    expect(SUCCESS_HOLD_MS).toBeLessThanOrEqual(450);
    const signIn = signedOut();
    const { user } = renderApp('/groups');
    await user.type(await screen.findByLabelText('Username'), 'admin');
    await waitFor(() => expect(motion.arrive).toHaveBeenCalled());
    await user.type(screen.getByLabelText('Password'), 'test-password');
    signIn();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(scene()).toHaveAttribute('data-mood', 'success'));
    const at = performance.now();
    expect(lit()).toBe(4);
    expect(motion.bloom).toHaveBeenCalled();
    // The form stays as it was, and cannot be sent twice.
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
    expect(await screen.findByRole('heading', { name: 'Groups' })).toBeInTheDocument();
    // Generous for a loaded test machine; the timer itself is SUCCESS_HOLD_MS.
    expect(performance.now() - at).toBeLessThan(2000);
    expect(requests.filter((r) => r.path === '/api/v1/auth/login')).toHaveLength(1);
    expect(motion.revert).toHaveBeenCalled();
  });

  it('[UI8-02] a visitor who is already signed in is sent on at once, with no success moment', async () => {
    setReducedMotion(false);
    renderApp('/login');
    expect(await screen.findByRole('navigation', { name: 'Admin' })).toBeInTheDocument();
    expect(motion.bloom).not.toHaveBeenCalled();
  });

  it('[UI8-02] the scene stays mounted while the card changes page', async () => {
    signedOut();
    server.use(
      http.post(api('/auth/password-reset/info'), () => err(410, 'gone')),
      http.post(api('/auth/join/info'), () => err(410, 'gone')),
    );
    const { user } = renderApp('/join/not-a-real-token-000000000000000000000000');
    const link = await screen.findByRole('link', { name: 'Go to sign in' });
    const node = scene();
    const mark = document.querySelector('[data-iris-anchor]');
    expect(document.querySelector('.auth-scene__headline')).toHaveTextContent(
      'That door is closed.',
    );
    await user.click(link);
    expect(await screen.findByRole('heading', { name: 'Sign in to AIROID' })).toBeInTheDocument();
    expect(scene()).toBe(node);
    expect(document.querySelector('[data-iris-anchor]')).toBe(mark);
    expect(document.querySelector('.auth-scene__headline')).toHaveTextContent('Welcome back.');
  });

  it('[UI8-02] first-run setup has its own headline in the same scene', async () => {
    signedOut();
    server.use(
      http.get(api('/auth/setup'), () =>
        HttpResponse.json({ needsSetup: true, codeRequired: true }),
      ),
    );
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText('Setup code'), 'ABCDE');
    expect(document.querySelector('.auth-scene__headline')).toHaveTextContent('First light.');
    expect(lit()).toBe(1);
  });
});
