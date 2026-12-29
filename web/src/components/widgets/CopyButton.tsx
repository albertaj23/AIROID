// AIROID-owned copy confirm (written from scratch for Nexus; no Watermelon code, see README).
// Copies `text`, then says so in a polite live region for a few seconds. If the clipboard is not
// available (insecure origin, permission), it says that instead, so the user can copy by hand.
import { useEffect, useRef, useState } from 'react';
import { pop } from '../../lib/motion';
import { Icon } from '../icons';

type State = 'idle' | 'copied' | 'failed';

export function CopyButton({
  text,
  label,
  resetMs = 2500,
}: {
  text: string;
  /** Accessible name of the button, e.g. "Copy address http://…". */
  label: string;
  resetMs?: number;
}) {
  const [state, setState] = useState<State>('idle');
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (state === 'idle') return;
    if (state === 'copied') pop(statusRef.current);
    const t = window.setTimeout(() => setState('idle'), resetMs);
    return () => window.clearTimeout(t);
  }, [state, resetMs]);

  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <span className="copy">
      <button type="button" aria-label={label} onClick={() => void copy()}>
        <Icon name={state === 'copied' ? 'check' : 'copy'} />
        {state === 'copied' ? 'Copied' : 'Copy'}
      </button>
      <span
        ref={statusRef}
        role="status"
        className={state === 'failed' ? 'copy__status copy__status--error' : 'copy__status'}
      >
        {state === 'copied'
          ? 'Copied to the clipboard.'
          : state === 'failed'
            ? 'Couldn’t copy. Select the text and copy it yourself.'
            : ''}
      </span>
    </span>
  );
}
