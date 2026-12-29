import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth, useServices } from '../../app/hooks';
import { formErrorText } from '../../lib/formErrors';
import { dismissEmailNote, emailNoteDismissed } from '../../lib/emailNote';

/**
 * Shown while an address waits for its link (ADR-0019). It never blocks anything and can be put
 * away for this browser session.
 */
export function PendingEmail({ title = 'Confirm your email' }: { title?: string }) {
  const { api, auth } = useServices();
  const { user } = useAuth();
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const pending = user?.pendingEmail;

  // The link is often opened in another tab: ask again on coming back.
  useEffect(() => {
    if (!pending) return;
    const back = () => {
      if (document.visibilityState === 'visible') void auth.refreshUser();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [pending, auth]);

  if (!pending || gone || emailNoteDismissed(user.id)) return null;

  async function resend() {
    setBusy(true);
    setSaid('');
    try {
      await api.resendEmailVerification();
      setSaid('Sent again.');
    } catch (e) {
      setSaid(formErrorText(e));
    }
    setBusy(false);
  }

  return (
    <section className="email-note" aria-label={title}>
      <p className="email-note__text">
        <strong>{title}.</strong> Open the link we sent to <span>{pending}</span>.
      </p>
      <p className="email-note__said small" role="status">
        {said}
      </p>
      <div className="email-note__actions">
        <button type="button" disabled={busy} onClick={() => void resend()}>
          Send again
        </button>
        <Link className="btn" to="/account#email">
          Change email
        </Link>
        <button
          type="button"
          className="linklike"
          onClick={() => {
            dismissEmailNote(user.id);
            setGone(true);
          }}
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
