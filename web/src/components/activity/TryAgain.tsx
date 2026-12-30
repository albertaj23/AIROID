import { useState } from 'react';
import { useCapabilityCommand } from '../../app/useCapabilityCommand';
import type { Retry } from '../../lib/activity/retry';
import { ConfirmDialog } from '../ConfirmDialog';
import { FormError } from '../FormError';

/** Sends a failed command again, as a new command. */
export function TryAgain({
  deviceId,
  deviceName,
  retry,
}: {
  deviceId: string;
  deviceName: string;
  retry: Retry;
}) {
  const cmd = useCapabilityCommand(deviceId);
  const [asking, setAsking] = useState(false);
  const busy = cmd.status === 'sending' || cmd.status === 'pending';
  return (
    <div className="activity-retry">
      <button
        type="button"
        className="btn-primary"
        aria-label={`Try again: ${deviceName}`}
        disabled={busy}
        onClick={() => (retry.confirm ? setAsking(true) : cmd.send(retry.request))}
      >
        Try again
      </button>
      <span role="status" className="muted small">
        {busy ? 'Trying…' : cmd.status === 'succeeded' ? 'Done' : ''}
      </span>
      <FormError message={cmd.error} />
      {asking && (
        <ConfirmDialog
          title={`Unlock ${deviceName}?`}
          confirmLabel="Slide to unlock"
          tone="unlock"
          errorLabel="Failed. Slide to retry"
          onConfirm={() => {
            cmd.send(retry.request);
            setAsking(false);
            return Promise.resolve();
          }}
          onCancel={() => setAsking(false)}
        >
          <p>This asks {deviceName} to unlock now.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
