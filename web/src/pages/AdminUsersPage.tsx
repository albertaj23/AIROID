import { FormError } from '../components/FormError';
import { EmptyState, InlineError, LoadingSkeleton } from '../components/states';
import '../styles/pages-b.css';
import '../styles/accounts.css';
import type { AccountLink, MailStatus, Role, User, UserGroup, UserStatus } from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAuth, useCanManageAny, useServices } from '../app/hooks';
import { HubCodesPanel, HubNetworksPanel } from '../components/networks/HubPanels';
import { NetworkField } from '../components/networks/NetworkField';
import { CHOOSE_NETWORK, useCreateTarget } from '../components/networks/createTarget';
import { queryKeys } from '../app/services';
import { AccountActivity } from '../components/accounts/AccountActivity';
import { ShareLinkDialog, type SharedLink } from '../components/accounts/ShareLinkDialog';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PASSWORDS_DIFFER, PasswordFields } from '../components/PasswordFields';
import { useModalFocus } from '../components/useModalFocus';
import { Forbidden } from '../components/Forbidden';
import { absoluteTime } from '../lib/format';
import { useEscape } from '../lib/useEscape';
import { formErrorText, isForbidden } from '../lib/formErrors';
import { ROLE_TEXT } from '../lib/accounts';

export const NO_MAIL_BANNER = 'Email isn’t set up — share invitation links yourself.';

const STATUS_TEXT: Record<UserStatus, string> = {
  invited: 'Invited',
  active: 'Active',
  disabled: 'Disabled',
};
const STATUS_BADGE: Record<UserStatus, string> = {
  invited: 'badge badge--pending',
  active: 'badge badge--succeeded',
  disabled: 'badge badge--failed',
};

type Share = (name: string, kind: SharedLink['kind'], link: AccountLink | undefined) => void;

/** Lists and the account log both change with every account action. */
function useRefreshAccounts() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.users });
    void qc.invalidateQueries({ queryKey: queryKeys.accountEvents });
  };
}

function InviteForm({ share, mail }: { share: Share; mail: MailStatus | undefined }) {
  const { api, toasts } = useServices();
  const refresh = useRefreshAccounts();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const target = useCreateTarget();
  const [asked, setAsked] = useState(false);
  const m = useMutation({
    mutationFn: () =>
      api.createUser({
        username: username.trim(),
        email: email.trim(),
        role,
        ...(target.id ? { networkId: target.id } : {}),
      }),
    onSuccess: (u) => {
      toasts.push(
        'success',
        u.invitation?.link
          ? `Invitation for ${u.username} is ready to share.`
          : `Invitation for ${u.username} is on its way.`,
      );
      share(u.username, 'invite', u.invitation);
      setUsername('');
      setEmail('');
      setRole('member');
      m.reset(); // the response may hold the one-time link; keep no copy
      refresh();
    },
  });
  return (
    <form
      className="panel form"
      aria-labelledby="invite-title"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        setAsked(true);
        if (!target.missing) m.mutate();
      }}
    >
      <h2 id="invite-title">Invite someone</h2>
      <p className="muted small">
        {mail?.transport === 'none'
          ? 'You get a join link to send to them; they choose their own password.'
          : 'They get an email with a join link and choose their own password.'}
      </p>
      <label className="field">
        <span>Username</span>
        <input
          required
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Email</span>
        <input
          type="email"
          required
          maxLength={254}
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Role</span>
        <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
          <option value="member">Member: uses devices, groups and events</option>
          <option value="admin">Admin: also manages accounts and the network they join</option>
        </select>
      </label>
      <NetworkField target={target} />
      {asked && target.missing && <FormError message={CHOOSE_NETWORK} />}
      {m.error && <FormError message={formErrorText(m.error)} />}
      <button type="submit" className="btn-primary" disabled={m.isPending}>
        {m.isPending ? 'Sending…' : 'Send invitation'}
      </button>
    </form>
  );
}

