import { useEffect, useId, useRef, type ReactNode } from 'react';
import { lockScroll } from '../lib/scroll';
import { FormError } from './FormError';
import { SlideToConfirm, type SlideTone } from './ui/SlideToConfirm';
import type { SlideIconName } from './ui/SlideIcon';
import { useModalFocus } from './useModalFocus';

interface Props {
  title: string;
  children: ReactNode;
  /** The slider's text and accessible name, e.g. "Slide to delete group". */
  confirmLabel: string;
  busyLabel?: string;
  successLabel?: string;
  /** Short text for the slider after a failure; the full message is `error`, above it. */
  errorLabel?: string;
  icon?: SlideIconName;
  /** What the slide does; destructive unless said otherwise. */
  tone?: SlideTone;
  busy?: boolean;
  error?: string | undefined;
  /** Rejecting shows the slider's error state and lets the person try again. */
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
}

/**
 * Modal confirmation for destructive actions (design 21.2): confirming takes a slide (or a held
 * Enter). Escape cancels; focus starts on Cancel.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  busyLabel,
  successLabel,
  errorLabel = 'Failed. Slide to retry',
  icon,
  tone = 'danger',
  busy,
  error,
  onConfirm,
  onCancel,
}: Props) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onCancel);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  useEffect(() => lockScroll(), []);
  return (
    <div className="modal-backdrop">
      <div
        ref={boxRef}
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId}>{title}</h2>
        <div className="modal__body">{children}</div>
        <FormError message={error} />
        <div className="modal__actions modal__actions--slide">
          <SlideToConfirm
            tone={tone}
            label={confirmLabel}
            errorLabel={errorLabel}
            onConfirm={onConfirm}
            {...(icon && { icon })}
            {...(busyLabel && { loadingLabel: busyLabel })}
            {...(successLabel && { successLabel })}
          />
          <button type="button" ref={cancelRef} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
