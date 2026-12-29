// The `?` overlay: the keyboard shortcuts of the device surfaces.
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from '../useModalFocus';
import './selection.css';

const KEYS: readonly (readonly [string, string])[] = [
  ['Click', 'Select one device'],
  ['Shift + click', 'Select a range'],
  ['Cmd/Ctrl + click', 'Add or remove one'],
  ['Arrow keys', 'Move and select (Shift extends, Cmd/Ctrl only moves)'],
  ['Cmd/Ctrl + A', 'Select all in this group or section'],
  ['Enter', 'Open the device'],
  ['F2', 'Rename the device'],
  ['Delete or Backspace', 'Delete the selected devices'],
  ['Escape', 'Clear the selection'],
  ['?', 'Show these shortcuts'],
];

const MANAGE_KEYS = new Set(['F2', 'Delete or Backspace']);

export function ShortcutsHelp({ manage, onClose }: { manage: boolean; onClose: () => void }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useModalFocus(box, onClose);
  useEffect(() => close.current?.focus(), []);
  return createPortal(
    <div className="modal-backdrop">
      <div
        ref={box}
        className="modal shortcuts"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId}>Keyboard shortcuts</h2>
        <dl className="shortcuts__list">
          {KEYS.filter(([key]) => manage || !MANAGE_KEYS.has(key)).map(([key, what]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <div className="modal__actions">
          <button ref={close} type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
