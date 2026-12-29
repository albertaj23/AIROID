import { useState } from 'react';
import { useManagedNetworks, useMemberships } from '../../app/hooks';
import { activeOf } from '../../app/network';

export function useCreateTarget() {
  const networks = useManagedNetworks();
  const [picked, pick] = useState('');
  const id = networks.length === 1 ? networks[0]!.id : networks.find((n) => n.id === picked)?.id;
  return { id, networks, pick, missing: networks.length > 1 && id === undefined };
}
export type CreateTarget = ReturnType<typeof useCreateTarget>;

export const CHOOSE_NETWORK = 'Choose which network this is for.';

/** A network's name, when the account is in several and so needs telling them apart. */
export function useNetworkLabel(): (networkId: string | undefined) => string | undefined {
  const list = activeOf(useMemberships() ?? []);
  return (networkId) => (list.length > 1 ? list.find((n) => n.id === networkId)?.name : undefined);
}
