// One device on the Groups board (19.1): selectable, draggable by pointer anywhere on it and by
// keyboard from its handle. Motion owns the chip's position (`layout`/`layoutId`); the error shake
// is CSS on the inner body, so each element has one animation owner.
import { m } from 'motion/react';
import { useState } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { useCanManage } from '../../app/hooks';
import { useRename } from '../../app/useRename';
import { RenameInput } from '../overview/InlineRename';
import { useDraggable } from '../dnd';
import { DeviceObject } from '../objects/DeviceObject';
import { useBoard } from './boardContext';
import type { MemberState } from './groupModel';
import { MoveMenu } from './MoveMenu';
import { isPendingGroup } from './useMembershipMoves';
import { PowerToggle } from '../ui/PowerToggle';
import { RippleLink } from '../ui/RippleLink';

export function MemberChip({
  device,
  groupId,
  result,
}: {
  device: UiDevice;
  groupId: string | undefined;
  /** Outcome of the last group action for this device. */
  result?: MemberState | undefined;
}) {
  const board = useBoard();
  // Moving and renaming are management (ADR-0015).
  const admin = useCanManage(device.networkId);
  const payload = board.payloadOf(device.id);
  const preview = (
    <>
      <DeviceObject device={device} size="dock" />
      <span>{device.name}</span>
    </>
  );
  const { attach, rootProps, handleProps, isDragging, isLanding } = useDraggable({
    id: device.id,
    payload,
    label: payload.length > 1 ? `${payload.length} devices` : device.name,
    preview,
    disabled: !admin || (groupId !== undefined && isPendingGroup(groupId)),
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const selected = board.selected.has(device.id);
  const failed = board.error?.deviceIds.includes(device.id);
  const rename = useRename(device);
  const renaming = board.renaming === device.id;

  return (
    <m.li
      ref={attach}
      {...rootProps}
      className="chip"
      layout="position"
      {...(isLanding ? {} : { layoutId: `chip-${device.id}` })}
      initial={false}
      data-selected={selected || undefined}
      data-select-id={device.id}
      data-rename-host=""
      data-dragging={isDragging || undefined}
      data-landing={isLanding || undefined}
      data-menu-open={menuOpen || undefined}
      onClickCapture={(e) => {
        const target = e.target as Element;
        // A click on the name of the one selected chip renames it (as in a file manager).
        if (!(e.shiftKey || e.metaKey || e.ctrlKey)) {
          if (admin && selected && board.selected.size === 1 && target.closest('.chip__name')) {
            e.preventDefault();
            e.stopPropagation();
            board.rename(device.id);
          }
          return;
        }
        // Shift selects a range and Cmd/Ctrl toggles, wherever on the chip the click lands.
        if ((e.target as Element).closest('input, [data-dnd-nodrag]')) return;
        e.preventDefault();
        e.stopPropagation();
        board.select(device.id, e.shiftKey);
      }}
    >
      <div className="chip__body" data-result={result} data-error={failed || undefined}>
        <input
          type="checkbox"
          className="chip__select"
          aria-label={`Select ${device.name}`}
          data-rename-return=""
          checked={selected}
          onChange={(e) => board.select(device.id, (e.nativeEvent as MouseEvent).shiftKey === true)}
        />
        {admin ? (
          <button
            type="button"
            className="chip__handle"
            aria-label={`Drag ${device.name}`}
            data-select-surface=""
            {...handleProps}
          >
            <DeviceObject device={device} size="dock" />
            <span className="chip__grip" aria-hidden="true" />
          </button>
        ) : (
          <span className="chip__handle chip__handle--still" data-select-surface="">
            <DeviceObject device={device} size="dock" />
          </span>
        )}
        {admin && renaming ? (
          <RenameInput
            deviceName={device.name}
            rename={rename}
            onDone={() => board.rename(undefined)}
          />
        ) : (
          <RippleLink className="chip__name" to={`/devices/${device.id}`} draggable={false}>
            {rename.name}
          </RippleLink>
        )}
        <PowerToggle device={device} />
        {admin && (
          <MoveMenu
            deviceId={device.id}
            deviceName={device.name}
            groupId={groupId}
            onOpenChange={setMenuOpen}
            onRename={() => {
              rename.reset();
              board.rename(device.id);
            }}
          />
        )}
      </div>
    </m.li>
  );
}
