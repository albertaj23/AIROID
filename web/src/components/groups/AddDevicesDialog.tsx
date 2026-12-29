// "Add devices" from inside a group: search, tick any device that is not in it yet (moving one out
// of another group is allowed, as with Move to…), add them all at once.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useDevices, useGroups } from '../../app/hooks';
import '../overview/selection.css';
import { useModalFocus } from '../useModalFocus';
import { byName } from './order';

export function AddDevicesDialog({
  groupId,
  groupName,
  onAdd,
  onClose,
}: {
  groupId: string;
  groupName: string;
  onAdd: (deviceIds: string[]) => void;
  onClose: () => void;
}) {
  const all = useDevices();
  const groups = useGroups();
  // Only devices of the group's network can join it.
  const target = groups.find((g) => g.id === groupId);
  const devices = target ? all.filter((d) => d.networkId === target.networkId) : [];
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useModalFocus(box, onClose);
  useEffect(() => search.current?.focus(), []);

  const groupOf = (id: string) => groups.find((g) => g.deviceIds.includes(id));
  const others = devices.filter((d) => groupOf(d.id)?.id !== groupId).sort(byName);
  const needle = query.trim().toLowerCase();
  const shown = others.filter((d) => d.name.toLowerCase().includes(needle));
  // A device that was deleted or added elsewhere while the dialog was open drops out.
  const chosen = others.filter((d) => picked.has(d.id)).map((d) => d.id);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chosen.length === 0) return;
    onClose();
    onAdd(chosen);
  };

  return createPortal(
    <div className="modal-backdrop">
      <div
        ref={box}
        className="modal add-devices"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <form onSubmit={submit}>
          <h2 id={titleId}>Add devices to {groupName}</h2>
          <label className="field">
            <span>Search devices</span>
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {others.length === 0 ? (
            <p className="muted">Every device is already in this group.</p>
          ) : shown.length === 0 ? (
            <p className="muted">No devices match.</p>
          ) : (
            <ul className="add-devices__list" aria-label="Devices">
              {shown.map((d) => {
                const from = groupOf(d.id)?.name;
                return (
                  <li key={d.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={picked.has(d.id)}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setPicked((cur) => {
                            const next = new Set(cur);
                            if (on) next.add(d.id);
                            else next.delete(d.id);
                            return next;
                          });
                        }}
                      />
                      <span>{d.name}</span>
                      <span className="add-devices__where">
                        {from ? `in ${from}` : 'Ungrouped'}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="modal__actions">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={chosen.length === 0}>
              Add {chosen.length === 1 ? '1 device' : `${chosen.length} devices`}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
