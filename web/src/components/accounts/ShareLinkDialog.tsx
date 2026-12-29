import { useEffect, useId, useRef, useState } from 'react';
import { useEscape } from '../../lib/useEscape';
import { useModalFocus } from '../useModalFocus';
import { absoluteTime } from '../../lib/format';

export interface SharedLink {
  /** Who it is for. */
  name: string;
  kind: 'invite' | 'reset';
  link: string;
  expiresAt: string;
}

/**
 * Without a mail transport the hub returns a join or reset link exactly once (ADR-0014). It lives
 * only in this dialog's props; closing the dialog forgets it.
 */
export function ShareLinkDialog({ shared, onClose }: { shared: SharedLink; onClose: () => void }) {
  const titleId = useId();
  useEscape(onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const what = shared.kind === 'invite' ? 'Invitation link' : 'Password reset link';

  async function onCopy() {
    try {
      // navigator.clipboard needs a secure context; a hub on a LAN address is plain http.
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(shared.link);
      else {
        inputRef.current?.select();
        if (!document.execCommand?.('copy')) throw new Error('copy refused');
      }
      setCopy('copied');
    } catch {
      inputRef.current?.select();
      setCopy('failed');
    }
  }

  return (
    <div className="modal-backdrop">
      <div
        ref={boxRef}
        className="modal modal--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId}>
          {what} for {shared.name}
        </h2>
        <p>
          Send it to them yourself. It works once, until {absoluteTime(shared.expiresAt)}, and is
          shown only now.
        </p>
        <div className="share-link">
          <label className="field">
            <span>{what}</span>
            <input
              ref={inputRef}
              readOnly
              className="mono"
              value={shared.link}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <button type="button" className="btn-primary" onClick={() => void onCopy()}>
            Copy link
          </button>
        </div>
        <p role="status" className="small">
          {copy === 'copied'
            ? 'Copied.'
            : copy === 'failed'
              ? 'Could not copy automatically: the link is selected, press Cmd+C or Ctrl+C.'
              : ''}
        </p>
        <div className="modal__actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
