// The chips of one zone, sorted by name. While something is dragged over the zone, a slot opens
// where it will land and the other chips part (Motion `layout`).
import { m } from 'motion/react';
import type { UiDevice } from '../../api/tolerant';
import { useCanManage, useGroups } from '../../app/hooks';
import type { MemberState } from './groupModel';
import { MemberChip } from './MemberChip';
import { byName } from './order';

export function MemberList({
  label,
  members,
  groupId,
  incoming,
  resultOf,
}: {
  label: string;
  members: readonly UiDevice[];
  groupId: string | undefined;
  /** The dragged device that would land here, while it is over this zone. */
  incoming: UiDevice | undefined;
  resultOf?: (deviceId: string) => MemberState | undefined;
}) {
  // The zone's own network; the Ungrouped tray asks about any administered one.
  const admin = useCanManage(useGroups().find((g) => g.id === groupId)?.networkId);
  const sorted = [...members].sort(byName);
  const items = sorted.map((d) => (
    <MemberChip key={d.id} device={d} groupId={groupId} result={resultOf?.(d.id)} />
  ));
  if (incoming && !sorted.some((d) => d.id === incoming.id)) {
    const at = sorted.findIndex((d) => byName(incoming, d) < 0);
    items.splice(
      at < 0 ? items.length : at,
      0,
      <m.li key="slot" className="chip chip--slot" layout="position" initial={false} aria-hidden>
        {incoming.name}
      </m.li>,
    );
  }
  return (
    <div className="group-panel__members" role="group" aria-label={label}>
      {items.length > 0 ? (
        <ul className="chip-list">{items}</ul>
      ) : (
        <p className="zone__hint">
          {admin ? 'No devices here. Drop some in.' : 'No devices here.'}
        </p>
      )}
    </div>
  );
}
