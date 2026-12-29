import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useServices } from '../app/hooks';
import { queryKeys } from '../app/services';
import { AuthFrame } from '../components/AuthFrame';
import { FORGOT_COPY } from '../components/auth/copy';
import { useSceneReport } from '../components/auth/sceneContext';
import { useCaretGaze } from '../components/brand/IrisContext';
import { FormError } from '../components/FormError';
import { formErrorText } from '../lib/formErrors';

export const FORGOT_SENT = 'If an account matches, we’ve sent a link.';
export const FORGOT_NO_MAIL =
  'This hub cannot send email. Ask the hub’s owner to reset your password.';

/** /forgot (ADR-0019). The answer is the same whatever was typed. */
export function ForgotPasswordPage() {
  const { api } = useServices();
  const [identifier, setIdentifier] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useCaretGaze(inputRef);
  useSceneReport(busy, error);
  const setup = useQuery({
    queryKey: queryKeys.setup,
    queryFn: ({ signal }) => api.getSetupStatus({ signal }),
    staleTime: 0,
  });

  if (setup.isLoading)
    return (
      <div className="auth-scene__wait" role="status">
        Asking the hub…
      </div>
    );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.forgotPassword({ identifier: identifier.trim() });
      setSent(true);
    } catch (err) {
      setError(formErrorText(err));
    }
    setBusy(false);
  }

  return (
    <AuthFrame {...FORGOT_COPY}>
      <section className="card login" aria-labelledby="forgot-title">
        <h1 id="forgot-title">Forgot your password?</h1>
        {setup.isError ? (
          <>
            <FormError message={formErrorText(setup.error)} />
            <button type="button" onClick={() => void setup.refetch()}>
              Try again
            </button>
          </>
        ) : !setup.data?.recovery ? (
          <p>{FORGOT_NO_MAIL}</p>
        ) : sent ? (
          <>
            <p className="notice notice--ok" role="status">
              {FORGOT_SENT}
            </p>
            <p className="muted small">
              It works once and lasts 1 hour. Check your spam folder too. No email on your account?
              Ask the hub’s owner.
            </p>
          </>
        ) : (
          <form aria-label="Send a reset link" onSubmit={(e) => void onSubmit(e)}>
            <label className="field">
              <span>Username or email</span>
              <input
                ref={inputRef}
                name="identifier"
                autoComplete="username"
                required
                maxLength={254}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
            </label>
            <FormError message={error} />
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send link'}
            </button>
          </form>
        )}
        <p className="muted small">
          <Link to="/login">Back to sign in</Link>
        </p>
      </section>
    </AuthFrame>
  );
}