/** Changes a user's email. A pending invitation is sent again, to the new address. */
function EditEmailDialog({
  user,
  share,
  onClose,
}: {
  user: User;
  share: Share;
  onClose: () => void;
}) {
  const { api, toasts } = useServices();
  const refresh = useRefreshAccounts();
  const titleId = useId();
  useEscape(onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLFormElement>(null);
  useModalFocus(boxRef);
  const [email, setEmail] = useState(user.email ?? '');
  const m = useMutation({
    mutationFn: async () => {
      const next = email.trim().toLowerCase();
      if (next === user.email) return undefined;
      await api.updateUser(user.id, { email: next });
      // The hub voids links sent to the old address.
      return user.status === 'invited' ? api.resendInvitation(user.id) : undefined;
    },
    onSuccess: (resent) => {
      toasts.push('success', `Email of ${user.username} saved.`);
      share(user.username, 'invite', resent?.invitation);
      onClose();
    },
    onSettled: refresh,
  });
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <div className="modal-backdrop">
      <form
        ref={boxRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <h2 id={titleId}>Email of {user.username}</h2>
        <div className="modal__body">
          {user.status === 'invited' && (
            <p className="muted small">The invitation is sent again, to the new address.</p>
          )}
          <label className="field">
            <span>Email</span>
            <input
              ref={inputRef}
              type="email"
              required
              maxLength={254}
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        </div>
        {m.error && <FormError message={formErrorText(m.error)} />}
        <div className="modal__actions">
          <button type="button" onClick={onClose} disabled={m.isPending}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={m.isPending}>
            {m.isPending ? 'Saving…' : 'Save email'}
          </button>
        </div>
      </form>
    </div>
  );
}

function InvitationState({ user }: { user: User }) {
  const { now } = useServices();
  const inv = user.invitation;
  if (!inv) return <p className="small">No open invitation link. Send it again.</p>;
  if (Date.parse(inv.expiresAt) <= now())
    return <p className="small error">Invitation expired. Send it again.</p>;
  const until = `Link expires ${absoluteTime(inv.expiresAt)}.`;
  if (inv.delivery === 'failed')
    return (
      <p className="small error">
        The invitation email could not be sent. Check the address or resend.
      </p>
    );
  const text = {
    queued: 'Sending the invitation email…',
    sent: 'Invitation email sent.',
    manual: 'Share the link yourself (resending makes a new one).',
  }[inv.delivery];
  return (
    <p className="muted small">
      {text} {until}
    </p>
  );
}

/** For accounts without an email address, which cannot get a reset link. */
function SetPasswordDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { api, toasts } = useServices();
  const refresh = useRefreshAccounts();
  const titleId = useId();
  useEscape(onClose);
  const boxRef = useRef<HTMLFormElement>(null);
  useModalFocus(boxRef);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [differ, setDiffer] = useState(false);
  const m = useMutation({
    mutationFn: () => api.resetUserPassword(user.id, { newPassword: password }),
    onSuccess: () => {
      toasts.push('success', `New password for ${user.username} saved.`);
      onClose();
    },
    onSettled: refresh,
  });
  useEffect(() => {
    boxRef.current?.querySelector('input')?.focus();
  }, []);
  const problem = differ ? PASSWORDS_DIFFER : m.error ? formErrorText(m.error) : undefined;
  return (
    <div className="modal-backdrop">
      <form
        ref={boxRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(e) => {
          e.preventDefault();
          setDiffer(password !== confirm);
          if (password === confirm) m.mutate();
        }}
      >
        <h2 id={titleId}>New password for {user.username}</h2>
        <div className="modal__body">
          <p className="muted small">
            They are signed out on every browser and phone. Tell them the new password yourself;
            they can change it on their Account page.
          </p>
          <PasswordFields
            label="New password"
            password={password}
            confirm={confirm}
            onPassword={setPassword}
            onConfirm={setConfirm}
          />
        </div>
        {problem && <FormError message={problem} />}
        <div className="modal__actions">
          <button type="button" onClick={onClose} disabled={m.isPending}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={m.isPending}>
            {m.isPending ? 'Saving…' : 'Save password'}
          </button>
        </div>
      </form>
    </div>
  );
}

type Confirm = 'revoke' | 'disable' | 'delete';

/** The user groups an account is in (ADR-0015), of the networks administered here. */
function UserGroupsLine({ user, groups }: { user: User; groups: readonly UserGroup[] }) {
  const names = groups.filter((g) => g.userIds.includes(user.id)).map((g) => g.name);
  if (names.length > 0)
    return <p className="small account-groups">User groups: {names.join(', ')}</p>;
  return (
    <p className="muted small account-groups">
      {user.role === 'admin'
        ? 'In none of your user groups.'
        : 'In none of your user groups: sees none of your devices unless they run the network.'}
    </p>
  );
}

