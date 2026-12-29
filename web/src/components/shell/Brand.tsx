// The brand link. The Iris is the logo; it lives here (Rail header, compact bar) on every route
// except Overview, which hosts the Iris in its Stage and Dock (ledger UI2-06, host rule). Only
// one Iris may be mounted at a time, so on Overview this shows the wordmark alone.
import { NavLink } from 'react-router';
import { Iris } from '../brand/Iris';
import { useIrisHost } from '../brand/IrisHost';

export function Brand() {
  const hosted = useIrisHost();
  return (
    // Hosted (Overview): the link has no visible mark and a collapsed name, so it would be a
    // focus stop with nothing to see. The rail's Overview link is the keyboard route home.
    <NavLink
      to="/"
      end
      className="brand"
      aria-label="AIROID home"
      tabIndex={hosted ? -1 : undefined}
    >
      {!hosted && (
        <span className="brand__mark">
          {/* Not a nested button: the whole brand is already a link. */}
          <Iris size="sm" showWordmark={false} interactive={false} />
        </span>
      )}
      <span className="brand__name">AIROID</span>
    </NavLink>
  );
}
