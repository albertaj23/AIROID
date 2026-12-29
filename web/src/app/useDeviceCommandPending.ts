import { useIsMutating } from '@tanstack/react-query';
import { useStoreSnapshot } from './hooks';

/** The mutation key of every command sent to one device (see useCapabilityCommand). */
export const commandMutationKey = (deviceId: string) => ['command', deviceId] as const;

/** True while any command of the device is being sent or has no final result yet. */
export function useDeviceCommandPending(deviceId: string): boolean {
  const sending = useIsMutating({ mutationKey: commandMutationKey(deviceId) }) > 0;
  const { commands } = useStoreSnapshot();
  return (
    sending ||
    Object.values(commands).some((c) => c.deviceId === deviceId && c.status === 'pending')
  );
}
