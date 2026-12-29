// One Object on the Stage. Normally a button that opens the Focus sheet; while arranging (19.4) it
// is a draggable item with a checkbox. The elements are the same in both modes, so focus survives
// the switch. Motion owns the button (`layoutId`, shared with the Dock chip and other clusters);
// the error shake is CSS on the <li>.
import { m } from 'motion/react';
import type { UiDevice } from '../../api/tolerant';
import { spring } from '../../lib/motionTokens';
import { useCanManage } from '../../app/hooks';
import { useRename } from '../../app/useRename';
import { useDraggable } from '../dnd';
import { DeviceObject, type ObjectProps } from '../objects/DeviceObject';
import { PowerToggle } from '../ui/PowerToggle';
import { useArrange } from './arrangeContext';
import { RenameInput } from './InlineRename';
import { stateCaption } from './stageModel';
import { useDragging } from './useDraggedDevices';

export function StageSlot({
  device: d,
  size,
  disabled,
  onOpen,
}: {
  device: UiDevice;
  size: ObjectProps['size'];
  /** The cluster is still being created. */
  disabled: boolean;
  onOpen: (id: string, key: string) => void;
}) {
  const arrange = useArrange();
  const { on } = arrange;
  const manage = useCanManage(d.networkId);
  const payload = on ? arrange.payloadOf(d.id) : [d.id];
  const { attach, rootProps, handleProps, isDragging, isLanding } = useDraggable({
    id: d.id,
    payload,
    label: payload.length > 1 ? `${payload.length} devices` : d.name,
    preview: (
      <>
        <DeviceObject device={d} size="dock" />
        <span>{d.name}</span>
      </>
    ),
    disabled: !on || disabled || !manage,
  });
  // While something is dragged, neighbours of the landing slot only slide (20.1); otherwise the
  // Object keeps its full layout animation (it changes size on its way to the Dock).
  const sliding = useDragging();
  const caption = stateCaption(d);
  const selected = on && arrange.selected.has(d.id);
  const rename = useRename(d);
  const renaming = on && arrange.renaming === d.id;
  return (
    <li
      ref={attach}
      {...(on ? rootProps : {})}
      className="stage__slot"
      data-selected={selected || undefined}
      data-select-id={on ? d.id : undefined}
      data-rename-host=""
      data-dragging={(on && isDragging) || undefined}
      data-landing={(on && isLanding) || undefined}
      data-error={(on && arrange.error?.deviceIds.includes(d.id)) || undefined}
      onClickCapture={
        on
          ? (e) => {
              // Shift selects a range and Cmd/Ctrl toggles, wherever on the Object.
              if (!(e.shiftKey || e.metaKey || e.ctrlKey)) return;
              if ((e.target as Element).closest('input')) return;
              e.preventDefault();
              e.stopPropagation();
              arrange.select(d.id, e.shiftKey);
            }
          : undefined
      }
    >
      {on && (
        <m.input
          layout="position"
          transition={{ layout: spring.snappy }}
          type="checkbox"
          className="stage__select"
          aria-label={`Select ${d.name}`}
          data-rename-return=""
          checked={selected}
          onChange={(e) => arrange.select(d.id, (e.nativeEvent as MouseEvent).shiftKey === true)}
        />
      )}
      <m.button
        // A dropped Object is hidden under the flying ghost; it comes back without a layout move.
        key={isLanding ? 'landing' : 'settled'}
        {...(isLanding ? {} : { layoutId: `obj-${d.id}` })}
        {...(sliding ? { layout: 'position' as const } : {})}
        {...(on ? { transition: { layout: spring.snappy } } : {})}
        type="button"
        className="stage__obj"
        aria-haspopup={on ? undefined : 'dialog'}
        aria-label={`${d.name}, ${caption}`}
        data-focus-key={`stage:${d.id}`}
        data-focus-id={d.id}
        data-select-surface={on || undefined}
        {...(on ? handleProps : {})}
        onClick={on ? undefined : () => onOpen(d.id, `stage:${d.id}`)}
      >
        <DeviceObject device={d} size={size} />
        {!renaming && <span className="stage__name">{rename.name}</span>}
        <span className="stage__state">{caption}</span>
      </m.button>
      {!on && <PowerToggle device={d} />}
      {renaming && (
        <RenameInput deviceName={d.name} rename={rename} onDone={() => arrange.rename(undefined)} />
      )}
    </li>
  );
}
