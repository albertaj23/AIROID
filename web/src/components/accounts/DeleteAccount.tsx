import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { formErrorText } from '../../lib/formErrors';
import { ConfirmDialog } from '../ConfirmDialog';

export const DELETE_NEEDS_PASSWORD = 'Enter your password to delete your account.';

/**
 * Account › Delete my account (ADR-0019). The hub checks the password again. A browser has no way
 * to hand the hub a fresh Google sign-in here, so a Google-only account adds a password first.
 */
export function DeleteAccount() {
  const { api, auth } = useServices();
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api.getMe({ signal }),
  });
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const googleOnly = me.data?.google?.hasPassword === false;

  function close() {
    setOpen(false);
    setPassword('');
    setError(undefined);
  }

  // Rejecting leaves the slider ready for another try, with the hub's words above it.
  async function remove() {
    if (!password) {
      setError(DELETE_NEEDS_PASSWORD);
      throw new Error(DELETE_NEEDS_PASSWORD);
    }
    setBusy(true);
    setError(undefined);
    try {
      await api.deleteAccount({ currentPassword: password });
    } catch (e) {
      setError(formErrorText(e));
      setBusy(false);
      throw e;
    }
    auth.accountDeleted();
  }

  return (
    <section className="panel danger-zone" aria-labelledby="delete-title">
      <h2 id="delete-title">Delete my account</h2>
      <p className="muted small">Removes your account for good. This cannot be undone.</p>
      {googleOnly ? (
        <p className="small">
          You sign in with Google only. To delete the account, first{' '}
          <Link to="/forgot">set a password by email</Link>, then come back here.
        </p>
      ) : (
        <button type="button" className="btn-danger" onClick={() => setOpen(true)}>
          Delete my account…
        </button>
      )}
      {open && (
        <ConfirmDialog
          title="Delete your account?"
          confirmLabel="Slide to delete my account"
          busyLabel="Deleting…"
          successLabel="Deleted"
          busy={busy}
          error={error}
          onConfirm={remove}
          onCancel={close}
        >
          <ul className="delete-facts">
            <li>You are signed out on every browser and phone.</li>
            <li>You leave every network. Their devices stay for the other people.</li>
            <li>
              Activity already recorded can still show your username until it expires. It cannot be
              undone.
            </li>
          </ul>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              maxLength={256}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        </ConfirmDialog>
      )}
    </section>
  );
}
