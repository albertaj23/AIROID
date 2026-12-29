// "Delete N devices?" (one DELETE per device). Stays open with a per-device result when some fail,
// and offers those again.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../../api/errors';
import type { UiDevice } from '../../api/tolerant';
import { useServices } from '../../app/hooks';
import { ConfirmDialog } from '../ConfirmDialog';

const devices = (n: number) => (n === 1 ? '1 device' : `${n} devices`);

export function DeleteDevicesDialog({
  targets,
  onDeleted,
  onClose,
}: {
  targets: readonly UiDevice[];
  onDeleted: (ids: readonly string[]) => void;
  onClose: () => void;
}) {
  const { api, store, toasts } = useServices();
  const [list] = useState(targets);
  const [busy, setBusy] = useState(false);
  /** Per device: undefined = not tried, null = deleted, string = why not. */
  const [results, setResults] = useState<Readonly<Record<string, string | null>>>({});
  const left = list.filter((d) => results[d.id] !== null);
  const failed = left.filter((d) => results[d.id] !== undefined);

  const run = async () => {
    setBusy(true);
    const settled = await Promise.allSettled(left.map((d) => api.deleteDevice(d.id)));
    const next = { ...results };
    const gone: string[] = [];
    settled.forEach((r, i) => {
      const id = left[i]!.id;
      if (r.status === 'fulfilled') {
        next[id] = null;
        gone.push(id);
        store.removeDevice(id);
      } else next[id] = errorMessage(r.reason);
    });
    onDeleted(gone);
    setResults(next);
    setBusy(false);
    if (gone.length === left.length) {
      const what = list.length === 1 ? list[0]!.name : devices(list.length);
      toasts.push('success', `${what} ${list.length === 1 ? 'was' : 'were'} deleted.`);
      onClose();
    } else {
      // The slider shows its error state; the list says which ones.
      throw new Error('Some devices could not be deleted');
    }
  };

  return createPortal(
    <ConfirmDialog
      title={`Delete ${devices(list.length)}?`}
      confirmLabel={
        failed.length > 0 ? 'Slide to retry failed' : `Slide to delete ${devices(list.length)}`
      }
      busyLabel="Deleting…"
      successLabel="Deleted"
      icon="trash"
      busy={busy}
      error={failed.length > 0 ? `${devices(failed.length)} could not be deleted.` : undefined}
      onConfirm={run}
      onCancel={onClose}
    >
      <p>Devices and their state are removed. Command and event history is kept.</p>
      <ul className="delete-list" aria-label="Devices to delete">
        {list.map((d) => (
          <li key={d.id}>
            <span>{d.name}</span>
            {results[d.id] === null && <span className="muted">Deleted</span>}
            {typeof results[d.id] === 'string' && (
              <span className="error">Failed: {results[d.id]}</span>
            )}
          </li>
        ))}
      </ul>
    </ConfirmDialog>,
    document.body,
  );
}
