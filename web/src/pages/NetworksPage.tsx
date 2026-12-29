import { Link } from 'react-router';
import { useMemberships } from '../app/hooks';
import { EmptyState } from '../components/states';
import { NavButton } from '../components/ui/NavButton';
import '../styles/networks.css';

/** The account's networks, and the way to another one. */
export function NetworksPage() {
  const list = useMemberships() ?? [];
  return (
    <section className="page-b page-networks" aria-labelledby="networks-title">
      <div className="page-head">
        <h1 id="networks-title">Your networks</h1>
        <NavButton to="/welcome?add">Join or create another</NavButton>
      </div>
      {list.length === 0 ? (
        <EmptyState>You are not in a network yet.</EmptyState>
      ) : (
        <ul className="netlist">
          {list.map((n) => (
            <li key={n.id} className="panel">
              <h2 className="netname">
                <Link to={`/networks/${encodeURIComponent(n.id)}`}>{n.name}</Link>
              </h2>
              <p className="muted small">
                {n.status === 'pending'
                  ? 'Waiting for approval'
                  : n.role === 'admin'
                    ? 'You are an admin'
                    : 'You are a member'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
