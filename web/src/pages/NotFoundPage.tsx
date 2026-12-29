import { Icon } from '../components/icons';
import { NavButton } from '../components/ui/NavButton';

export function NotFoundPage() {
  return (
    <div className="empty panel">
      <span className="empty__art" aria-hidden="true">
        <Icon name="compass" />
      </span>
      <h1>Page not found</h1>
      <p>There’s nothing at this address. It may have moved, or the link may be mistyped.</p>
      <NavButton to="/">Back to the dashboard</NavButton>
    </div>
  );
}
