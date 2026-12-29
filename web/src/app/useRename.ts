// Renaming a device in place (PATCH /devices/:id). The new name is shown at once where it was typed
// and taken back if the hub refuses; the store only ever holds what the hub confirmed (ADR-0004).
import { DisplayName } from '@nexus/contracts';
import { useState } from 'react';
import { errorMessage } from '../api/errors';
import type { UiDevice } from '../api/tolerant';
import { useServices } from './hooks';

export function useRename(device: Pick<UiDevice, 'id' | 'name'>) {
  const { api, store, toasts } = useServices();
  const [pending, setPending] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  /** False when the name is not allowed (the editor stays open). */
  const save = (raw: string): boolean => {
    const parsed = DisplayName.safeParse(raw);
    if (!parsed.success) {
      setError('A name needs 1 to 64 characters.');
      return false;
    }
    setError(undefined);
    const name = parsed.data;
    if (name === device.name) return true;
    setPending(name);
    api.updateDevice(device.id, { name }).then(
      (d) => {
        store.upsertDevice(d);
        setPending(undefined);
      },
      (e: unknown) => {
        setPending(undefined);
        setError(`Could not rename: ${errorMessage(e)}`);
        toasts.push('error', `Could not rename ${device.name}: ${errorMessage(e)}`);
      },
    );
    return true;
  };

  return {
    name: pending ?? device.name,
    saving: pending !== undefined,
    error,
    save,
    reset: () => setError(undefined),
  };
}
export type Rename = ReturnType<typeof useRename>;
