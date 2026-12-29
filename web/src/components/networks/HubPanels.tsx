// The hub owner's side of networks (Users page): hub codes, and the list of networks. Names and
// counts only: the hub never gives the owner the devices of a network they are not in.
import type { IssuedHubCode, User } from '@nexus/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { errorMessage } from '../../api/errors';
import { absoluteTime } from '../../lib/format';
import { formErrorText } from '../../lib/formErrors';
import { FormError } from '../FormError';
import { InlineError } from '../states';
import { CodeDialog, IssuedCode } from './IssuedCode';
import '../../styles/networks.css';

export const OWNER_SEES =
  'You see names and counts only, not the devices of networks you are not in. Whoever runs this computer can still read its stored data.';

export function HubCodesPanel() {
  const { api } = useServices();
  const q = useQuery({
    queryKey: queryKeys.hubCodes,
    queryFn: ({ signal }) => api.listHubCodes({ signal }),
  });
  const [issued, setIssued] = useState<IssuedHubCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await action();
      await q.refetch();
    } catch (e) {
      setError(formErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  const items = q.data?.items ?? [];
  return (
    <section className="panel" aria-labelledby="hubcodes-title">
      <h2 id="hubcodes-title">Hub codes</h2>
      <p className="muted small">A hub code lets one person create one network of their own.</p>
      <button
        type="button"
        className="btn-primary"
        disabled={busy}
        onClick={() => void run(async () => setIssued(await api.createHubCode()))}
      >
        Make a hub code
      </button>
      <FormError message={error} />
      {q.isError && !q.data && (
        <InlineError message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      )}
      {q.data && items.length === 0 && <p className="muted">No unused codes.</p>}
      <ul className="people">
        {items.map((c) => (
          <li key={c.id}>
            <span className="people__who">
              <span>Unused code</span>
              <span className="muted small">
                made {absoluteTime(c.createdAt)}, ends {absoluteTime(c.expiresAt)}
              </span>
            </span>
            <button
              type="button"
              aria-label={`Revoke the code made ${absoluteTime(c.createdAt)}`}
              disabled={busy}
              onClick={() => void run(() => api.revokeHubCode(c.id))}
            >
              Revoke
            </button>
          </li>
        ))}
      </ul>
      {issued && (
        <CodeDialog title="New hub code" onClose={() => setIssued(null)}>
          <IssuedCode code={issued.code} what="hub code" maxUses={1} expiresAt={issued.expiresAt} />
        </CodeDialog>
      )}
    </section>
  );
}

export function HubNetworksPanel({ users }: { users: readonly User[] }) {
  const { api, auth, toasts } = useServices();
  const q = useQuery({
    queryKey: queryKeys.hubNetworks,
    queryFn: ({ signal }) => api.listHubNetworks({ signal }),
    refetchInterval: 15_000,
  });
  const [error, setError] = useState<string | null>(null);

  async function give(networkId: string, userId: string, username: string, name: string) {
    setError(null);
    try {
      await api.addHubNetworkAdmin(networkId, { userId });
      await Promise.all([q.refetch(), auth.refreshUser()]);
      toasts.push('success', `${username} now runs ${name}.`);
    } catch (e) {
      setError(formErrorText(e));
    }
  }

  return (
    <section className="panel" aria-labelledby="hubnets-title">
      <h2 id="hubnets-title">Networks on this hub</h2>
      <p className="muted small">{OWNER_SEES}</p>
      <FormError message={error} />
      {q.isError && !q.data && (
        <InlineError message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      )}
      <ul className="people">
        {(q.data?.items ?? []).map((n) => {
          const stranded = !n.admins.some((a) => !a.disabled);
          return (
            <li key={n.id}>
              <span className="people__who">
                <span className="netname">{n.name}</span>
                <span className="muted small">
                  {n.memberCount === 1 ? '1 person' : `${n.memberCount} people`},{' '}
                  {n.deviceCount === 1 ? '1 device' : `${n.deviceCount} devices`}
                  {n.admins.length > 0 &&
                    `. Run by ${n.admins
                      .map((a) => (a.disabled ? `${a.username} (disabled)` : a.username))
                      .join(', ')}`}
                </span>
              </span>
              {stranded && (
                <label className="field">
                  <span>Give this network an admin</span>
                  <select
                    aria-label={`Give ${n.name} an admin`}
                    value=""
                    onChange={(e) => {
                      const u = users.find((x) => x.id === e.target.value);
                      if (u) void give(n.id, u.id, u.username, n.name);
                    }}
                  >
                    <option value="" disabled>
                      Choose an account
                    </option>
                    {users
                      .filter((u) => u.status === 'active')
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.username}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
