import type { CommandRecord, CommandRequest } from '@nexus/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { errorMessage, isApiError } from '../api/errors';
import { pulseBus } from '../components/ambient/pulseBus';
import { irisBus } from '../components/brand/irisBus';
import { isRetryableCommandError } from '../lib/idempotency';
import { commandStatusText } from '../lib/format';
import { useCommandRecord, useServices } from './hooks';
import { queryKeys } from './services';
import { commandMutationKey } from './useDeviceCommandPending';

export type CommandUiStatus = 'idle' | 'sending' | 'pending' | 'succeeded' | 'failed';

const FAILED = new Set<CommandRecord['status']>(['failed', 'timed_out', 'rejected']);

/** Message for 409 CONFLICT: the key was already used for a different command (CCR-REV-001). */
export const CONFLICT_MESSAGE =
  'The hub already received a different command with this request id. Nothing was changed; try again.';

/**
 * Sends commands for one control and tracks their outcome. The final CommandRecord comes from
 * the POST response (200) or, for a 202, from the command:result realtime message via the store.
 *
 * Idempotency (CCR-REV-001): every call to `send` (one user action) gets a fresh key. The key is
 * part of the mutation's variables, so React Query's automatic retries after a network error or
 * timeout resend the very same body, and the hub answers with the original command instead of
 * running it again. A new click never reuses a key.
 */
export function useCapabilityCommand(deviceId: string) {
  const { api, store, notifyCommand, newIdempotencyKey, commandRetry } = useServices();
  const qc = useQueryClient();
  const [commandId, setCommandId] = useState<string | undefined>(undefined);
  const mutation = useMutation({
    mutationKey: commandMutationKey(deviceId),
    mutationFn: (req: CommandRequest) => api.executeCommand(deviceId, req),
    // `failures` is 0 after the first failure.
    retry: (failures, err) => failures < commandRetry.retries && isRetryableCommandError(err),
    retryDelay: (failures) => commandRetry.delayMs(failures),
    onMutate: () => setCommandId(undefined),
    onSuccess: async (rec) => {
      store.applyCommand(rec);
      setCommandId(rec.id);
      notifyCommand(rec);
      void qc.invalidateQueries({ queryKey: queryKeys.commands(deviceId) });
      const held = store.versionOf(deviceId) ?? -1;
      if (
        rec.status === 'succeeded' &&
        rec.resultVersion !== undefined &&
        held < rec.resultVersion
      ) {
        // Realtime normally delivers the new state first; fetch it if it has not arrived yet.
        try {
          store.applyState(await api.getDeviceState(deviceId));
        } catch {
          /* realtime or the next snapshot will catch up */
        }
      }
    },
  });
  const live = useCommandRecord(commandId);
  const record = live ?? mutation.data;

  let error: string | undefined;
  if (isApiError(mutation.error) && mutation.error.code === 'CONFLICT') error = CONFLICT_MESSAGE;
  else if (mutation.error) error = errorMessage(mutation.error);
  else if (record && FAILED.has(record.status)) {
    error = record.error?.message ?? commandStatusText(record.status);
  }

  let status: CommandUiStatus = 'idle';
  if (mutation.isPending) status = 'sending';
  else if (mutation.error) status = 'failed';
  else if (record) {
    status =
      record.status === 'pending'
        ? 'pending'
        : record.status === 'succeeded'
          ? 'succeeded'
          : 'failed';
  }

  // The Pulse and the Iris follow the real outcome only: `settled` is the one place that tells them.
  const pulseId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = pulseId.current;
    if (!id || (status !== 'succeeded' && status !== 'failed')) return;
    pulseId.current = undefined;
    const result = status === 'succeeded' ? 'ok' : 'fail';
    pulseBus.resolve(id, result);
    irisBus.commandResult(result);
  }, [status]);

  /** One user action: a fresh idempotency key, reused only by the automatic retries above. */
  const send = (req: CommandRequest) => {
    const idempotencyKey = newIdempotencyKey();
    pulseId.current = idempotencyKey;
    pulseBus.sendToDevice(deviceId, idempotencyKey);
    mutation.mutate({ ...req, idempotencyKey });
  };

  return { send, status, error, record };
}
