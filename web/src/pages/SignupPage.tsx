import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { GoogleButton } from '../components/GoogleButton';
import { PrivacyLink } from '../components/PrivacyLink';
import { isApiError } from '../api/errors';
import { useAuth, useServices } from '../app/hooks';
import { WELCOME } from '../app/network';
import { queryKeys } from '../app/services';
import { AuthFrame } from '../components/AuthFrame';
import { SIGN_UP_COPY } from '../components/auth/copy';
import { useSceneReport, useSuccessHold } from '../components/auth/sceneContext';
import { useCaretGaze } from '../components/brand/IrisContext';
import { FormError } from '../components/FormError';
import { PASSWORDS_DIFFER, PasswordFields } from '../components/PasswordFields';
import { formErrorText, isForbidden } from '../lib/formErrors';

export const SIGNUP_CLOSED =
  'This hub is not taking new sign-ups. Your admin sends you an invitation.';
export const NO_EMAIL_NOTE =
  'No email address is asked for: this hub cannot send mail, so only its owner can reset your password.';
export const EMAIL_WHY = 'So you can reset a forgotten password. We send a link to confirm it.';

/**
 * Open sign-up (ADR-0016): a username and a password, and an email address when the hub can send
 * mail (ADR-0019). The account starts in no network.
 */
export function SignupPage() {
  const { api, auth } = useServices();
  const state = useAuth();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const userRef = useRef<HTMLInputElement>(null);
  useCaretGaze(userRef);
  useSceneReport(busy, error);
  // Asked afresh: sign-up can be switched off, or the account limit reached, at any time.
  const setup = useQuery({
    queryKey: queryKeys.setup,
    queryFn: ({ signal }) => api.getSetupStatus({ signal }),
    enabled: state.status === 'unauthenticated',
    staleTime: 0,
  });
  const holding = useSuccessHold(state.status === 'authenticated');

  // The welcome screen sends on anyone who already has a network.
  if (state.status === 'authenticated' && !holding) return <Navigate to={WELCOME} replace />;
  if (setup.data?.needsSetup) return <Navigate to="/login" replace />;
  if (state.status === 'checking' || setup.isLoading) {
    return (
      <div className="auth-scene__wait" role="status">
        Asking the hub…
      </div>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password !== confirm) return setError(PASSWORDS_DIFFER);
    setBusy(true);
    try {
      await auth.signup(username.trim(), password, email.trim() || undefined);
    } catch (err) {
      setBusy(false);
      // Switched off since the page was opened: the closed card says so.
      if (isForbidden(err)) void setup.refetch();
      // Nobody has set the hub up yet: that comes first, on the sign-in page.
      if (isApiError(err) && err.details?.reason === 'setup_required') {
        await auth.refreshSetup(err.message);
        void setup.refetch();
      }
      setError(formErrorText(err));
    }
  }

  const closed = setup.data !== undefined && !setup.data.signupOpen;
  const emailRequired = setup.data?.emailRequired === true;
  const asksEmail = emailRequired || setup.data?.recovery === true;
  return (
    <AuthFrame {...SIGN_UP_COPY}>
      {closed ? (
        <section className="card login" aria-labelledby="signup-title">
          <h1 id="signup-title">Sign-up is closed</h1>
          <p role="status">{error ?? SIGNUP_CLOSED}</p>
          {error && <p className="muted small">Your admin can send you an invitation.</p>}
          <Link className="btn btn-primary" to="/login">
            Back to sign in
          </Link>
        </section>
      ) : (
        <form
          className="card login"
          onSubmit={(e) => void onSubmit(e)}
          aria-labelledby="signup-title"
        >
          <h1 id="signup-title">Create your account</h1>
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
          {asksEmail && (
            <>
              <label className="field">
                <span>{emailRequired ? 'Email' : 'Email (optional)'}</span>
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  required={emailRequired}
                  maxLength={254}
                  value={email}
                  aria-describedby="signup-email-why"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <small id="signup-email-why" className="field__hint muted small">
                {EMAIL_WHY}
              </small>
            </>
          )}
          <PasswordFields
            password={password}
            confirm={confirm}
            onPassword={setPassword}
            onConfirm={setConfirm}
            hint="At least 10 characters."
          />
          {!asksEmail && <p className="muted small">{NO_EMAIL_NOTE}</p>}
          <FormError message={error} />
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Creating account…' : 'Create account'}
          </button>
          <GoogleButton setup={setup.data} />
          <p className="muted small auth-links">
            <span>
              Already have an account? <Link to="/login">Sign in</Link>
            </span>
            <Link to="/forgot">Forgot your password?</Link>
          </p>
          <PrivacyLink />
        </form>
      )}
    </AuthFrame>
  );
}
