import type { GoogleSignupOffer } from '@nexus/contracts';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { isApiError } from '../api/errors';
import { useAuth, useServices } from '../app/hooks';
import { WELCOME } from '../app/network';
import { AuthFrame } from '../components/AuthFrame';
import { GOOGLE_COPY } from '../components/auth/copy';
import { useSceneReport, useSuccessHold } from '../components/auth/sceneContext';
import { useCaretGaze } from '../components/brand/IrisContext';
import { FormError } from '../components/FormError';
import { PASSWORDS_DIFFER, PasswordFields } from '../components/PasswordFields';
import { PrivacyLink } from '../components/PrivacyLink';
import { formErrorText } from '../lib/formErrors';

export const TICKET_EXPIRED = 'This Google sign-up has expired. Start again with Google.';
export const PASSWORD_WHY = 'It also lets you sign in with your username on your phone.';

/** The ticket is missing, too old or already used: all the same to the person. */
function isExpired(e: unknown): boolean {
  return isApiError(e) && [401, 404, 410].includes(e.status);
}

function Expired() {
  const { api } = useServices();
  return (
    <>
      <p className="error" role="alert">
        {TICKET_EXPIRED}
      </p>
      <a className="btn btn-primary" href={api.googleStartUrl()}>
        Start again
      </a>
    </>
  );
}

function ChooseForm({ offer, onExpired }: { offer: GoogleSignupOffer; onExpired: () => void }) {
  const { auth } = useServices();
  const [username, setUsername] = useState(offer.suggestedUsername);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const userRef = useRef<HTMLInputElement>(null);
  useCaretGaze(userRef);
  useSceneReport(busy, error);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password !== confirm) {
      setOpen(true);
      return setError(PASSWORDS_DIFFER);
    }
    setBusy(true);
    try {
      await auth.googleSignup(username.trim(), password || undefined);
    } catch (err) {
      // Everything typed stays, so another name is one edit away.
      setBusy(false);
      if (isExpired(err)) return onExpired();
      setError(formErrorText(err));
    }
  }

  return (
    <form aria-label="Create account with Google" onSubmit={(e) => void onSubmit(e)}>
      <p className="small auth-google-email">
        Google confirmed <strong>{offer.email}</strong>
      </p>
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
      <details className="auth-extra" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Add a password (optional)</summary>
        <p className="muted small">{PASSWORD_WHY}</p>
        <PasswordFields
          optional
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          hint="At least 10 characters."
        />
      </details>
      <FormError message={error} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Creating account…' : 'Create account'}
      </button>
    </form>
  );
}

/** /signup/google (ADR-0019): where an unknown Google account comes back to. */
export function GoogleSignupPage() {
  const { api } = useServices();
  const state = useAuth();
  const [expired, setExpired] = useState(false);
  const holding = useSuccessHold(state.status === 'authenticated');
  const offer = useQuery({
    queryKey: ['googleSignupOffer'],
    queryFn: () => api.getGoogleSignup(),
    enabled: state.status === 'unauthenticated',
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  if (state.status === 'authenticated' && !holding) return <Navigate to={WELCOME} replace />;
  if (state.status === 'checking' || offer.isLoading)
    return (
      <div className="auth-scene__wait" role="status">
        Asking the hub…
      </div>
    );

  return (
    <AuthFrame {...GOOGLE_COPY}>
      <section className="card login" aria-labelledby="google-signup-title">
        <h1 id="google-signup-title">Choose your username</h1>
        {expired || (offer.isError && isExpired(offer.error)) ? (
          <Expired />
        ) : offer.data ? (
          <ChooseForm offer={offer.data} onExpired={() => setExpired(true)} />
        ) : offer.isError ? (
          <>
            <FormError message={formErrorText(offer.error)} />
            <button type="button" onClick={() => void offer.refetch()}>
              Try again
            </button>
          </>
        ) : null}
        <p className="muted small">
          <Link to="/login">Back to sign in</Link>
        </p>
        <PrivacyLink />
      </section>
    </AuthFrame>
  );
}
