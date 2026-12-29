// A code just made, shown this once. It lives in the caller's component state only: closing or
// leaving forgets it.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { absoluteTime } from '../../lib/format';
import { lockScroll } from '../../lib/scroll';
import { useModalFocus } from '../useModalFocus';
import { CopyButton } from '../widgets/CopyButton';
import '../../styles/code.css';

export function IssuedCode({
  code,
  what,
  maxUses,
  expiresAt,
}: {
  code: string;
  /** "join code" or "hub code". */
  what: string;
  maxUses: number;
  expiresAt: string;
}) {
  return (
    <div className="issued">
      <output className="issued__code" aria-label={`The ${what}`}>
        {code}
      </output>
      <CopyButton text={code} label={`Copy the ${what}`} />
      <p className="muted small">
        {maxUses === 1 ? 'Works once' : `Works for ${maxUses} people`}, until{' '}
        {absoluteTime(expiresAt)}.
      </p>
      <p className="muted small">
        This is the only time it is shown. Send it to the person yourself; if it is lost, make a new
        one.
      </p>
    </div>
  );
}

/** The dialog a new code is shown in. Closing it forgets the code. */
export function CodeDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box, onClose);
  useEffect(() => lockScroll(), []);
  return (
    <div className="modal-backdrop">
      <div ref={box} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="netname">
          {title}
        </h2>
        {children}
        <div className="modal__actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
