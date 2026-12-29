// Joining with a code: type it, see whose network it is, confirm. One request per submit: tries
// are limited, so nothing is asked while typing. The code is held here only, never cached.
import type { JoinPreview, NetworkMembership } from '@nexus/contracts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth, useServices } from '../../app/hooks';
import { CODE_LENGTH, CODE_TOO_SHORT } from '../../lib/accessCode';
import { formErrorText, isForbidden } from '../../lib/formErrors';
import { rememberAdmins } from '../../lib/pendingAdmins';
import { useSceneReport } from '../auth/sceneContext';
import { FormError } from '../FormError';
import { CodeInput } from './CodeInput';

export function JoinFlow({
  onJoined,
  onCancel,
}: {
  onJoined: (membership: NetworkMembership) => void;
  onCancel: () => void;
}) {
  const { api, auth } = useServices();
  const { user } = useAuth();
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useSceneReport(busy, error);

  // Focus follows the step: the field, then the network's name card.
  useEffect(() => {
    if (preview) title.current?.focus();
    else input.current?.focus();
  }, [preview]);

  async function check(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (code.length < CODE_LENGTH) return setError(CODE_TOO_SHORT);
    // The hub already said no to exactly this: don't spend another try on it.
    if (code === refused) return input.current?.select();
    setError(null);
    setBusy(true);
    try {
      setPreview(await api.previewJoinCode({ code }));
    } catch (err) {
      // Every bad code gets the hub's one sentence; nothing here says more.
      if (isForbidden(err)) setRefused(code);
      setError(formErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    if (busy || !preview) return;
    setError(null);
    setBusy(true);
    try {
      const membership = await api.joinNetwork({ code });
      if (user && membership.status === 'pending')
        rememberAdmins(user.id, membership.id, preview.admins);
      setCode('');
      await auth.refreshUser();
      onJoined(membership);
    } catch (err) {
      setError(formErrorText(err));
      setBusy(false);
    }
  }

  if (preview) {
    return (
      <section className="netcard" aria-labelledby="join-network">
        <p className="muted small">This code is for</p>
        <h2 id="join-network" ref={title} tabIndex={-1} className="netcard__name">
          {preview.networkName}
        </h2>
        <p>
          {preview.admins.length === 0
            ? 'It has no admin at the moment.'
            : `Run by ${preview.admins.join(', ')}.`}
        </p>
        <p className="muted small">
          {preview.approveJoins
            ? 'An admin has to approve you before you are in.'
            : 'You are in as soon as you join.'}
        </p>
        <FormError message={error} />
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void join()}>
          {busy ? 'Joining…' : preview.approveJoins ? 'Ask to join' : 'Join this network'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setPreview(null);
            setError(null);
            setCode('');
          }}
        >
          Use another code
        </button>
      </section>
    );
  }
  return (
    <form className="form" aria-labelledby="join-title" onSubmit={(e) => void check(e)} noValidate>
      <h2 id="join-title">Join a network</h2>
      <CodeInput
        label="Join code"
        value={code}
        inputRef={input}
        invalid={error !== null}
        onChange={(next) => {
          setCode(next);
          setError(null);
        }}
        hint="An admin of that network gives you this code. You can paste it."
      />
      <FormError message={error} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Checking…' : 'Check code'}
      </button>
      <button type="button" onClick={onCancel} disabled={busy}>
        Back
      </button>
    </form>
  );
}
