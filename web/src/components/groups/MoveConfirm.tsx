// "Move Hall light from Kitchen to Living room?" (docs/design/AIROID_DESIGN.md 18.4, ADR-0011).
// A device is in at most one group, so choosing another group moves it. The server does not ask;
// every picker asks first with this dialog.
//
//   <MoveConfirm deviceName fromName toName onMove onCancel />   the dialog itself
//   const { ask, dialog } = useMoveConfirm();                    promise style, for pickers:
//     if (await ask({ deviceName, fromName, toName })) …         render {dialog} once.
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { GroupDialog } from './GroupDialog';

export interface MoveRequest {
  deviceName: string;
  fromName: string;
  toName: string;
}

export function MoveConfirm({
  deviceName,
  fromName,
  toName,
  onMove,
  onCancel,
}: MoveRequest & { onMove: () => void; onCancel: () => void }) {
  return (
    <GroupDialog
      title={
        <>
          Move <strong>{deviceName}</strong> from <strong>{fromName}</strong> to{' '}
          <strong>{toName}</strong>?
        </>
      }
      confirmLabel="Move"
      onConfirm={onMove}
      onCancel={onCancel}
    >
      <p className="muted small">A device belongs to one group, so it leaves {fromName}.</p>
    </GroupDialog>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its dialog
export function useMoveConfirm(): {
  /** Opens the dialog; resolves true on Move, false on Cancel or Escape. */
  ask: (req: MoveRequest) => Promise<boolean>;
  /** Render this once next to the picker. */
  dialog: ReactNode;
} {
  const [req, setReq] = useState<MoveRequest | undefined>(undefined);
  const resolver = useRef<((ok: boolean) => void) | undefined>(undefined);
  const ask = useCallback((r: MoveRequest) => {
    resolver.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setReq(r);
    });
  }, []);
  const settle = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = undefined;
    setReq(undefined);
  };
  const dialog = req ? (
    <MoveConfirm {...req} onMove={() => settle(true)} onCancel={() => settle(false)} />
  ) : null;
  return { ask, dialog };
}
