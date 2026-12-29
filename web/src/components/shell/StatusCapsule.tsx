// Top-centre glass capsule (replaces TopBar): sync state (opens the sync panel with Resync now),
// Search ⌘K, preferences and the account. Phones get a compact bar with the brand (docs/design 9.1).
import { ConnectionIndicator } from '../ConnectionIndicator';
import { Icon } from '../icons';
import { AccountMenu } from './AccountMenu';
import { Brand } from './Brand';
import { NetworkSwitcher } from './NetworkSwitcher';
import { PreferencesMenu } from './PreferencesMenu';
import './shell.css';

export function StatusCapsule({
  compact,
  username,
  onSearch,
  onSignOut,
}: {
  compact: boolean;
  username: string | undefined;
  onSearch: () => void;
  onSignOut: () => void;
}) {
  const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform);
  return (
    <header className={compact ? 'capsule capsule--compact shell-glass' : 'capsule shell-glass'}>
      {compact && (
        <div className="capsule__brand" data-rail-brand>
          <Brand />
        </div>
      )}
      <div className="capsule__sync" data-tour="connection">
        <ConnectionIndicator />
      </div>
      <NetworkSwitcher />
      <button
        type="button"
        className="capsule__search"
        onClick={onSearch}
        aria-label="Search"
        aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}
        aria-haspopup="dialog"
        data-tour="search"
      >
        <Icon name="search" />
        <span className="capsule__search-text" aria-hidden="true">
          Search
        </span>
        <kbd aria-hidden="true">{mac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <div className="capsule__right">
        <PreferencesMenu />
        {!compact && username && <AccountMenu username={username} onSignOut={onSignOut} />}
      </div>
    </header>
  );
}
