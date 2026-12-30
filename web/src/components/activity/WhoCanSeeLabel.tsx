import type { MyNetwork } from '@nexus/contracts';
import { Link } from 'react-router';
import { useCanManage } from '../../app/hooks';
import { Icon } from '../icons';

const TEXT = {
  members: (name: string) => `Everyone in ${name} can see this`,
  chosen: (name: string) => `Chosen people in ${name} can see this`,
  admins: (name: string) => `Only admins of ${name} can see this`,
} as const;

/** Says who can read the page; for an admin it leads to the setting. */
export function WhoCanSeeLabel({ network }: { network: MyNetwork }) {
  const admin = useCanManage(network.id);
  const access = network.activityAccess;
  // A hub that does not say (before 2.4.0) has no setting to point at.
  if (!access || !(access in TEXT)) return null;
  const text = TEXT[access](network.name);
  return admin ? (
    <Link className="who" to={`/networks/${network.id}`}>
      <Icon name="users" />
      {text}
    </Link>
  ) : (
    <p className="who">
      <Icon name="users" />
      {text}
    </p>
  );
}
