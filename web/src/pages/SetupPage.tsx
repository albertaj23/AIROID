import { useId, useRef, useState, type FormEvent } from 'react';
import { isApiError } from '../api/errors';
import { useServices } from '../app/hooks';
import { PASSWORDS_DIFFER, PasswordFields } from '../components/PasswordFields';
import { tidyCode } from '../lib/accounts';
import { formErrorText } from '../lib/formErrors';
import { FormError } from '../components/FormError';
import { AuthFrame } from '../components/AuthFrame';
import { SETUP_COPY } from '../components/auth/copy';
import { SUCCESS_HOLD_MS, useSceneReport } from '../components/auth/sceneContext';
import { useCaretGaze, useIris } from '../components/brand/IrisContext';

/** The Overview's Iris mounts a moment after sign-in; the celebration plays on that one. */
const CELEBRATE_DELAY_MS = 400 + SUCCESS_HOLD_MS;

/**
 * First-run setup (ADR-0008): shown instead of sign-in while the hub has no account. From the
 * hub's own Mac no code is needed; from any other device the hub asks for the one-time code it
 * printed in its terminal (online: the one its owner set, ADR-0018). On success the new admin is signed in.
 */
export function SetupPage({
  codeRequired,
  hosted = false,
}: {
  codeRequired: boolean;
  hosted?: boolean;
}) {
  const { auth } = useServices();
  const codeHelpId = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { celebrate } = useIris();
  const userRef = useRef<HTMLInputElement>(null);
  useCaretGaze(userRef);
  useSceneReport(busy, error);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(PASSWORDS_DIFFER);
      return;
    }
    setBusy(true);
    try {
      await auth.completeSetup(
        username.trim(),
        password,
        codeRequired ? tidyCode(code) : undefined,
      );
      // Once, on success. Signing in swaps this screen for the Overview, so wait for its Iris.
      window.setTimeout(celebrate, CELEBRATE_DELAY_MS);
    } catch (err) {
      if (isApiError(err) && err.code === 'CONFLICT') {
        // Someone finished setup first: sign in instead, with the hub's message.
        await auth.refreshSetup(err.message);
        setBusy(false);
        return;
      }
      setError(formErrorText(err));
      setBusy(false);
    }
  }

  return (
    <AuthFrame {...SETUP_COPY}>
      <form className="card login" onSubmit={(e) => void onSubmit(e)} aria-labelledby="setup-title">
        <h1 id="setup-title">Create your admin account</h1>
        <p className="muted">
          This hub has no accounts yet. The account you create now is its administrator: it can
          invite other people and manage their accounts.
        </p>
        {codeRequired && (
          <>
            <label className="field">
              <span>Setup code</span>
              <input
                name="setupCode"
                required
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={16}
                className="mono"
                aria-describedby={codeHelpId}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <small id={codeHelpId} className="field__hint muted small">
              {hosted
                ? 'The setup code is the NEXUS_SETUP_CODE that was set where this hub is hosted.'
                : 'The setup code is printed in the hub’s terminal (the window where the hub is running). It looks like ABCDE-12345.'}
            </small>
          </>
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
        <PasswordFields
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
        />
        <FormError message={error} />
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Creating account…' : 'Create admin account'}
        </button>
      </form>
    </AuthFrame>
  );
}
