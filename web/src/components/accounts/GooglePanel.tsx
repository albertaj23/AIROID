import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { canLinkGoogle, localhostUrl, pageOrigin } from '../../lib/google';
import { formErrorText } from '../../lib/formErrors';
import { FormError } from '../FormError';

/** Account › Google sign-in (ADR-0014). Hidden on a hub without Google. */
export function GooglePanel() {
  const { api, toasts } = useServices();
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api.getMe({ signal }),
  });
  const setup = useQuery({
    queryKey: queryKeys.setup,
    queryFn: ({ signal }) => api.getSetupStatus({ signal }),
  });
  const [password, setPassword] = useState('');
  const link = useMutation({
    // R-1 (threat model): the hub asks for the password before it starts the Google redirect.
    mutationFn: (currentPassword?: string) =>
      api.linkGoogle(currentPassword === undefined ? {} : { currentPassword }),
    onSuccess: (r) => {
      setPassword('');
      if (r.authorizationUrl) pageOrigin.assign(r.authorizationUrl);
      else void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: () => setPassword(''),
  });
  const unlink = useMutation({
    mutationFn: () => api.unlinkGoogle(),
    onSuccess: () => {
      toasts.push('success', 'Google account unlinked.');
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
  });

  const google = me.data?.google;
  if (!google || (!google.configured && !google.linked)) return null;
  const error = link.error ?? unlink.error;
  const web = setup.data?.google?.web === true;
  // A hosted hub takes the Google trip from any address.
  const canLink = setup.data?.hosted === true || canLinkGoogle();
  // Hubs before contract 2.1.0 do not say; they also do not ask.
  const needsPassword = google.hasPassword !== false;
  function onLink(e: FormEvent) {
    e.preventDefault();
    unlink.reset();
    link.mutate(needsPassword ? password : undefined);
  }

  return (
    <section className="panel google-panel" aria-labelledby="google-title">
      <h2 id="google-title">Google sign-in</h2>
      <p>
        <span className={google.linked ? 'badge badge--succeeded' : 'badge'}>
          {google.linked ? 'Linked' : 'Not linked'}
        </span>
        {google.linked && google.email && <span className="muted"> to {google.email}</span>}
      </p>
      {error && <FormError message={formErrorText(error)} />}
      {google.linked ? (
        <button
          type="button"
          disabled={unlink.isPending}
          onClick={() => {
            link.reset();
            unlink.mutate();
          }}
        >
          Unlink Google account
        </button>
      ) : web && canLink ? (
        <form className="form" aria-label="Link Google account" onSubmit={onLink}>
          <p className="muted small">
            Link the Google account with the same email as this account to sign in with it.
          </p>
          {needsPassword && (
            <label className="field">
              <span>Current password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
          <button type="submit" disabled={link.isPending}>
            Link Google account
          </button>
        </form>
      ) : (
        <p className="muted small">
          {web
            ? `To link a Google account, open the hub on its own computer at ${localhostUrl()}. You can also link it in the Android app.`
            : 'To link a Google account, use the Android app.'}
        </p>
      )}
    </section>
  );
}
