// The in-place name editor. Enter saves, Escape or leaving the field cancels. Afterwards focus goes
// to the `[data-rename-return]` element of the surrounding `[data-rename-host]`.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { useCanManage } from '../../app/hooks';
import { useRename, type Rename } from '../../app/useRename';
import './selection.css';

export function RenameInput({
  deviceName,
  rename,
  onDone,
}: {
  deviceName: string;
  rename: Rename;
  onDone: () => void;
}) {
  const [value, setValue] = useState(rename.name);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    done.current = false;
    input.current?.focus();
    input.current?.select();
  }, []);

  const finish = (refocus: boolean) => {
    done.current = true;
    const host = input.current?.closest('[data-rename-host]');
    onDone();
    if (refocus) {
      window.setTimeout(() => host?.querySelector<HTMLElement>('[data-rename-return]')?.focus());
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    // Keep the key from the sheet or page around the field.
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      rename.reset();
      finish(true);
    } else if (rename.save(value)) finish(true);
  };

  return (
    <span className="rename" data-dnd-nodrag="">
      <input
        ref={input}
        className="rename__input"
        type="text"
        aria-label={`Name of ${deviceName}`}
        aria-invalid={rename.error ? true : undefined}
        maxLength={64}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (done.current) return;
          rename.reset();
          finish(false);
        }}
      />
      {rename.error && (
        <span className="rename__error error" role="alert">
          {rename.error}
        </span>
      )}
    </span>
  );
}

/** A heading's name: click it (or press F2) to rename. */
export function InlineName({ device }: { device: UiDevice }) {
  const rename = useRename(device);
  const [editing, setEditing] = useState(false);
  const manage = useCanManage(device.networkId);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!manage || e.key !== 'F2' || e.defaultPrevented) return;
      e.preventDefault();
      setEditing(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [manage]);
  if (!manage) return <>{device.name}</>;
  return (
    <span className="rename-host" data-rename-host="">
      {editing ? (
        <RenameInput deviceName={device.name} rename={rename} onDone={() => setEditing(false)} />
      ) : (
        <button
          type="button"
          className="rename__name"
          title="Rename (F2)"
          aria-keyshortcuts="F2"
          aria-busy={rename.saving || undefined}
          data-rename-return=""
          onClick={() => {
            rename.reset();
            setEditing(true);
          }}
        >
          {rename.name}
        </button>
      )}
      {!editing && rename.error && (
        <span className="rename__error error" role="alert">
          {rename.error}
        </span>
      )}
    </span>
  );
}