function UserRow({
  user,
  me,
  share,
  groups,
}: {
  user: User;
  me: boolean;
  share: Share;
  groups: readonly UserGroup[] | undefined;
}) {
  const { api, auth, toasts } = useServices();
  const refresh = useRefreshAccounts();
  const [dialog, setDialog] = useState<Confirm | 'email' | 'password' | null>(null);
  const next: Role = user.role === 'admin' ? 'member' : 'admin';
  const name = user.username;

  const act = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => setDialog(null),
    onSettled: refresh,
  });
  const run = (work: () => Promise<unknown>) => act.mutate(work);
  /** For the slide-to-confirm dialogs, which follow the promise. */
  const confirm = (work: () => Promise<unknown>) => act.mutateAsync(work);

  const changeRole = () =>
    run(async () => {
      const u = await api.updateUser(user.id, { role: next });
      toasts.push('success', `${u.username} is now ${ROLE_TEXT[u.role].toLowerCase()}.`);
      if (me) void auth.refreshUser(); // demoted yourself: the Admin menu goes away
    });
  const resend = () =>
    run(async () => {
      const u = await api.resendInvitation(user.id);
      if (!u.invitation?.link) toasts.push('success', `Invitation sent to ${name} again.`);
      share(name, 'invite', u.invitation);
    });
  const sendReset = () =>
    run(async () => {
      const link = await api.sendPasswordReset(user.id);
      if (!link.link) toasts.push('success', `Password reset email for ${name} is on its way.`);
      share(name, 'reset', link);
    });
  const enable = () =>
    run(async () => {
      await api.enableUser(user.id);
      toasts.push('success', `${name} can sign in again.`);
    });
  const confirmed: Record<Confirm, () => Promise<unknown>> = {
    revoke: () =>
      confirm(async () => {
        await api.revokeInvitation(user.id);
        toasts.push('success', `Invitation for ${name} revoked.`);
      }),
    disable: () =>
      confirm(async () => {
        await api.disableUser(user.id);
        toasts.push('success', `${name} is disabled and was signed out everywhere.`);
      }),
    delete: () =>
      confirm(async () => {
        await api.deleteUser(user.id);
        toasts.push('success', `Account ${name} deleted.`);
      }),
  };
  const open = (d: Confirm | 'email' | 'password') => {
    act.reset();
    setDialog(d);
  };
  const busy = act.isPending;
  const error = act.error ? formErrorText(act.error) : undefined;
  const confirmProps = {
    busy,
    error,
    onCancel: () => setDialog(null),
  };

  return (
    <li className="row" aria-label={name}>
      <div className="row__main">
        <strong>{name}</strong> <span className="badge">{ROLE_TEXT[user.role]}</span>{' '}
        <span className={STATUS_BADGE[user.status]}>{STATUS_TEXT[user.status]}</span>{' '}
        {me && <span className="badge badge--current">You</span>}
        <p className="small account-email">
          {user.email ?? <span className="muted">No email address</span>}
        </p>
        {user.status === 'invited' && <InvitationState user={user} />}
        {groups && <UserGroupsLine user={user} groups={groups} />}
        <p className="muted small">Created {absoluteTime(user.createdAt)}</p>
        {dialog === null && error && <FormError message={error} />}
      </div>
      <div className="actions">
        {user.status === 'invited' && (
          <>
            <button type="button" onClick={resend} disabled={busy}>
              Resend invitation
            </button>
            <button type="button" className="btn-danger" onClick={() => open('revoke')}>
              Revoke invitation
            </button>
          </>
        )}
        <button type="button" onClick={() => open('email')}>
          {user.email ? 'Edit email' : 'Add email'}
        </button>
        {user.status !== 'invited' && (
          <>
            <button type="button" onClick={changeRole} disabled={busy}>
              {next === 'admin' ? 'Make admin' : 'Make member'}
            </button>
            {user.status === 'active' && user.email && (
              <button type="button" onClick={sendReset} disabled={busy}>
                Send password reset
              </button>
            )}
            {!me && !user.email && (
              <button type="button" onClick={() => open('password')}>
                Set password
              </button>
            )}
            {user.status === 'disabled' ? (
              <button type="button" onClick={enable} disabled={busy}>
                Enable
              </button>
            ) : (
              !me && (
                <button type="button" onClick={() => open('disable')}>
                  Disable
                </button>
              )
            )}
            <button type="button" className="btn-danger" onClick={() => open('delete')}>
              Delete
            </button>
          </>
        )}
      </div>
      {dialog === 'email' && (
        <EditEmailDialog user={user} share={share} onClose={() => setDialog(null)} />
      )}
      {dialog === 'password' && <SetPasswordDialog user={user} onClose={() => setDialog(null)} />}
      {dialog === 'revoke' && (
        <ConfirmDialog
          {...confirmProps}
          title={`Revoke the invitation for ${name}?`}
          confirmLabel="Slide to revoke invitation"
          busyLabel="Revoking…"
          successLabel="Revoked"
          onConfirm={confirmed.revoke}
        >
          <p>The link stops working and the account that never joined is removed.</p>
        </ConfirmDialog>
      )}
      {dialog === 'disable' && (
        <ConfirmDialog
          {...confirmProps}
          title={`Disable ${name}?`}
          confirmLabel="Slide to disable account"
          icon="lock"
          busyLabel="Disabling…"
          successLabel="Disabled"
          onConfirm={confirmed.disable}
        >
          <p>They are signed out on every browser and phone, and cannot sign in until enabled.</p>
        </ConfirmDialog>
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          {...confirmProps}
          title={`Delete ${name}?`}
          confirmLabel="Slide to delete account"
          busyLabel="Deleting…"
          successLabel="Deleted"
          onConfirm={confirmed.delete}
        >
          <p>
            The account and all of its sessions are removed at once. Their devices, groups and
            history stay. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </li>
  );
}

/** Admin › Users (ADR-0014). A member gets the hub's 403 instead. */
export function AdminUsersPage() {
  const { api } = useServices();
  const { user: me } = useAuth();
  const [shared, setShared] = useState<SharedLink | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const users = useQuery({
    queryKey: queryKeys.users,
    queryFn: ({ signal }) => api.listUsers({ signal }),
    // Follow an email that is still being sent, so a failure shows up by itself.
    refetchInterval: (q) =>
      q.state.data?.items.some((u) => u.invitation?.delivery === 'queued') ? 2_000 : false,
  });
  // Only a network's admin may read user groups: the hub's owner can be in no network.
  const manager = useCanManageAny();
  const userGroups = useQuery({
    queryKey: queryKeys.userGroups,
    queryFn: ({ signal }) => api.listUserGroups({ signal }),
    enabled: manager,
  });
  if (users.isError && isForbidden(users.error))
    return <Forbidden title="Users" message={formErrorText(users.error)} />;
  const items = users.data?.items ?? [];
  const names = Object.fromEntries(items.map((u) => [u.id, u.username]));
  const share: Share = (name, kind, link) => {
    if (link?.link) setShared({ name, kind, link: link.link, expiresAt: link.expiresAt });
  };
  return (
    <section className="page-b page-admin" aria-labelledby="users-title">
      <div className="page-head">
        <h1 id="users-title" ref={titleRef} tabIndex={-1}>
          Users
        </h1>
      </div>
      {users.data?.mail?.transport === 'none' && (
        <p className="notice mail-banner" role="note">
          {NO_MAIL_BANNER}
        </p>
      )}
      <div className="two-col">
        <div className="panel">
          <h2>Accounts</h2>
          {users.isPending ? (
            <LoadingSkeleton label="Loading accounts…" rows={3} />
          ) : users.isError ? (
            <InlineError
              message={formErrorText(users.error)}
              onRetry={() => void users.refetch()}
            />
          ) : items.length === 0 ? (
            <EmptyState>No accounts.</EmptyState>
          ) : (
            <ul className="rows" aria-label="Accounts">
              {items.map((u) => (
                <UserRow
                  key={u.id}
                  user={u}
                  me={u.id === me?.id}
                  share={share}
                  groups={userGroups.data?.items}
                />
              ))}
            </ul>
          )}
        </div>
        <div className="stack">
          <InviteForm share={share} mail={users.data?.mail} />
          <AccountActivity names={names} />
        </div>
      </div>
      <div className="two-col">
        <HubNetworksPanel users={items} />
        <HubCodesPanel />
      </div>
      {shared && (
        <ShareLinkDialog
          shared={shared}
          onClose={() => {
            setShared(null);
            // The button that started it was disabled meanwhile, so focus has no way back.
            titleRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}
