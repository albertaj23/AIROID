// Admin > User groups (ADR-0015): who is in each user group and which device groups it may use.
import '../styles/pages-b.css';
import '../styles/accounts.css';
import type { User, UserGroup } from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useGroups, useInView, useIsHubAdmin, useServices } from '../app/hooks';
import { NetworkField } from '../components/networks/NetworkField';
import { useCreateTarget, useNetworkLabel } from '../components/networks/createTarget';
import { EVERYONE } from '../app/offerEveryone';
import { queryKeys } from '../app/services';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Forbidden } from '../components/Forbidden';
import { FormError } from '../components/FormError';
import { EmptyState, InlineError, LoadingSkeleton } from '../components/states';
import { useModalFocus } from '../components/useModalFocus';
import { formErrorText, isForbidden } from '../lib/formErrors';

export const NOT_AUTOMATIC =
  'In a new network, “Everyone” gets new members and new device groups by ' +
  'itself until you narrow it. Everything else is added by hand.';
export const EVERYONE_NOTE = 'The group meant for everybody in this network.';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Every change shows in this page and in the Users page. */
function useRefresh() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: queryKeys.userGroups });
}

function Dialog({
  title,
  onClose,
  onSubmit,
  busy,
  error,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  busy: boolean;
  error: unknown;
  children: ReactNode;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box, onClose);
  useEffect(() => box.current?.querySelector<HTMLElement>('input')?.focus(), []);
  return createPortal(
    <div className="modal-backdrop">
      <div ref={box} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <h2 id={titleId}>{title}</h2>
          <div className="modal__body">{children}</div>
          {error ? <FormError message={formErrorText(error)} /> : null}
          <div className="modal__actions">
            <button type="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

interface Choice {
  id: string;
  label: string;
  note: ReactNode;
}

/** A searchable list of checkboxes; saving replaces the whole set. */
function PickerDialog({
  title,
  searchLabel,
  choices,
  initial,
  empty,
  save,
  onClose,
}: {
  title: string;
  searchLabel: string;
  choices: readonly Choice[];
  initial: readonly string[];
  empty: string;
  save: (ids: string[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const refresh = useRefresh();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(initial));
  const m = useMutation({
    // Only what is still there: a deleted account or group drops out.
    mutationFn: () => save(choices.filter((c) => picked.has(c.id)).map((c) => c.id)),
    onSuccess: onClose,
    onSettled: refresh,
  });
  const needle = query.trim().toLowerCase();
  const shown = choices.filter((c) => c.label.toLowerCase().includes(needle));
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => m.mutate()}
      busy={m.isPending}
      error={m.error}
    >
      <label className="field">
        <span>{searchLabel}</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <p className="muted small" role="status">
        {choices.filter((c) => picked.has(c.id)).length} selected
      </p>
      {choices.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : shown.length === 0 ? (
        <p className="muted">Nothing matches.</p>
      ) : (
        <ul className="picker" aria-label={title}>
          {shown.map((c) => (
            <li key={c.id}>
              <label>
                <input
                  type="checkbox"
                  checked={picked.has(c.id)}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setPicked((cur) => {
                      const next = new Set(cur);
                      if (on) next.add(c.id);
                      else next.delete(c.id);
                      return next;
                    });
                  }}
                />
                <span className="picker__label">{c.label}</span>
                <span className="picker__note muted small">{c.note}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function RenameDialog({ group, onClose }: { group: UserGroup; onClose: () => void }) {
  const { api } = useServices();
  const refresh = useRefresh();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');
  const m = useMutation({
    mutationFn: async () => {
      const body: { name?: string; description?: string } = {};
      if (name.trim() !== group.name) body.name = name.trim();
      if (description.trim() !== (group.description ?? '')) body.description = description.trim();
      if (Object.keys(body).length > 0) await api.updateUserGroup(group.id, body);
    },
    onSuccess: onClose,
    onSettled: refresh,
  });
  return (
    <Dialog
      title={`Rename ${group.name}`}
      onClose={onClose}
      onSubmit={() => m.mutate()}
      busy={m.isPending}
      error={m.error}
    >
      <label className="field">
        <span>Name</span>
        <input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Description</span>
        <input
          maxLength={256}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
    </Dialog>
  );
}

const USER_NOTE: Record<User['status'], string> = {
  invited: 'Invited',
  active: 'Active',
  disabled: 'Disabled',
};
const USER_BADGE: Record<User['status'], string> = {
  invited: 'badge badge--pending',
  active: 'badge badge--succeeded',
  disabled: 'badge badge--failed',
};

type Open = 'members' | 'grants' | 'rename' | 'delete';

interface Person {
  id: string;
  username: string;
  badge: ReactNode;
}

/**
 * Who can be in this user group: the active members of its network. A hub that does not name the
 * network leaves the accounts list, which only the hub's owner may read.
 */
function usePeople(group: UserGroup, users: readonly User[] | undefined) {
  const { api } = useServices();
  const { networkId } = group;
  const members = useQuery({
    queryKey: queryKeys.networkMembers(networkId ?? ''),
    queryFn: ({ signal }) => api.listNetworkMembers(networkId!, { signal }),
    enabled: networkId !== undefined,
  });
  if (networkId === undefined)
    return users?.map((u): Person => ({
      id: u.id,
      username: u.username,
      badge: (
        <>
          <span className={USER_BADGE[u.status]}>{USER_NOTE[u.status]}</span>
          {u.role === 'admin' && ' Hub owner'}
        </>
      ),
    }));
  return members.data?.items
    .filter((m) => m.status === 'active')
    .map((m): Person => ({
      id: m.userId,
      username: m.username,
      badge: m.role === 'admin' ? 'Admin, already sees everything here' : 'Member',
    }));
}

function UserGroupRow({ group, users }: { group: UserGroup; users: readonly User[] | undefined }) {
  const { api, toasts } = useServices();
  const refresh = useRefresh();
  const deviceGroups = useGroups().filter(
    (g) => !group.networkId || g.networkId === group.networkId,
  );
  const people = usePeople(group, users);
  const network = useNetworkLabel()(group.networkId);
  const [open, setOpen] = useState<Open | null>(null);
  const del = useMutation({
    mutationFn: () => api.deleteUserGroup(group.id),
    onSuccess: () => {
      toasts.push('success', `User group ${group.name} deleted.`);
      refresh();
    },
  });
  const members = group.userIds.flatMap((id) => people?.find((u) => u.id === id)?.username ?? []);
  const granted = deviceGroups.filter((g) => group.deviceGroupIds.includes(g.id));
  const close = () => setOpen(null);
  return (
    <li className="row" aria-label={group.name}>
      <div className="row__main">
        <h3 className="usergroup__name">{group.name}</h3>
        {network && <p className="muted small">{network}</p>}
        {group.description && <p className="muted small">{group.description}</p>}
        {group.name === EVERYONE && <p className="muted small">{EVERYONE_NOTE}</p>}
        <p className="small">
          {count(group.userIds.length, 'member')}
          {members.length > 0 && `: ${members.join(', ')}`}
        </p>
        <p className="small">
          {granted.length === 0 ? (
            'No device groups granted.'
          ) : (
            <>
              Device groups:{' '}
              {granted.map((g) => (
                <span key={g.id} className="badge usergroup__grant">
                  {g.name}
                </span>
              ))}
            </>
          )}
        </p>
      </div>
      <div className="actions">
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={!people}
          onClick={() => setOpen('members')}
        >
          Members
        </button>
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen('grants')}>
          Device groups
        </button>
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen('rename')}>
          Rename
        </button>
        <button
          type="button"
          className="btn-danger"
          aria-haspopup="dialog"
          onClick={() => {
            del.reset();
            setOpen('delete');
          }}
        >
          Delete
        </button>
      </div>
      {open === 'members' && people && (
        <PickerDialog
          title={`Members of ${group.name}`}
          searchLabel="Search accounts"
          empty="No accounts."
          initial={group.userIds}
          choices={people.map((u) => ({ id: u.id, label: u.username, note: u.badge }))}
          save={(userIds) => api.setUserGroupMembers(group.id, { userIds })}
          onClose={close}
        />
      )}
      {open === 'grants' && (
        <PickerDialog
          title={`Device groups for ${group.name}`}
          searchLabel="Search device groups"
          empty="No device groups yet. Create one on the Groups page."
          initial={group.deviceGroupIds}
          choices={deviceGroups.map((g) => ({
            id: g.id,
            label: g.name,
            note: count(g.deviceIds.length, 'device'),
          }))}
          save={(deviceGroupIds) => api.setUserGroupGrants(group.id, { deviceGroupIds })}
          onClose={close}
        />
      )}
      {open === 'rename' && <RenameDialog group={group} onClose={close} />}
      {open === 'delete' && (
        <ConfirmDialog
          title={`Delete user group ${group.name}?`}
          confirmLabel="Slide to delete user group"
          busyLabel="Deleting…"
          successLabel="Deleted"
          busy={del.isPending}
          error={del.error ? formErrorText(del.error) : undefined}
          onConfirm={() => del.mutateAsync()}
          onCancel={close}
        >
          <p>Its members lose the access it gave. Accounts, device groups and devices are kept.</p>
        </ConfirmDialog>
      )}
    </li>
  );
}

function CreateForm() {
  const { api, toasts } = useServices();
  const refresh = useRefresh();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const target = useCreateTarget();
  const m = useMutation({
    mutationFn: () =>
      api.createUserGroup({
        ...(target.id ? { networkId: target.id } : {}),
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
      }),
    onSuccess: (g) => {
      toasts.push('success', `User group ${g.name} created. Add members and device groups.`);
      setName('');
      setDescription('');
      refresh();
    },
  });
  return (
    <form
      className="panel form"
      aria-labelledby="new-usergroup"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!target.missing) m.mutate();
      }}
    >
      <h2 id="new-usergroup">New user group</h2>
      <NetworkField target={target} />
      <label className="field">
        <span>Name</span>
        <input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Description (optional)</span>
        <input
          maxLength={256}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {m.error && <FormError message={formErrorText(m.error)} />}
      <button type="submit" className="btn-primary" disabled={m.isPending}>
        {m.isPending ? 'Creating…' : 'Create user group'}
      </button>
    </form>
  );
}

export function UserGroupsPage() {
  const { api } = useServices();
  const groups = useQuery({
    queryKey: queryKeys.userGroups,
    queryFn: ({ signal }) => api.listUserGroups({ signal }),
  });
  const inView = useInView();
  const hubAdmin = useIsHubAdmin();
  const users = useQuery({
    queryKey: queryKeys.users,
    queryFn: ({ signal }) => api.listUsers({ signal }),
    enabled: hubAdmin,
  });
  if (groups.isError && isForbidden(groups.error))
    return <Forbidden title="User groups" message={formErrorText(groups.error)} />;
  const items = (groups.data?.items ?? []).filter(inView);
  return (
    <section className="page-b page-admin page-usergroups" aria-labelledby="usergroups-title">
      <div className="page-head">
        <h1 id="usergroups-title">User groups</h1>
      </div>
      <p className="muted small">
        Members see and control only the devices in device groups granted to one of their user
        groups. A network’s admins see everything in it, ungrouped devices included.
      </p>
      <p className="notice" role="note">
        {NOT_AUTOMATIC}
      </p>
      <div className="two-col">
        <div className="panel">
          <h2>Groups of people</h2>
          {users.isError && (
            <InlineError
              message={formErrorText(users.error)}
              onRetry={() => void users.refetch()}
            />
          )}
          {groups.isPending ? (
            <LoadingSkeleton label="Loading user groups…" rows={3} />
          ) : groups.isError ? (
            <InlineError
              message={formErrorText(groups.error)}
              onRetry={() => void groups.refetch()}
            />
          ) : items.length === 0 ? (
            <EmptyState>No user groups yet.</EmptyState>
          ) : (
            <ul className="rows" aria-label="User groups">
              {items.map((g) => (
                <UserGroupRow key={g.id} group={g} users={users.data?.items} />
              ))}
            </ul>
          )}
        </div>
        <div className="stack">
          <CreateForm />
        </div>
      </div>
    </section>
  );
}
