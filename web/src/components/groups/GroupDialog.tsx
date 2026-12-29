// A small modal for the group flows (move; large action, confirmed by a slide). Same rules as ConfirmDialog:
// role=alertdialog, focus trap and Escape through useModalFocus, focus starts on Cancel.
import '../../styles/groups.css';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { SlideToConfirm } from '../ui/SlideToConfirm';
import { useModalFocus } from '../useModalFocus';

export function GroupDialog({
  title,
  children,
  confirmLabel,
  slide,
  onConfirm,
  onCancel,
}: {
  title: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  /** Confirm by sliding instead of a button (large actions, design 21.2). */
  slide?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onCancel);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div className="modal-backdrop">
      <div
        ref={boxRef}
        className="modal group-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="group-dialog__title">
          {title}
        </h2>
        {children && <div className="modal__body">{children}</div>}
        <div className={slide ? 'modal__actions modal__actions--slide' : 'modal__actions'}>
          {slide && (
            <SlideToConfirm
              label={confirmLabel}
              successLabel="Sent"
              onConfirm={async () => onConfirm()}
            />
          )}
          <button type="button" ref={cancelRef} onClick={onCancel}>
            Cancel
          </button>
          {!slide && (
            <button type="button" className="btn-primary" onClick={onConfirm}>
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
