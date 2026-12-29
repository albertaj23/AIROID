import type { User } from '@nexus/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { emailSent, restoreEmailNote } from '../../lib/emailNote';
import { formErrorText } from '../../lib/formErrors';
import { FormError } from '../FormError';

export const NO_MAIL_HERE = 'This hub cannot send email, so an address cannot be confirmed here.';

/** Account › Email: the confirmed address, the one still waiting, and a form to set or change it. */
export function EmailRow({ user }: { user: User }) {
  const { api, auth } = useServices();
  const qc = useQueryClient();
  const { hash } = useLocation();
  const setup = useQuery({
    queryKey: queryKeys.setup,
    queryFn: ({ signal }) => api.getSetupStatus({ signal }),
  });
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api.getMe({ signal }),
  });
  // `#email` is the banner's "Change email".
  const [open, setOpen] = useState(hash === '#email');
  const [seenHash, setSeenHash] = useState(hash);
  if (seenHash !== hash) {
    setSeenHash(hash);
    if (hash === '#email') setOpen(true);
  }
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const canSend = setup.data?.recovery === true;
  // The hub refuses to set or change an address on an account without a password.
  const noPassword = me.data?.google?.hasPassword === false;
  const shown = open && canSend && !noPassword;
  useEffect(() => {
    if (shown) input.current?.focus();
  }, [shown]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const to = email.trim();
    try {
      await api.setEmail({ email: to, currentPassword: password });
      restoreEmailNote();
      setSentTo(to);
      setOpen(false);
      setEmail('');
      await auth.refreshUser();
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    } catch (err) {
      setError(formErrorText(err));
    }
    setPassword('');
    setBusy(false);
  }

  const verb = user.email || user.pendingEmail ? 'Change email' : 'Add email';
  return (
    <div id="email" className="email-row">
      <dt>Email</dt>
      <dd>
        <span className="email-row__value">{user.email ?? 'Not set'}</span>
        {user.pendingEmail && (
          <span className="email-row__pending muted small">
            Waiting for confirmation: {user.pendingEmail}
          </span>
        )}
        {canSend && noPassword && (
          <span className="muted small">
            To change your email, first <Link to="/forgot">set a password by email</Link>.
          </span>
        )}
        {canSend && !noPassword && !open && (
          <button type="button" onClick={() => setOpen(true)}>
            {verb}
          </button>
        )}
        {setup.data && !canSend && <span className="muted small">{NO_MAIL_HERE}</span>}
        {sentTo && (
          <span className="notice notice--ok" role="status">
            {emailSent(sentTo)}
          </span>
        )}
        {shown && (
          <form className="form email-row__form" aria-label={verb} onSubmit={onSubmit}>
            <label className="field">
              <span>New email</span>
              <input
                ref={input}
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Your password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <FormError message={error} />
            <div className="actions">
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? 'Sending…' : 'Send link'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setError(null);
                  setPassword('');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </dd>
    </div>
  );
}
