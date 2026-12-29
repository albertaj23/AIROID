// The Focus sheet in group mode (docs/design/AIROID_DESIGN.md 18.2, `?focus=group:<id>`): the group's
// name, description, count and status summary, then its members as interactive `card` Objects.
// Each Object is a real control (its own command); the name under it switches the sheet to that
// device. Same dialog rules as the device mode (SheetShell).
import type { Group, ScalarValue, StateMap } from '@nexus/contracts';
import { useId, useState } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { useCanManage } from '../../app/hooks';
import { useCapabilityCommand } from '../../app/useCapabilityCommand';
import { GroupActions, GroupResults } from '../groups';
import { AddDevicesDialog } from '../groups/AddDevicesDialog';
import { isPendingGroup, useMembershipMoves } from '../groups/useMembershipMoves';
import { useGroupCommand } from '../groups/useGroupCommand';
import { BorderBeam } from '../ui/BorderBeam';
import { PowerToggle } from '../ui/PowerToggle';
import { FormError } from '../FormError';
import { DeviceObject } from '../objects/DeviceObject';
import { clusterSummary, memberCountText, type Cluster } from './clusterLayout';
import { SheetShell } from './SheetShell';
import { stateCaption } from './stageModel';

function MemberCard({ device, onOpen }: { device: UiDevice; onOpen: () => void }) {
  const cmd = useCapabilityCommand(device.id);
  const [last, setLast] = useState<{ capability: string; value: ScalarValue } | undefined>();
  const busy = cmd.status === 'sending' || cmd.status === 'pending';
  const pendingDesired: StateMap | undefined =
    busy && last ? { ...(device.state?.desired ?? {}), [last.capability]: last.value } : undefined;
  const caption = stateCaption(device);
  return (
    <li className="gfocus__member" data-member-id={device.id}>
      <DeviceObject
        device={device}
        size="card"
        interactive
        pendingDesired={pendingDesired}
        onCommand={(capability, value) => {
          setLast({ capability, value });
          cmd.send({ type: 'set', capability, value });
        }}
      />
      <button
        type="button"
        className="gfocus__open"
        aria-label={`Open ${device.name}`}
        onClick={onOpen}
      >
        <span className="gfocus__name">{device.name}</span>
        <span className="gfocus__state">{caption}</span>
      </button>
      <PowerToggle device={device} />
      <FormError message={cmd.error} />
    </li>
  );
}

export function GroupBody({
  group,
  hubGroup,
  onClose,
  onOpenMember,
}: {
  group: Cluster;
  hubGroup: Group | undefined;
  onClose: () => void;
  onOpenMember: (deviceId: string) => void;
}) {
  const titleId = useId();
  const { pending: running } = useGroupCommand(group.id);
  const { move } = useMembershipMoves();
  const [adding, setAdding] = useState(false);
  const admin = useCanManage(hubGroup?.networkId);
  return (
    <SheetShell titleId={titleId} dataId={`group:${group.id}`} onClose={onClose}>
      <header className="focus__head gfocus__head beam-host">
        {running && <BorderBeam />}
        <h2 id={titleId}>{group.name}</h2>
        {group.description && <p className="gfocus__desc">{group.description}</p>}
        <p className="focus__meta">
          <span>{memberCountText(group.devices.length)}</span>
          <span className="muted" role="status">
            {clusterSummary(group.devices)}
          </span>
        </p>
        <div className="gfocus__actions" data-slot="group-actions">
          {hubGroup && <GroupActions group={hubGroup} members={group.devices} />}
          {hubGroup && <GroupResults groupId={hubGroup.id} />}
          {admin && hubGroup && !isPendingGroup(hubGroup.id) && (
            <button
              type="button"
              className="gfocus__add"
              aria-haspopup="dialog"
              aria-label={`Add devices to ${group.name}`}
              onClick={() => setAdding(true)}
            >
              Add devices
            </button>
          )}
        </div>
      </header>
      <ul className="gfocus__grid" aria-label={`${group.name} members`}>
        {group.devices.map((d) => (
          <MemberCard key={d.id} device={d} onOpen={() => onOpenMember(d.id)} />
        ))}
      </ul>
      {admin && adding && (
        <AddDevicesDialog
          groupId={group.id}
          groupName={group.name}
          onAdd={(ids) => void move(ids, group.id)}
          onClose={() => setAdding(false)}
        />
      )}
    </SheetShell>
  );
}
