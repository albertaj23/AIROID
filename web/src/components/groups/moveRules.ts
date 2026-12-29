// Where devices may be moved (WEB-010): never into another network's group, and only by an admin
// of their network. The hub refuses either; this keeps the UI from offering it.
import type { Group } from '@nexus/contracts';
import { useManagePredicate, useServices } from '../../app/hooks';

export const OTHER_NETWORK = 'Devices can’t move into another network’s group.';
export const MIXED_NETWORKS = 'Choose devices from one network for a group.';

/** The one network these devices are in; `false` when they are from several. */
export function commonNetwork(
  devices: readonly { networkId?: string | undefined }[],
): { networkId: string | undefined } | false {
  const ids = new Set(devices.map((d) => d.networkId));
  return ids.size > 1 ? false : { networkId: devices[0]?.networkId };
}

export function useMoveRules() {
  const { store } = useServices();
  const manage = useManagePredicate();
  const managed = (ids: readonly string[]) => {
    const { byId } = store.getSnapshot();
    const devices = ids.flatMap((id) => byId[id] ?? []);
    return devices.every((d) => manage(d.networkId)) ? devices : undefined;
  };
  return {
    /** Into `group`, or out of any group when there is none. */
    into(ids: readonly string[], group: Group | undefined): boolean {
      const devices = managed(ids);
      return (
        devices !== undefined && (!group || devices.every((d) => d.networkId === group.networkId))
      );
    },
    /** Into a group that does not exist yet. */
    fresh(ids: readonly string[]): boolean {
      const devices = managed(ids);
      return devices !== undefined && commonNetwork(devices) !== false;
    },
  };
}
