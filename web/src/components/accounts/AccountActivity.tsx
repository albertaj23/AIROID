import type { AccountEvent, AccountEventType } from '@nexus/contracts';
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { absoluteTime } from '../../lib/format';
import { formErrorText } from '../../lib/formErrors';
import { EmptyState, InlineError, LoadingSkeleton } from '../states';

const EVENT_TEXT: Record<AccountEventType, string> = {
  'account.created': 'Account created',
  'account.invited': 'Invitation made',
  'account.joined': 'Joined',
  'account.disabled': 'Disabled',
  'account.enabled': 'Enabled',
  'account.deleted': 'Deleted',
  'account.role_changed': 'Role changed',
  'account.email_changed': 'Email changed',
  'invitation.resent': 'Invitation resent',
  'invitation.revoked': 'Invitation revoked',
  'mail.failed': 'Email could not be sent',
  'password.reset_requested': 'Password reset requested',
  'password.reset': 'Password reset',
  'password.changed': 'Password changed',
  'google.linked': 'Google account linked',
  'google.unlinked': 'Google account unlinked',
  'account.email_verified': 'Email verified',
  'network.activity_access_changed': 'Who can see activity changed',
};

/** The hub's account log (admins only), newest first. `names` resolves who did it. */
export function AccountActivity({ names }: { names: Record<string, string> }) {
  const { api } = useServices();
  const events = useQuery({
    queryKey: queryKeys.accountEvents,
    queryFn: ({ signal }) => api.listAccountEvents({ limit: 30 }, { signal }),
  });
  const items: AccountEvent[] = events.data?.items ?? [];
  return (
    <section className="panel account-activity" aria-labelledby="activity-title">
      <h2 id="activity-title">Account activity</h2>
      {events.isPending ? (
        <LoadingSkeleton label="Loading account activity…" rows={3} />
      ) : events.isError ? (
        <InlineError message={formErrorText(events.error)} onRetry={() => void events.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState>Nothing has happened to any account yet.</EmptyState>
      ) : (
        <ul className="rows" aria-label="Account activity">
          {items.map((e) => (
            <li key={e.id} className="account-activity__item">
              <span>
                <strong>{e.username}</strong>: {EVENT_TEXT[e.type] ?? e.type}
                {e.actorId && ` by ${names[e.actorId] ?? 'a deleted account'}`}
              </span>
              <time className="muted small" dateTime={e.timestamp}>
                {absoluteTime(e.timestamp)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
