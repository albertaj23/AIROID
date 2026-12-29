// The Focus sheet (docs/design/AIROID_DESIGN.md 9.3, 8.4): the maximised view of one device. It is
// a modal dialog: labelled by the device name, focus trapped, Escape closes, and the page behind is
// inert. Its URL state (`?focus=<id>`) lives in the page, so Back closes it and it can be linked.
// The Object is the same shared element as on the Stage and the Dock (`layoutId`), and it is a
// real control: a drag, tap or key press sends the command through `useCapabilityCommand`.
import type { Group, ScalarValue, StateMap } from '@nexus/contracts';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, m } from 'motion/react';
import { useId, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import type { UiDevice } from '../../api/tolerant';
import { errorMessage } from '../../api/errors';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { useCapabilityCommand } from '../../app/useCapabilityCommand';
import { useDeviceCommandPending } from '../../app/useDeviceCommandPending';
import {
  capabilityLabel,
  commandStatusText,
  describeCommand,
  deviceTypeLabel,
  formatValue,
  relativeTime,
} from '../../lib/format';
import { useMotionPreference } from '../../lib/themeCore';
import { CapabilityControl } from '../CapabilityControl';
import { FormError } from '../FormError';
import { DeviceObject } from '../objects/DeviceObject';
import { StatusDot } from '../StatusDot';
import { NavButton } from '../ui/NavButton';
import { PowerToggle } from '../ui/PowerToggle';
import { SheetBeam } from '../ui/SheetBeam';
import type { Cluster } from './clusterLayout';
import { GroupBody } from './GroupFocus';
import { InlineName } from './InlineRename';
import { SheetShell } from './SheetShell';

export { CLOSE_DRAG_SHARE } from './SheetShell';
import { stateCaption } from './stageModel';

/** Latest commands shown in the sheet. */
export const RECENT_COMMANDS = 5;
function RecentCommands({ device }: { device: UiDevice }) {
  const { api, now } = useServices();
  const q = useQuery({
    // Under the device's command key, so a settled command refreshes it (see useCapabilityCommand).
    queryKey: [...queryKeys.commands(device.id), 'recent'],
    queryFn: ({ signal }) =>
      api.listDeviceCommands(device.id, { limit: RECENT_COMMANDS }, { signal }),
  });
  const items = q.data?.items.slice(0, RECENT_COMMANDS) ?? [];
  const nowMs = now();
  return (
    <section className="focus__block" aria-labelledby={`fc-${device.id}`}>
      <h3 id={`fc-${device.id}`}>Latest commands</h3>
      {q.isPending ? (
        <p className="muted">Loading commands…</p>
      ) : q.isError ? (
        <p className="error" role="alert">
          {errorMessage(q.error)}
        </p>
      ) : items.length === 0 ? (
        <p className="muted">No commands yet.</p>
      ) : (
        <ul className="history">
          {items.map((c) => {
            const cap = device.capabilities.find((x) => x.name === c.request.capability);
            return (
              <li key={c.id} className={`history__item history__item--${c.status}`}>
                <span className="history__what">{describeCommand(c.request, cap)}</span>
                <span className={`badge badge--${c.status}`}>{commandStatusText(c.status)}</span>
                <time dateTime={c.createdAt} className="muted">
                  {relativeTime(c.createdAt, nowMs)}
                </time>
                {c.error && <span className="error history__error">{c.error.message}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function ReportedDesired({ device }: { device: UiDevice }) {
  const reported = device.state?.reported ?? {};
  const desired = device.state?.desired ?? {};
  const rows = device.capabilities.filter((c) => c.type !== 'unsupported');
  if (rows.length === 0) return null;
  return (
    <section className="focus__block" aria-labelledby={`fr-${device.id}`}>
      <h3 id={`fr-${device.id}`}>Reported and desired</h3>
      <table className="focus__table">
        <thead>
          <tr>
            <th scope="col">Value</th>
            <th scope="col">Reported</th>
            <th scope="col">Desired</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const d = desired[c.name];
            return (
              <tr key={c.name}>
                <th scope="row">{capabilityLabel(c)}</th>
                <td>{formatValue(reported[c.name], c)}</td>
                <td>{d === undefined ? '—' : formatValue(d, c)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function SheetBody({
  device,
  onClose,
  back,
}: {
  device: UiDevice;
  onClose: () => void;
  /** Set when the sheet was reached from a group: a back arrow returns to it. */
  back?: { name: string; go: () => void };
}) {
  const titleId = useId();
  const { reduced } = useMotionPreference();
  const cmd = useCapabilityCommand(device.id);
  const [last, setLast] = useState<{ capability: string; value: ScalarValue } | undefined>();

  const busy = cmd.status === 'sending' || cmd.status === 'pending';
  const pendingDesired: StateMap | undefined =
    busy && last ? { ...(device.state?.desired ?? {}), [last.capability]: last.value } : undefined;
  const Box = (reduced ? 'div' : m.div) as unknown as ComponentType<Record<string, unknown>>;
  // Any command of this device, from the Object or from a control below (design 20.5).
  const pending = useDeviceCommandPending(device.id);

  return (
    <SheetShell titleId={titleId} dataId={device.id} onClose={onClose}>
      {pending && <SheetBeam />}
      <div className="focus__grid">
        <div className="focus__object">
          <Box {...(reduced ? {} : { layoutId: `obj-${device.id}` })} className="focus__shared">
            <DeviceObject
              device={device}
              size="focus"
              interactive
              pendingDesired={pendingDesired}
              onCommand={(capability, value) => {
                setLast({ capability, value });
                cmd.send({ type: 'set', capability, value });
              }}
            />
          </Box>
          <p className="focus__state">{stateCaption(device)}</p>
          <FormError message={cmd.error} />
        </div>
        <div className="focus__side">
          <header className="focus__head">
            {back && (
              <button
                type="button"
                className="focus__back"
                aria-label={`Back to ${back.name}`}
                onClick={back.go}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M15 6 L9 12 L15 18" />
                </svg>
                <span>{back.name}</span>
              </button>
            )}
            <h2 id={titleId}>
              <InlineName device={device} />
            </h2>
            <p className="focus__meta">
              <StatusDot status={device.status} />
              <span className="muted">{deviceTypeLabel(device)}</span>
              <PowerToggle device={device} />
            </p>
          </header>
          <div className="focus__controls">
            {device.capabilities.map((c) => (
              <CapabilityControl key={c.name} device={device} capability={c} />
            ))}
          </div>
          <ReportedDesired device={device} />
          <RecentCommands device={device} />
          <NavButton className="focus__open" to={`/devices/${device.id}`}>
            Open device page
          </NavButton>
        </div>
      </div>
    </SheetShell>
  );
}

export interface FocusSheetProps {
  /** Device mode: the focused device. */
  device?: UiDevice | undefined;
  /** Group mode: the focused group's cluster (`?focus=group:<id>`). */
  group?: Cluster | undefined;
  /** Group mode: the hub's Group record (for the group actions). */
  hubGroup?: Group | undefined;
  onClose: () => void;
  /** Group mode: a member was tapped; switch the sheet to that device. */
  onOpenMember?: (deviceId: string, fromGroupId: string) => void;
  /** Device mode, reached from a group: back to the group. */
  back?: { name: string; go: () => void } | undefined;
}

/** Portal to the body, above the shell. Neither `device` nor `group` = closed (the exit animation plays). */
export function FocusSheet({
  device,
  group,
  hubGroup,
  onClose,
  onOpenMember,
  back,
}: FocusSheetProps) {
  const { reduced } = useMotionPreference();
  if (typeof document === 'undefined') return null;
  const body = device ? (
    <SheetBody key={`d:${device.id}`} device={device} onClose={onClose} back={back} />
  ) : group ? (
    <GroupBody
      key={`g:${group.id}`}
      group={group}
      hubGroup={hubGroup}
      onClose={onClose}
      onOpenMember={(id) => onOpenMember?.(id, group.id)}
    />
  ) : null;
  return createPortal(
    reduced ? body : <AnimatePresence mode="wait">{body}</AnimatePresence>,
    document.body,
  );
}
