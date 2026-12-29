// The signed-in account in the status capsule: one button (avatar + username) that opens a small
// menu with "Account" and "Sign out" (docs/design 9.1). Menu semantics: Arrow keys move, Home/End,
// Escape closes and returns focus to the button, a click outside or Tab away closes it.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { Icon } from '../icons';
import './shell.css';

export function AccountMenu({ username, onSignOut }: { username: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    const items = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    switch (e.key) {
      case 'Escape':
        e.stopPropagation();
        close(true);
        break;
      case 'ArrowDown':
        go(at + 1);
        break;
      case 'ArrowUp':
        go(at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(items.length - 1);
        break;
      case 'Tab':
        setOpen(false);
        break;
    }
  };

  return (
    <div ref={rootRef} className="acct" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className="capsule__user"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="avatar" aria-hidden="true">
          {username.slice(0, 1)}
        </span>
        <span className="capsule__user-name">{username}</span>
        <span className="acct__caret" aria-hidden="true" />
      </button>
      {open && (
        <div id={menuId} className="acct__menu shell-glass" role="menu" aria-label="Account">
          <Link to="/account" role="menuitem" className="acct__item" onClick={() => close(false)}>
            <Icon name="user" />
            Account
          </Link>
          <button
            type="button"
            role="menuitem"
            className="acct__item"
            onClick={() => {
              close(false);
              onSignOut();
            }}
          >
            <Icon name="logout" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
