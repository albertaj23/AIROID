import type { UiDevice as Device } from '../api/tolerant';
import type { ReactNode } from 'react';
import { explorerSelection, useExplorerSelectable } from '../app/explorerSelection';
import { useRename } from '../app/useRename';
import { RenameInput } from './overview/InlineRename';
import { capabilityLabel, deviceTypeLabel, formatValue } from '../lib/format';
import { pendingCapabilities } from '../store/merge';
import { DeviceObject } from './objects/DeviceObject';
import { StatusDot } from './StatusDot';
import '../styles/pages-a.css';
import { PowerToggle } from './ui/PowerToggle';
import { RippleLink } from './ui/RippleLink';

const KEY_VALUES = 3;

/**
 * Explorer card (docs/design 9.4): the device drawn as its Object in its real state, the name,
 * the key values, the status as text, and the power switch when power can be written.
 */
export function DeviceCard({ device, actions }: { device: Device; actions?: ReactNode }) {
  const reported = device.state?.reported ?? {};
  const pending = pendingCapabilities(device);
  const pick = useExplorerSelectable(device.id);
  const rename = useRename(device);
  return (
    <article
      className="device-card oc"
      aria-labelledby={`dc-${device.id}`}
      data-rename-host=""
      {...pick.rootProps}
      // Shift/Cmd-click selects anywhere on the card, except on the power switch.
      onClickCapture={(e) => {
        if (!(e.target as Element).closest('[data-dnd-nodrag]')) pick.rootProps.onClickCapture?.(e);
      }}
    >
      {pick.selectable && (
        <input
          type="checkbox"
          className="oc__select"
          aria-label={`Choose ${device.name}`}
          data-rename-return=""
          checked={pick.selected}
          onChange={(e) => pick.toggle((e.nativeEvent as unknown as MouseEvent).shiftKey === true)}
        />
      )}
      <div className="oc__object">
        <DeviceObject device={device} size="card" />
      </div>
      <h3 id={`dc-${device.id}`} className="oc__name">
        {pick.renaming ? (
          <RenameInput
            deviceName={device.name}
            rename={rename}
            onDone={() => explorerSelection.rename(undefined)}
          />
        ) : (
          <RippleLink to={`/devices/${device.id}`}>{rename.name}</RippleLink>
        )}
      </h3>
      <p className="oc__type muted">{deviceTypeLabel(device)}</p>
      <ul className="oc__vals" aria-label="Latest values">
        {device.capabilities.slice(0, KEY_VALUES).map((c) => (
          <li key={c.name} title={capabilityLabel(c)}>
            {formatValue(reported[c.name], c)}
            {pending.has(c.name) && <span className="pending-tag"> applying…</span>}
          </li>
        ))}
      </ul>
      <div className="oc__foot">
        <StatusDot status={device.status} />
        <span className="oc__actions">
          {actions}
          <PowerToggle device={device} />
        </span>
      </div>
    </article>
  );
}
