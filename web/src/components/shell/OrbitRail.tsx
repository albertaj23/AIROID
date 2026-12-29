// Desktop navigation (>= 1024 px): a floating glass pill that overlays the content. Collapsed it
// is 64 px (icons, tooltips, aria-labels); it expands on hover or keyboard focus after 120 ms, or
// stays expanded when pinned. The ember indicator slides between items (docs/design 9.1).
import { m } from 'motion/react';
import { useEffect, useRef, useState, type FocusEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { Icon } from '../icons';
import { Brand } from './Brand';
import { isNavCurrent, type Nav, type NavItem } from './nav';
import { readRailPinned, writeRailPinned } from './railState';
import './shell.css';

const EXPAND_DELAY_MS = 120;

function RailItem({ item }: { item: NavItem }) {
  const label = item.label;
  const loc = useLocation();
  const current = isNavCurrent(item, loc);
  return (
    <li>
      <Link
        to={item.to}
        className={current ? 'rail__link active' : 'rail__link'}
        aria-current={current ? 'page' : undefined}
        aria-label={label}
        data-tip={label}
      >
        {current && (
          <m.span layoutId="rail-indicator" className="rail__indicator" aria-hidden="true" />
        )}
        <Icon name={item.icon} />
        <span className="rail__text" aria-hidden="true">
          {label}
        </span>
      </Link>
    </li>
  );
}

export function OrbitRail({ nav }: { nav: Nav }) {
  const [pinned, setPinned] = useState(readRailPinned);
  const [open, setOpen] = useState(false);
  const pointerRef = useRef(false);
  const wantRef = useRef({ hover: false, focus: false });
  const timerRef = useRef<number | undefined>(undefined);

  // Expand 120 ms after hover/focus starts; collapse at once when both end.
  const want = (part: 'hover' | 'focus', on: boolean) => {
    wantRef.current[part] = on;
    window.clearTimeout(timerRef.current);
    if (wantRef.current.hover || wantRef.current.focus) {
      timerRef.current = window.setTimeout(() => setOpen(true), EXPAND_DELAY_MS);
    } else {
      setOpen(false);
    }
  };
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const expanded = pinned || open;
  const togglePin = () =>
    setPinned((p) => {
      writeRailPinned(!p);
      return !p;
    });

  const onFocus = () => {
    // A mouse click also focuses a link; hover already handles that, so only keyboard focus counts.
    if (!pointerRef.current) want('focus', true);
  };
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) want('focus', false);
  };

  return (
    <aside
      className="rail shell-glass"
      aria-label="Primary"
      data-expanded={expanded}
      data-pinned={pinned}
      onPointerEnter={() => want('hover', true)}
      onPointerLeave={() => want('hover', false)}
      onPointerDown={() => {
        pointerRef.current = true;
      }}
      onKeyDown={() => {
        pointerRef.current = false;
      }}
      onPointerUp={() => {
        pointerRef.current = false;
      }}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <div className="rail__head" data-rail-brand>
        <Brand />
      </div>
      <nav aria-label="Main" className="rail__group">
        <ul className="rail__list">
          {nav.main.map((item) => (
            <RailItem key={item.to} item={item} />
          ))}
        </ul>
      </nav>
      <hr className="rail__divider" />
      <ul className="rail__list">
        <RailItem item={{ to: '/account', label: 'Account', icon: 'user' }} />
      </ul>
      {nav.admin.length > 0 && (
        <nav aria-label="Admin" className="rail__group">
          <ul className="rail__list">
            {nav.admin.map((item) => (
              <RailItem key={item.to} item={item} />
            ))}
          </ul>
        </nav>
      )}
      <button
        type="button"
        className="rail__pin"
        onClick={togglePin}
        aria-pressed={pinned}
        aria-label={pinned ? 'Unpin navigation' : 'Pin navigation open'}
        data-tip={pinned ? 'Unpin' : 'Pin open'}
      >
        <Icon name="panel" />
        <span className="rail__text" aria-hidden="true">
          {pinned ? 'Unpin' : 'Pin open'}
        </span>
      </button>
    </aside>
  );
}
