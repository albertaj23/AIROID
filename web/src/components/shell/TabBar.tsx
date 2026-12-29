// Phone navigation: a floating glass dock of labelled tabs plus a More sheet with the remaining destinations,
// account and sign-out. Adapted from PlaySync web/src/components/shell/TabBar.tsx and
// MoreSheet.tsx (owner's repository).
import { m } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { Icon } from '../icons';
import { ADMIN_NAV, NAV_ITEMS, isNavCurrent, type Nav } from './nav';
import './shell.css';

export function TabBar({
  isAdmin,
  nav = { main: NAV_ITEMS, admin: isAdmin ? ADMIN_NAV : [] },
  username,
  onSignOut,
}: {
  isAdmin?: boolean;
  /** The destinations for this account (nav.ts `navFor`). */
  nav?: Nav;
  username: string | undefined;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const { pathname } = loc;

  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        moreRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const extra = nav.main.filter((i) => !i.tab);
  const inMore = [...extra, ...nav.admin, { to: '/account' }].some((i) =>
    pathname.startsWith(i.to),
  );

  return (
    <>
      {open && <div className="sheet-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      {open && (
        <div
          ref={sheetRef}
          id="more-sheet"
          className="more-sheet shell-glass"
          role="dialog"
          aria-label="More"
        >
          <nav aria-label="More">
            <ul className="nav-list">
              {extra.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} className="nav-link" onClick={() => setOpen(false)}>
                    <Icon name={item.icon} />
                    {item.label}
                  </NavLink>
                </li>
              ))}
              {username && (
                <li>
                  <NavLink to="/account" className="nav-link" onClick={() => setOpen(false)}>
                    <Icon name="user" />
                    {username}
                  </NavLink>
                </li>
              )}
            </ul>
          </nav>
          {nav.admin.length > 0 && (
            <nav aria-label="Admin">
              <p className="nav-label" aria-hidden="true">
                Admin
              </p>
              <ul className="nav-list">
                {nav.admin.map((item) => (
                  <li key={item.to}>
                    <NavLink to={item.to} className="nav-link" onClick={() => setOpen(false)}>
                      <Icon name={item.icon} />
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <div className="more-sheet__actions">
            <button type="button" onClick={onSignOut}>
              <Icon name="logout" />
              Sign out
            </button>
          </div>
        </div>
      )}
      <nav aria-label="Main" className="tabbar dock shell-glass">
        <ul>
          {nav.main
            .filter((i) => i.tab)
            .map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  className={isNavCurrent(item, loc) ? 'tab active' : 'tab'}
                  aria-current={isNavCurrent(item, loc) ? 'page' : undefined}
                >
                  {isNavCurrent(item, loc) && (
                    <m.span
                      layoutId="dock-indicator"
                      className="dock__indicator"
                      aria-hidden="true"
                    />
                  )}
                  <Icon name={item.icon} />
                  {item.label}
                </Link>
              </li>
            ))}
          <li>
            <button
              ref={moreRef}
              type="button"
              className={inMore ? 'tab active' : 'tab'}
              aria-expanded={open}
              aria-controls="more-sheet"
              onClick={() => setOpen((o) => !o)}
            >
              <Icon name="more" />
              More
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
