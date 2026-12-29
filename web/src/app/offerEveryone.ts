// New device groups are not granted to anyone (ADR-0015): offer the one step that shares a group
// with the accounts in "Everyone".
import type { AppServices } from './services';

export const EVERYONE = 'Everyone';

export async function offerEveryone(
  { api, toasts }: Pick<AppServices, 'api' | 'toasts'>,
  group: { id: string; name: string; networkId?: string | undefined },
): Promise<void> {
  // Each network has its own "Everyone".
  const everyone = async () =>
    (await api.listUserGroups()).items.find(
      (g) => g.name === EVERYONE && g.networkId === group.networkId,
    );
  const grant = async () => {
    // Read again: another admin may have changed the grants since the toast appeared.
    const now = await everyone();
    if (!now) return;
    await api.setUserGroupGrants(now.id, {
      deviceGroupIds: [...new Set([...now.deviceGroupIds, group.id])],
    });
    toasts.push('success', `${group.name} is now shared with ${EVERYONE}.`);
  };
  try {
    const found = await everyone();
    if (!found || found.deviceGroupIds.includes(group.id)) return;
    toasts.push('info', `Members can’t see ${group.name} yet.`, undefined, {
      action: {
        label: `Grant to ${EVERYONE}`,
        run: () =>
          void grant().catch(() =>
            toasts.push('error', `Could not share ${group.name}. Use User groups instead.`),
          ),
      },
    });
  } catch {
    // Only a convenience: the User groups page does the same.
  }
}
