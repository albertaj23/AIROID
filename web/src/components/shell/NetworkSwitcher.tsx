// The network switcher in the status capsule, for accounts in more than one network. A plain
// <select>: keyboard, screen reader and phone picker come with it.
import { useAuth, useMemberships, useNetworkScope, useServices } from '../../app/hooks';
import { activeOf } from '../../app/network';
import { ALL_NETWORKS } from '../../app/networkScope';

export function NetworkSwitcher() {
  const { scope } = useServices();
  const { user } = useAuth();
  const list = activeOf(useMemberships() ?? []);
  const chosen = useNetworkScope();
  if (!user || list.length < 2) return null;
  return (
    <label className="netswitch">
      <span className="visually-hidden">Network shown</span>
      <select value={chosen ?? ALL_NETWORKS} onChange={(e) => scope.set(user.id, e.target.value)}>
        <option value={ALL_NETWORKS}>All networks</option>
        {list.map((n) => (
          <option key={n.id} value={n.id}>
            {n.name}
          </option>
        ))}
      </select>
    </label>
  );
}
