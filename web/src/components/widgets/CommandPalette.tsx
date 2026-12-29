// AIROID-owned command search (written from scratch for Nexus; no Watermelon code, see README).
// A modal combobox: type to filter, Arrow keys to move, Enter to run, Escape to close. Focus
// moves to the input on open and returns to whatever had it before on close.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../icons';
import { filterCommands, type Command } from './commands';

export function CommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean;
  onClose: () => void;
  commands: readonly Command[];
}) {
  if (!open) return null;
  return <PaletteDialog onClose={onClose} commands={commands} />;
}

function PaletteDialog({
  onClose,
  commands,
}: {
  onClose: () => void;
  commands: readonly Command[];
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);
  const current = Math.min(active, Math.max(results.length - 1, 0));

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  useEffect(() => {
    document.getElementById(optionId(current))?.scrollIntoView?.({ block: 'nearest' });
    // optionId is derived from listId, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  function runAt(i: number) {
    const cmd = results[i];
    if (!cmd) return;
    onClose();
    cmd.run();
  }

  function onKeyDown(e: KeyboardEvent) {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive(results.length ? (current + 1) % results.length : 0);
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive(results.length ? (current - 1 + results.length) % results.length : 0);
        break;
      case 'Home':
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
        e.preventDefault();
        setActive(Math.max(results.length - 1, 0));
        break;
      case 'Enter':
        e.preventDefault();
        runAt(current);
        break;
      case 'Escape':
        e.preventDefault();
        onClose();
        break;
      case 'Tab':
        // The input is the only focusable element; keep focus inside the dialog.
        e.preventDefault();
        break;
    }
  }

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="palette__search">
          <Icon name="search" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search pages, devices and actions"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results.length ? optionId(current) : undefined}
            placeholder="Search pages, devices and actions…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
        </div>
        {results.length === 0 ? (
          <p className="palette__empty" role="status">
            Nothing matches “{query.trim()}”.
          </p>
        ) : (
          <ul id={listId} className="palette__list" role="listbox" aria-label="Results">
            {results.map((c, i) => {
              const header = i === 0 || results[i - 1]?.group !== c.group ? c.group : null;
              return (
                <li key={c.id} role="presentation">
                  {header && (
                    <div className="palette__group" aria-hidden="true">
                      {header}
                    </div>
                  )}
                  <div
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === current}
                    className="palette__option"
                    onMouseMove={() => setActive(i)}
                    onClick={() => runAt(i)}
                  >
                    {c.icon && <Icon name={c.icon} />}
                    <span>{c.label}</span>
                    {c.hint && <span className="palette__hint">{c.hint}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="palette__foot" aria-hidden="true">
          <span>↑↓ move</span>
          <span>Enter open</span>
          <span>Esc close</span>
        </div>
      </div>
    </div>
  );
}
