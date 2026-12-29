// Creating a network: a name, and a hub code unless this is the hub's owner. The new network's
// join code is shown once, here, and forgotten when this is closed.
import type { CreateNetworkResponse } from '@nexus/contracts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useIsHubAdmin, useServices } from '../../app/hooks';
import { CODE_LENGTH, CODE_TOO_SHORT } from '../../lib/accessCode';
import { formErrorText } from '../../lib/formErrors';
import { useSceneReport } from '../auth/sceneContext';
import { FormError } from '../FormError';
import { CodeInput } from './CodeInput';
import { IssuedCode } from './IssuedCode';

export function CreateFlow({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { api, auth } = useServices();
  const owner = useIsHubAdmin();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<CreateNetworkResponse | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useSceneReport(busy, error);

  useEffect(() => {
    if (made) title.current?.focus();
    else first.current?.focus();
  }, [made]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) return setError('Give the network a name.');
    if (!owner && code.length < CODE_LENGTH) return setError(CODE_TOO_SHORT);
    setError(null);
    setBusy(true);
    try {
      const res = await api.createNetwork(
        owner ? { name: name.trim() } : { name: name.trim(), hubCode: code },
      );
      setCode('');
      setMade(res);
      await auth.refreshUser();
    } catch (err) {
      setError(formErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (made) {
    return (
      <section className="netcard" aria-labelledby="made-title">
        <h2 id="made-title" ref={title} tabIndex={-1} className="netcard__name">
          {made.network.name} is ready
        </h2>
        {made.joinCode ? (
          <>
            <p>Give this join code to the people who should be in it.</p>
            <IssuedCode
              code={made.joinCode.code}
              what="join code"
              maxUses={made.joinCode.maxUses}
              expiresAt={made.joinCode.expiresAt}
            />
          </>
        ) : (
          <p>You can make a join code on its network page.</p>
        )}
        <button type="button" className="btn-primary" onClick={onDone}>
          Done, go to your home
        </button>
      </section>
    );
  }
  return (
    <form
      className="form"
      aria-labelledby="create-title"
      onSubmit={(e) => void create(e)}
      noValidate
    >
      <h2 id="create-title">Create a network</h2>
      <label className="field">
        <span>Network name</span>
        <input
          ref={first}
          required
          maxLength={64}
          autoComplete="off"
          placeholder="For example, Lake house"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {owner ? (
        <p className="muted small">You own this hub, so no code is needed.</p>
      ) : (
        <CodeInput
          label="Hub code"
          value={code}
          onChange={(next) => {
            setCode(next);
            setError(null);
          }}
          hint="The owner of this hub gives you this code. It works once."
        />
      )}
      <FormError message={error} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Creating…' : 'Create network'}
      </button>
      <button type="button" onClick={onCancel} disabled={busy}>
        Back
      </button>
    </form>
  );
}
