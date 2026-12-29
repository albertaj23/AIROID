import { useQuery } from '@tanstack/react-query';
import { Suspense, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { isApiError } from '../api/errors';
import { useAuth, useServices } from '../app/hooks';
import { belongsOnWelcome, WELCOME } from '../app/network';
import { queryKeys } from '../app/services';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { lazyWithRetry } from '../lib/lazyRetry';
import { FormError } from '../components/FormError';
import { AuthFrame } from '../components/AuthFrame';
import { SIGN_IN_COPY } from '../components/auth/copy';
import { useSceneReport, useSuccessHold } from '../components/auth/sceneContext';
import { useCaretGaze, usePasswordPrivacy } from '../components/brand/IrisContext';
import { googleErrorText } from '../lib/google';
import { GoogleButton } from '../components/GoogleButton';
import { PrivacyLink } from '../components/PrivacyLink';

// First run happens once per hub.
const SetupPage = lazyWithRetry(
  () => import('./SetupPage'),
  (m) => m.SetupPage,
);

export const RATE_LIMIT_MESSAGE =
  'Too many sign-in attempts. Please wait a minute before trying again.';

function loginErrorText(e: unknown): string {
  if (isApiError(e)) {
    if (e.code === 'RATE_LIMITED') return RATE_LIMIT_MESSAGE;
    return e.message;
  }
  return 'Sign-in failed. Please try again.';
}

/** FR-AUTH-01: sign in with username and password (web session cookie, ADR-0003). */
export function LoginPage() {
  const { api, auth } = useServices();
  const state = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const userRef = useRef<HTMLInputElement>(null);
  useCaretGaze(userRef);
  const privacy = usePasswordPrivacy();
  const [params, setParams] = useSearchParams();
  const googleError = params.get('google_error');
  // After signing out the auth state no longer carries the setup answer, so ask again.
  const setup = useQuery({
    queryKey: queryKeys.setup,
    queryFn: ({ signal }) => api.getSetupStatus({ signal }),
    enabled: state.status === 'unauthenticated' && !state.setup,
    retry: false,
  });
  const hub = state.setup ?? setup.data;
  const signupOpen = hub?.signupOpen;
  useSceneReport(busy, error);

  // Which form is up, kept while its success plays out.
  const [form, setForm] = useState<'sign-in' | 'setup' | 'setup-with-code' | 'setup-online' | null>(
    null,
  );
  if (state.status === 'unauthenticated') {
    const next = !state.setup?.needsSetup
      ? 'sign-in'
      : state.setup.codeRequired
        ? state.setup.hosted
          ? 'setup-online'
          : 'setup-with-code'
        : 'setup';
    if (next !== form) setForm(next);
  }
  const holding = useSuccessHold(state.status === 'authenticated' && form !== null);

  if (state.status === 'authenticated' && !holding) {
    const from = (location.state as { from?: string } | null)?.from;
    const to = from && from !== '/login' ? from : '/';
    // Straight there for an account in no network, so the scene stays put.
    return <Navigate to={belongsOnWelcome(to, state.user, state.access) ? WELCOME : to} replace />;
  }
  if (state.status === 'checking') {
    return (
      <div className="auth-scene__wait" role="status">
        Checking your session…
      </div>
    );
  }
  // First run (ADR-0008): no account exists yet, so there is nobody to sign in as.
  if (form !== null && form !== 'sign-in')
    return (
      <ErrorBoundary variant="route">
        <Suspense fallback={null}>
          <SetupPage codeRequired={form !== 'setup'} hosted={form === 'setup-online'} />
        </Suspense>
      </ErrorBoundary>
    );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (googleError) setParams({}, { replace: true, state: location.state });
    setBusy(true);
    try {
      await auth.login(username.trim(), password);
    } catch (err) {
      setError(loginErrorText(err));
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <AuthFrame {...SIGN_IN_COPY}>
      <form className="card login" onSubmit={(e) => void onSubmit(e)} aria-labelledby="login-title">
        <h1 id="login-title">Sign in to AIROID</h1>
        {state.notice && !error && (
          <p className="notice" role="status">
            {state.notice}
          </p>
        )}
        <label className="field">
          <span>Username</span>
          <input
            ref={userRef}
            name="username"
            autoComplete="username"
            required
            maxLength={64}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={256}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            {...privacy}
          />
        </label>
        <p className="auth-forgot small">
          <Link to="/forgot">Forgot password?</Link>
        </p>
        <FormError message={error ?? (googleError ? googleErrorText(googleError) : null)} />
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <GoogleButton setup={hub} />
        {signupOpen ? (
          <p className="muted small">
            New here? <Link to="/signup">Create an account</Link>
          </p>
        ) : (
          <p className="muted small">New here? Your admin sends you an invitation by email.</p>
        )}
        <PrivacyLink />
      </form>
    </AuthFrame>
  );
}
