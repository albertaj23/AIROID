// One network (ADR-0016): what a member sees (leave), and what an admin of it can do. The hub
// decides every one of these; a refusal is shown in its own words.
import type { MyNetwork, NetworkMember, IssuedJoinCode } from '@nexus/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { errorMessage } from '../api/errors';
import { useAuth, useCanManage, useMemberships, useServices } from '../app/hooks';
import { queryKeys } from '../app/services';
import { WhoCanSeeSetting } from '../components/activity/WhoCanSeeSetting';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormError } from '../components/FormError';
import { CodeDialog, IssuedCode } from '../components/networks/IssuedCode';
import { InlineError, LoadingSkeleton } from '../components/states';
import { absoluteTime } from '../lib/format';
import { formErrorText } from '../lib/formErrors';
import '../styles/networks.css';

/** Requests to join do not announce themselves, so the page asks again now and then. */
export const MEMBERS_REFRESH_MS = 5000;
export const REMOVE_CANCELS_CODE = 'This also cancels the current join code, which they may know.';

/** The last answer about `key`, while a newer one is on its way. */
function useLastKnown<T>(key: string, value: T | undefined): T | undefined {
  const [last, setLast] = useState<{ key: string; value: T } | undefined>(undefined);
  if (value !== undefined && (last?.key !== key || last.value !== value)) setLast({ key, value });
  return value ?? (last?.key === key ? last.value : undefined);
}

export function NetworkPage() {
  const { id = '' } = useParams();
  const list = useMemberships();
  const membership = list?.find((n) => n.id === id);
  const admin = useCanManage(id);
  const { api } = useServices();
  const networks = useQuery({
    queryKey: queryKeys.networks,
    queryFn: ({ signal }) => api.listNetworks({ signal }),
    enabled: membership !== undefined,
  });
  // Saving "who can see activity" empties every cache (`access.changed`); the panels stay put
  // while the answer is asked again, so the page does not jump under the admin's hand.
  const network = useLastKnown(
    id,
    networks.data?.items.find((n) => n.id === id),
  );
  if (!membership) {
    return list ? (
      <div className="empty">
        <h1>Not one of your networks</h1>
        <p>
          <Link to="/networks">Your networks</Link>
        </p>
      </div>
    ) : (
      <p role="status">Loading…</p>
    );
  }
  return (
    <section className="page-b page-network" aria-labelledby="network-title">
      <p className="crumb">
        <Link to="/networks">Networks</Link> /
      </p>
      <div className="page-head">
        <h1 id="network-title" className="netname">
          {membership.name}
        </h1>
        <span className="muted">
          {membership.status === 'pending'
            ? 'Waiting for approval'
            : admin
              ? 'You are an admin'
              : 'You are a member'}
        </span>
      </div>
      {networks.isError && !networks.data && (
        <InlineError
          message={errorMessage(networks.error)}
          onRetry={() => void networks.refetch()}
        />
      )}
      {admin ? (
        network ? (
          <div className="netgrid">
            <Members network={network} />
            <div className="netgrid__side">
              <JoinCodePanel network={network} />
              <Settings key={network.id} network={network} />
              <Leave networkId={id} name={network.name} />
              <DeleteNetwork network={network} />
            </div>
          </div>
        ) : (
          <LoadingSkeleton label="Loading the network" />
        )
      ) : (
        <Leave networkId={id} name={membership.name} pending={membership.status === 'pending'} />
      )}
    </section>
  );
}

