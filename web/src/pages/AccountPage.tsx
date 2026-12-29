import type { SessionSummary } from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useAuth, useServices } from '../app/hooks';
import { DeleteAccount } from '../components/accounts/DeleteAccount';
import { EmailRow } from '../components/accounts/EmailRow';
import { GooglePanel } from '../components/accounts/GooglePanel';
import { queryKeys } from '../app/services';
import { PASSWORDS_DIFFER, PasswordFields } from '../components/PasswordFields';
import { absoluteTime, relativeTime } from '../lib/format';
import { ROLE_TEXT } from '../lib/accounts';
import { formErrorText } from '../lib/formErrors';
import { FormError } from '../components/FormError';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { BrowserGlyph, InlineError, LoadingSkeleton, PhoneGlyph } from '../components/states';
import '../styles/pages-b.css';
import type { ReactNode } from 'react';

export const PASSWORD_CHANGED =
  'Password changed. Your other sessions were signed out; this browser stays signed in.';

function ChangePasswordForm() {
  const { api } = useServices();
  const qc = useQueryClient();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const m = useMutation({
    mutationFn: () => api.changePassword({ currentPassword: current, newPassword: next }),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
      void qc.invalidateQueries({ queryKey: queryKeys.sessions });
    },
    onError: () => setCurrent(''),
  });
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    m.reset();
    if (next !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    m.mutate();
  }
  return (
    <form className="panel form" aria-labelledby="pw-title" onSubmit={onSubmit}>
      <h2 id="pw-title">Change password</h2>
      <label className="field">
        <span>Current password</span>
        <input
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </label>
      <PasswordFields
        label="New password"
        password={next}
        confirm={confirm}
        onPassword={setNext}
        onConfirm={setConfirm}
        hint="Changing it signs out your other browsers and phones."
      />
      {mismatch && <FormError message={PASSWORDS_DIFFER} />}
      {m.error && <FormError message={formErrorText(m.error)} />}
      {m.isSuccess && (
        <p className="notice notice--ok" role="status">
          {PASSWORD_CHANGED}
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={m.isPending}>
        {m.isPending ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}

function sessionKind(s: SessionSummary): string {
  return s.clientType === 'android' ? 'Android app' : 'Web browser';
}

function Sessions({ footer }: { footer?: ReactNode }) {
  const { api, now, toasts } = useServices();
  const qc = useQueryClient();
  const sessions = useQuery({
    queryKey: queryKeys.sessions,
    queryFn: ({ signal }) => api.listSessions({ signal }),
  });
  const [confirmingOthers, setConfirmingOthers] = useState(false);
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSession(id),
    onSuccess: () => {
      toasts.push('success', 'That session was signed out.');
      void qc.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.revokeOtherSessions(),
    onSuccess: (r) => {
      toasts.push(
        'success',
        r.revoked === 1 ? 'Signed out 1 other session.' : `Signed out ${r.revoked} other sessions.`,
      );
      setConfirmingOthers(false);
      void qc.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
  const items = sessions.data?.items ?? [];
  const others = items.filter((s) => !s.current).length;
  const t = now();

  return (
    <div className="stack">
      <section className="panel" aria-labelledby="sessions-title">
        <div className="page-head">
          <h2 id="sessions-title">Signed-in sessions</h2>
        </div>
        {revoke.error && <FormError message={formErrorText(revoke.error)} />}
        {sessions.isPending ? (
          <LoadingSkeleton label="Loading sessions…" rows={2} />
        ) : sessions.isError ? (
          <InlineError
            message={formErrorText(sessions.error)}
            onRetry={() => void sessions.refetch()}
          />
        ) : items.length === 0 ? (
          <p className="empty">No active sessions.</p>
        ) : (
          <ul className="rows" aria-label="Sessions">
            {items.map((s) => (
              <li
                key={s.id}
                className="row"
                aria-label={`${sessionKind(s)}${s.current ? ' (this browser)' : ''}`}
              >
                <span className="session-icon">
                  {s.clientType === 'android' ? <PhoneGlyph /> : <BrowserGlyph />}
                </span>
                <div className="row__main">
                  <strong>{sessionKind(s)}</strong>{' '}
                  {s.current && <span className="badge badge--current">This browser</span>}
                  <dl className="facts small">
                    <div>
                      <dt>Signed in</dt>
                      <dd title={absoluteTime(s.createdAt)}>{relativeTime(s.createdAt, t)}</dd>
                    </div>
                    <div>
                      <dt>Last seen</dt>
                      <dd title={absoluteTime(s.lastSeenAt)}>{relativeTime(s.lastSeenAt, t)}</dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd title={absoluteTime(s.expiresAt)}>{relativeTime(s.expiresAt, t)}</dd>
                    </div>
                  </dl>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    aria-label={`Sign out ${sessionKind(s)} session`}
                    disabled={revoke.isPending}
                    onClick={() => {
                      revokeOthers.reset();
                      revoke.mutate(s.id);
                    }}
                  >
                    Sign out
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel danger-zone" aria-labelledby="danger-title">
        <h2 id="danger-title">Danger zone</h2>
        <p className="muted small">These end sessions at once. You can sign in again any time.</p>
        <div className="actions">
          <button
            type="button"
            className="btn-danger"
            onClick={() => {
              revoke.reset();
              revokeOthers.reset();
              setConfirmingOthers(true);
            }}
            disabled={revokeOthers.isPending || others === 0}
          >
            {revokeOthers.isPending ? 'Signing out…' : 'Sign out all other sessions'}
          </button>
          {footer}
        </div>
        {confirmingOthers && (
          <ConfirmDialog
            title="Sign out all other sessions?"
            confirmLabel="Slide to sign out other sessions"
            icon="logout"
            busyLabel="Signing out…"
            successLabel="Signed out"
            busy={revokeOthers.isPending}
            error={revokeOthers.error ? formErrorText(revokeOthers.error) : undefined}
            onConfirm={() => revokeOthers.mutateAsync()}
            onCancel={() => setConfirmingOthers(false)}
          >
            <p>
              Every other browser and phone is signed out at once. This browser stays signed in.
            </p>
          </ConfirmDialog>
        )}
      </section>
    </div>
  );
}

/** Your account (ADR-0008): who you are, password, sessions, sign out. */
export function AccountPage() {
  const { auth } = useServices();
  const { user } = useAuth();
  return (
    <section className="page-b page-account" aria-labelledby="account-title">
      <div className="page-head">
        <h1 id="account-title">Your account</h1>
      </div>
      {user && (
        <dl className="panel kv account-facts">
          <div>
            <dt>Username</dt>
            <dd>{user.username}</dd>
          </div>
          <EmailRow user={user} />
          <div>
            <dt>Role</dt>
            <dd>{ROLE_TEXT[user.role]}</dd>
          </div>
        </dl>
      )}
      <div className="two-col">
        <div className="stack">
          <ChangePasswordForm />
          <GooglePanel />
        </div>
        <div className="stack">
          <Sessions
            footer={
              <button type="button" className="btn-danger" onClick={() => void auth.logout()}>
                Sign out of this browser
              </button>
            }
          />
          <DeleteAccount />
        </div>
      </div>
    </section>
  );
}
