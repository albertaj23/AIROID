// The "New group" cluster at the end of the Stage while arranging (19.4): a drop asks for a name,
// then creates the group with the dropped devices.
import { m } from 'motion/react';
import { useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useServices } from '../../app/hooks';
import { useMoveRules } from '../groups/moveRules';
import { spring } from '../../lib/motionTokens';
import { useDropZone } from '../dnd';
import { useDndController } from '../dnd';
import { BorderBeam } from '../ui/BorderBeam';
import { NEW_GROUP_ID, useArrange } from './arrangeContext';
import { landingSlot } from './clusterLayout';
import { LandingSlot } from './LandingSlot';
import { useDraggedDevices, useDragging, useStageResize } from './useDraggedDevices';

export function NewGroupCluster({ weight }: { weight: number | undefined }) {
  const arrange = useArrange();
  const { pending, error } = arrange;
  const { store } = useServices();
  const controller = useDndController();
  const rules = useMoveRules();
  const [name, setName] = useState('');
  const { attach, zoneProps, active, isOver } = useDropZone({
    id: NEW_GROUP_ID,
    label: 'New group',
    accepts: (ids) => ids.length > 0 && rules.fresh(ids),
    onDrop: (ids) => arrange.setPending(ids),
    describeDrop: () => 'Name the new group. Press Enter to create it, Escape to cancel.',
  });
  const dragged = useDraggedDevices();
  // A new group has no members yet: every dragged device arrives.
  const landing = isOver ? landingSlot([], dragged) : undefined;
  const sliding = useDragging();
  const element = useRef<HTMLLIElement | null>(null);
  useStageResize(element, landing);
  const names = (pending ?? []).map((id) => store.getSnapshot().byId[id]?.name ?? 'device');
  const count = names.length === 1 ? '1 device' : `${names.length} devices`;
  const close = () => {
    setName('');
    arrange.setPending(undefined);
  };
  const cancel = () => {
    controller.announce(`Cancelled. ${names.length === 1 ? names[0] : count} not moved.`);
    close();
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    const newGroupName = name.trim();
    if (!newGroupName || !pending) return;
    close();
    void arrange.move(pending, { newGroupName });
  };
  return (
    <m.li
      ref={(el) => {
        element.current = el;
        attach(el);
      }}
      layout={sliding ? 'position' : false}
      transition={{ layout: spring.snappy }}
      {...zoneProps}
      className="cluster cluster--new"
      role="group"
      aria-label="New group"
      data-cluster={NEW_GROUP_ID}
      data-active={active || undefined}
      data-over={isOver || undefined}
      style={weight === undefined ? undefined : ({ '--w': weight } as CSSProperties)}
    >
      {isOver && <BorderBeam />}
      <header className="cluster__head">
        <h3 className="cluster__title">New group</h3>
      </header>
      {error?.zoneId === NEW_GROUP_ID && (
        <p className="cluster__error error" role="alert">
          Could not move: {error.message}
        </p>
      )}
      {pending ? (
        <form
          className="form cluster__form"
          aria-label="Name the new group"
          onSubmit={create}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancel();
            }
          }}
        >
          <label className="field">
            <span>Group name</span>
            <input
              autoFocus
              required
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <p className="muted small">With {names.join(', ')}</p>
          <div className="actions">
            <button type="submit" className="btn-primary">
              Create with {count}
            </button>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        !landing && <p className="cluster__hint">Drop devices here to start a group</p>
      )}
      {landing && (
        <ul className="cluster__row" aria-label="New group devices">
          <LandingSlot name={landing.name} more={landing.more} />
        </ul>
      )}
      <span className="cluster__floor" aria-hidden="true" />
    </m.li>
  );
}