function Members({ network }: { network: MyNetwork }) {
  const { api, auth } = useServices();
  const { user } = useAuth();
  const q = useQuery({
    queryKey: queryKeys.networkMembers(network.id),
    queryFn: ({ signal }) => api.listNetworkMembers(network.id, { signal }),
    refetchInterval: MEMBERS_REFRESH_MS,
  });
  const [removing, setRemoving] = useState<NetworkMember | null>(null);
  const after = async () => {
    await Promise.all([q.refetch(), auth.refreshUser()]);
  };
  const change = useMutation({
    mutationFn: (v: { userId: string; body: { role?: 'admin' | 'member'; status?: 'active' } }) =>
      api.updateNetworkMember(network.id, v.userId, v.body),
    onSuccess: after,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api.removeNetworkMember(network.id, userId),
    onSuccess: async () => {
      setRemoving(null);
      await after();
    },
  });
  const items = q.data?.items ?? [];
  const pending = items.filter((m) => m.status === 'pending');
  const active = items.filter((m) => m.status === 'active');
  const ask = (m: NetworkMember) => {
    remove.reset();
    change.reset();
    setRemoving(m);
  };

  return (
    <div className="netgrid__main">
      {pending.length > 0 && (
        <section className="panel" aria-labelledby="pending-title">
          <h2 id="pending-title">Waiting to join ({pending.length})</h2>
          <ul className="people">
            {pending.map((m) => (
              <li key={m.userId}>
                <span className="netname">{m.username}</span>
                <span className="people__actions">
                  <button
                    type="button"
                    className="btn-primary"
                    aria-label={`Approve ${m.username}`}
                    disabled={change.isPending}
                    onClick={() => change.mutate({ userId: m.userId, body: { status: 'active' } })}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    aria-label={`Turn down ${m.username}`}
                    onClick={() => ask(m)}
                  >
                    Turn down
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel" aria-labelledby="members-title">
        <h2 id="members-title">People</h2>
        {q.isPending && <p role="status">Loading people…</p>}
        {q.isError && !q.data && (
          <InlineError message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        )}
        {change.error && <FormError message={errorMessage(change.error)} />}
        <ul className="people">
          {active.map((m) => (
            <li key={m.userId}>
              <span className="people__who">
                <span className="netname">{m.username}</span>
                <span className="muted small">
                  {m.role === 'admin' ? 'Admin' : 'Member'}
                  {m.userId === user?.id && ' · you'}
                </span>
              </span>
              <span className="people__actions">
                <button
                  type="button"
                  aria-label={
                    m.role === 'admin'
                      ? `Make ${m.username} a member`
                      : `Make ${m.username} an admin`
                  }
                  disabled={change.isPending}
                  onClick={() =>
                    change.mutate({
                      userId: m.userId,
                      body: { role: m.role === 'admin' ? 'member' : 'admin' },
                    })
                  }
                >
                  {m.role === 'admin' ? 'Make member' : 'Make admin'}
                </button>
                {m.userId !== user?.id && (
                  <button type="button" aria-label={`Remove ${m.username}`} onClick={() => ask(m)}>
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <WhoCanSeeSetting network={network} />
      {removing && (
        <ConfirmDialog
          title={
            removing.status === 'pending'
              ? `Turn down ${removing.username}?`
              : `Remove ${removing.username}?`
          }
          confirmLabel={removing.status === 'pending' ? 'Slide to turn down' : 'Slide to remove'}
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutateAsync(removing.userId)}
          onCancel={() => setRemoving(null)}
        >
          <p>
            {removing.status === 'pending'
              ? 'Their request is deleted.'
              : 'They lose this network’s devices at once.'}{' '}
            {REMOVE_CANCELS_CODE}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The code itself lives in this component's state: not in any cache, gone when closed. */
function JoinCodePanel({ network }: { network: MyNetwork }) {
  const { api } = useServices();
  const q = useQuery({
    queryKey: queryKeys.joinCode(network.id),
    queryFn: ({ signal }) => api.getJoinCode(network.id, { signal }),
    refetchInterval: MEMBERS_REFRESH_MS,
  });
  const [issued, setIssued] = useState<IssuedJoinCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = q.data?.joinCode;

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

  return (
    <section className="panel" aria-labelledby="code-title">
      <h2 id="code-title">Join code</h2>
      {current ? (
        <p>
          A code is active: {current.usesLeft} of {current.maxUses} uses left, until{' '}
          {absoluteTime(current.expiresAt)}.
        </p>
      ) : (
        <p className="muted">{q.isPending ? 'Loading…' : 'No code is active.'}</p>
      )}
      <FormError message={error} />
      <div className="actions">
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void run(async () => setIssued(await api.createJoinCode(network.id, {})))}
        >
          {current ? 'Make a new code' : 'Make a join code'}
        </button>
        {current && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => api.revokeJoinCode(network.id))}
          >
            Revoke
          </button>
        )}
      </div>
      {current && <p className="muted small">Making a new code cancels this one.</p>}
      {issued && (
        <CodeDialog title={`Join code for ${network.name}`} onClose={() => setIssued(null)}>
          <IssuedCode
            code={issued.code}
            what="join code"
            maxUses={issued.maxUses}
            expiresAt={issued.expiresAt}
          />
        </CodeDialog>
      )}
    </section>
  );
}

function Settings({ network }: { network: MyNetwork }) {
  const { api, auth, toasts } = useServices();
  const [name, setName] = useState(network.name);
  const [approve, setApprove] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const networks = useQuery({
    queryKey: queryKeys.networks,
    queryFn: ({ signal }) => api.listNetworks({ signal }),
  });

  async function save(body: { name?: string; approveJoins?: boolean }, done: string) {
    setError(null);
    try {
      await api.updateNetwork(network.id, body);
      await Promise.all([networks.refetch(), auth.refreshUser()]);
      toasts.push('success', done);
    } catch (e) {
      setError(formErrorText(e));
    } finally {
      setApprove(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="settings-title">
      <h2 id="settings-title">Settings</h2>
      <form
        className="netform"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (name.trim()) void save({ name: name.trim() }, 'Network renamed.');
        }}
      >
        <label className="field">
          <span>Network name</span>
          <input
            required
            maxLength={64}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button type="submit" disabled={!name.trim() || name.trim() === network.name}>
          Rename
        </button>
      </form>
      <label className="check">
        <input
          type="checkbox"
          checked={approve ?? network.approveJoins}
          disabled={approve !== null}
          onChange={(e) => {
            setApprove(e.target.checked);
            void save(
              { approveJoins: e.target.checked },
              e.target.checked ? 'New people now wait for approval.' : 'New people join at once.',
            );
          }}
        />
        <span>Approve new people before they are in</span>
      </label>
      <FormError message={error} />
    </section>
  );
}

function Leave({
  networkId,
  name,
  pending = false,
}: {
  networkId: string;
  name: string;
  pending?: boolean;
}) {
  const { api, auth, memberships, toasts } = useServices();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const leave = useMutation({
    mutationFn: () =>
      memberships.expectLoss(networkId, () => api.removeNetworkMember(networkId, user!.id)),
    onSuccess: async () => {
      await auth.refreshUser();
      toasts.push('info', pending ? `Request to join ${name} withdrawn.` : `You left ${name}.`);
      void navigate('/networks', { replace: true });
    },
  });
  return (
    <section className="panel" aria-labelledby="leave-title">
      <h2 id="leave-title">{pending ? 'Your request' : 'Leave'}</h2>
      <p className="muted">
        {pending
          ? 'An admin has not answered yet.'
          : 'You stop seeing this network’s devices. To come back you need a new join code.'}
      </p>
      <button
        type="button"
        onClick={() => {
          leave.reset();
          setOpen(true);
        }}
      >
        {pending ? 'Withdraw request' : 'Leave this network'}
      </button>
      {open && (
        <ConfirmDialog
          title={pending ? 'Withdraw your request?' : `Leave ${name}?`}
          confirmLabel={pending ? 'Slide to withdraw' : 'Slide to leave'}
          busy={leave.isPending}
          error={leave.error ? errorMessage(leave.error) : undefined}
          onConfirm={() => leave.mutateAsync()}
          onCancel={() => setOpen(false)}
        >
          <p>{pending ? 'The admins no longer see it.' : 'This takes effect at once.'}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function DeleteNetwork({ network }: { network: MyNetwork }) {
  const { api, auth, memberships, toasts } = useServices();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () =>
      memberships.expectLoss(network.id, () =>
        api.deleteNetwork(network.id, { name: typed.trim() }),
      ),
    onSuccess: async () => {
      await auth.refreshUser();
      toasts.push('success', `${network.name} was deleted.`);
      void navigate('/networks', { replace: true });
    },
  });
  return (
    <section className="panel danger-zone" aria-labelledby="delete-title">
      <h2 id="delete-title">Delete this network</h2>
      <p className="muted">
        Its groups, user groups and history go with it. Remove its devices first.
      </p>
      <form
        className="netform"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim() === network.name) {
            remove.reset();
            setOpen(true);
          }
        }}
      >
        <label className="field">
          <span>Type the network’s name to delete it</span>
          <input autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <button type="submit" disabled={typed.trim() !== network.name}>
          Delete network
        </button>
      </form>
      {open && (
        <ConfirmDialog
          title={`Delete ${network.name}?`}
          confirmLabel="Slide to delete network"
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutateAsync()}
          onCancel={() => setOpen(false)}
        >
          <p>This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
