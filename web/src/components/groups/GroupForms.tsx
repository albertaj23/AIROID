// Create and rename/describe forms for groups (FR-DEV-07).
import type { Group } from '@nexus/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../api/errors';
import { useServices } from '../../app/hooks';
import { offerEveryone } from '../../app/offerEveryone';
import { FormError } from '../FormError';
import { NetworkField } from '../networks/NetworkField';
import { useCreateTarget } from '../networks/createTarget';

export function CreateGroupForm() {
  const { api, store, toasts } = useServices();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const target = useCreateTarget();
  const m = useMutation({
    mutationFn: () =>
      api.createGroup({
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(target.id ? { networkId: target.id } : {}),
      }),
    onSuccess: (g) => {
      store.applyGroup(g.id, g, false);
      void offerEveryone({ api, toasts }, g);
      setName('');
      setDescription('');
    },
  });
  return (
    <form
      className="form"
      aria-labelledby="new-group"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!target.missing) m.mutate();
      }}
    >
      <h2 id="new-group">New group</h2>
      <p className="muted small">Members can’t see a new group until a user group is granted it.</p>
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
      {m.error && <FormError message={errorMessage(m.error)} />}
      <button type="submit" className="btn-primary" disabled={m.isPending}>
        {m.isPending ? 'Creating…' : 'Create group'}
      </button>
    </form>
  );
}

export function EditGroupForm({
  group,
  focus,
  onDone,
}: {
  group: Group;
  focus: 'name' | 'description';
  onDone: () => void;
}) {
  const { api, store } = useServices();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');
  const m = useMutation({
    mutationFn: (body: { name?: string; description?: string }) => api.updateGroup(group.id, body),
    onSuccess: (g) => {
      store.applyGroup(g.id, g, false);
      onDone();
    },
  });
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const body: { name?: string; description?: string } = {};
    if (name.trim() !== group.name) body.name = name.trim();
    if (description.trim() !== (group.description ?? '')) body.description = description.trim();
    if (Object.keys(body).length === 0) onDone();
    else m.mutate(body);
  }
  return (
    <form className="form" onSubmit={onSubmit}>
      <label className="field">
        <span>Name</span>
        <input
          required
          maxLength={64}
          autoFocus={focus === 'name'}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Description</span>
        <input
          maxLength={256}
          autoFocus={focus === 'description'}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {m.error && <FormError message={errorMessage(m.error)} />}
      <div className="actions">
        <button type="submit" className="btn-primary" disabled={m.isPending}>
          Save
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
