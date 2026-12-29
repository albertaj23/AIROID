// The per-device power switch (UI7-03): a small round switch for every device with a writable
// boolean `power`. `PowerSwitch` is the look (no data access; the /design gallery uses it);
// `PowerToggle` wires it to the one command path (`useCapabilityCommand`: same Pulse, idempotency
// and error toast as the Objects). It shows the reported value only, so a failed command keeps the
// old state, and it never starts a drag or opens what it sits on.
import { useMutationState } from '@tanstack/react-query';
import { useState, useEffect, type KeyboardEvent, type SyntheticEvent } from 'react';
import type { CommandRequest } from '@nexus/contracts';
import type { UiDevice } from '../../api/tolerant';
import { useStoreSnapshot } from '../../app/hooks';
import { useCapabilityCommand } from '../../app/useCapabilityCommand';
import { commandMutationKey } from '../../app/useDeviceCommandPending';
import { useMotionPreference } from '../../lib/themeCore';
import '../../styles/power.css';

/** How long the error bubble stays. The toast and the history keep the record. */
export const ERROR_VISIBLE_MS = 6000;

export interface PowerSwitchProps {
  deviceName: string;
  on: boolean;
  pending?: boolean;
  /** Message of the last failed toggle. */
  error?: string | undefined;
  /** Why it cannot be used now; it stays focusable. */
  unavailable?: string | undefined;
  onToggle: () => void;
}

const stop = (e: SyntheticEvent) => e.stopPropagation();
// Only the keys that activate the switch: Escape and shortcuts still reach the sheet or board.
const stopActivation = (e: KeyboardEvent) => {
  if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
};

export function PowerSwitch({
  deviceName,
  on,
  pending,
  error,
  unavailable,
  onToggle,
}: PowerSwitchProps) {
  const { reduced } = useMotionPreference();
  return (
    <span
      className="ptoggle"
      data-dnd-nodrag=""
      data-reduced={reduced || undefined}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onKeyDown={stopActivation}
    >
      <button
        type="button"
        role="switch"
        className="ptoggle__btn"
        aria-checked={on}
        aria-label={`Power, ${deviceName}`}
        aria-busy={pending || undefined}
        aria-disabled={pending || unavailable !== undefined || undefined}
        title={unavailable}
        data-on={on}
        data-pending={pending || undefined}
        data-error={error !== undefined || undefined}
        onClick={() => {
          if (!pending && unavailable === undefined) onToggle();
        }}
      >
        <span className="ptoggle__dot" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="14" height="14">
            <path d="M12 4 V12 M7.5 7 a7 7 0 1 0 9 0" />
          </svg>
        </span>
      </button>
      {error !== undefined && (
        <span className="ptoggle__error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

/** Whether the device has a `power` it lets the hub write. */
// eslint-disable-next-line react-refresh/only-export-components -- shared with the placements
export function hasWritablePower(device: UiDevice): boolean {
  const power = device.capabilities.find((c) => c.name === 'power');
  return power?.type === 'boolean' && power.writable;
}

/** True while any `power` command of the device (from any control) has no final result. */
function usePowerPending(deviceId: string): boolean {
  const sending = useMutationState({
    filters: { mutationKey: commandMutationKey(deviceId), status: 'pending' },
    select: (m) => (m.state.variables as CommandRequest | undefined)?.capability,
  }).includes('power');
  const { commands } = useStoreSnapshot();
  return (
    sending ||
    Object.values(commands).some(
      (c) => c.deviceId === deviceId && c.status === 'pending' && c.request.capability === 'power',
    )
  );
}

function ConnectedPower({ device }: { device: UiDevice }) {
  const cmd = useCapabilityCommand(device.id);
  const pending = usePowerPending(device.id);
  const on = device.state?.reported.power === true;
  const [dismissed, setDismissed] = useState<string>();
  const { error } = cmd;

  useEffect(() => {
    if (error === undefined) return undefined;
    const timer = setTimeout(() => setDismissed(error), ERROR_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [error]);

  return (
    <PowerSwitch
      deviceName={device.name}
      on={on}
      pending={pending}
      error={error === dismissed ? undefined : error}
      unavailable={device.status === 'online' ? undefined : 'Available when the device is online'}
      onToggle={() => {
        setDismissed(undefined);
        cmd.send({ type: 'set', capability: 'power', value: !on });
      }}
    />
  );
}

/** Renders nothing for a device without a writable `power`. */
export function PowerToggle({ device }: { device: UiDevice }) {
  return hasWritablePower(device) ? <ConnectedPower device={device} /> : null;
}
