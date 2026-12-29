/**
 * /verify/:token (ADR-0019). Nothing happens until the button is pressed, because mail scanners
 * open links. The token stays in the URL and in the request body only.
 */
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { isApiError } from '../api/errors';
import { useAuth, useServices } from '../app/hooks';
import { AuthFrame } from '../components/AuthFrame';
import { VERIFY_COPY } from '../components/auth/copy';
import { useAuthScene, useSceneReport } from '../components/auth/sceneContext';
import { FormError } from '../components/FormError';
import { formErrorText } from '../lib/formErrors';

export const EMAIL_CONFIRMED = 'Your email is confirmed.';
export const VERIFY_GONE = 'This link has expired or was already used.';

type Step = 'ask' | 'done' | 'gone';

export function VerifyEmailPage() {
  const { token = '' } = useParams();
  const { api, auth } = useServices();
  const state = useAuth();
  const scene = useAuthScene();
  const [step, setStep] = useState<Step>('ask');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useSceneReport(busy, error);
  const signedIn = state.status === 'authenticated';

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.verifyEmail({ token });
      await auth.refreshUser();
      void scene.succeed();
      setStep('done');
    } catch (e) {
      if (isApiError(e) && [400, 404, 410].includes(e.status)) setStep('gone');
      else setError(formErrorText(e));
    }
    setBusy(false);
  }

  return (
    <AuthFrame {...VERIFY_COPY}>
      <section className="card login" aria-labelledby="verify-title">
        <h1 id="verify-title">Confirm your email</h1>
        {step === 'ask' && (
          <>
            <p>Press the button to confirm this address for your account.</p>
            <FormError message={error} />
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy ? 'Confirming…' : 'Confirm my email'}
            </button>
          </>
        )}
        {step === 'done' && (
          <p className="notice notice--ok" role="status">
            {EMAIL_CONFIRMED}
          </p>
        )}
        {step === 'gone' && (
          <>
            <p className="error" role="alert">
              {VERIFY_GONE}
            </p>
            <p className="muted small">
              {signedIn
                ? 'If your address is not confirmed yet, send a new link from your account page.'
                : 'If your address is not confirmed yet, sign in to send a new link.'}
            </p>
          </>
        )}
        {step !== 'ask' && (
          <p className="small">
            {signedIn ? (
              <Link to="/account">Go to your account</Link>
            ) : (
              <Link to="/login">Go to sign in</Link>
            )}
          </p>
        )}
      </section>
    </AuthFrame>
  );
}
