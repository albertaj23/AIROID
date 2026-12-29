// Single-choice group picker (docs/design/AIROID_DESIGN.md 18.4, ADR-0011): a radio list plus
// "No group". A device is in at most one group, so choosing another group for a device that is
// already in one asks "Move X from A to B?" first. `value` and `onChange` keep the `groupIds`
// array shape of the API (zero or one id).
import { useId } from 'react';
import { useGroups } from '../app/hooks';
import { useMoveConfirm } from './groups/MoveConfirm';
import '../styles/groups.css';

export function GroupPicker({
  value,
  onChange,
  legend = 'Group',
  currentGroupId,
  deviceName,
  networkId,
}: {
  value: readonly string[];
  onChange: (ids: string[]) => void;
  legend?: string;
  /** The group the device is in on the hub right now; a different choice asks to move it. */
  currentGroupId?: string | undefined;
  /** Name of the device being edited, for the move question. */
  deviceName?: string | undefined;
  /** The network the device is (or will be) in: only its groups are offered. */
  networkId?: string | undefined;
}) {
  const groups = useGroups().filter((g) => !networkId || g.networkId === networkId);
  const name = useId();
  const { ask, dialog } = useMoveConfirm();
  const chosen = value[0];

  async function choose(id: string | undefined) {
    if (id === chosen) return;
    const from = currentGroupId ? groups.find((g) => g.id === currentGroupId) : undefined;
    const to = id ? groups.find((g) => g.id === id) : undefined;
    if (from && to && from.id !== to.id) {
      const ok = await ask({
        deviceName: deviceName ?? 'This device',
        fromName: from.name,
        toName: to.name,
      });
      if (!ok) return;
    }
    onChange(id ? [id] : []);
  }

  return (
    <fieldset className="checklist group-picker">
      <legend>{legend}</legend>
      {groups.length === 0 && <p className="muted small">No groups yet.</p>}
      <label>
        <input
          type="radio"
          name={name}
          checked={chosen === undefined}
          onChange={() => void choose(undefined)}
        />
        No group
      </label>
      {groups.map((g) => (
        <label key={g.id}>
          <input
            type="radio"
            name={name}
            checked={chosen === g.id}
            onChange={() => void choose(g.id)}
          />
          {g.name}
        </label>
      ))}
      {dialog}
    </fieldset>
  );
}
