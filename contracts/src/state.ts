import { z } from 'zod';
import { CapabilityName } from './capability.js';
import { DeviceId, ScalarValue, Timestamp } from './common.js';
import { named } from './registry.js';

/** capability name -> value. */
export const StateMap = named('StateMap', z.record(CapabilityName, ScalarValue));
export type StateMap = z.infer<typeof StateMap>;

/**
 * Device state (ADR-0004, NFR-REL-04).
 * - reported: confirmed by the device.
 * - desired: requested by a command, not yet confirmed (empty when nothing is pending).
 * - version: +1 on every reported-state or status change. Clients keep the highest version.
 */
export const DeviceState = named(
  'DeviceState',
  z.object({
    deviceId: DeviceId,
    version: z.number().int().nonnegative(),
    reported: StateMap,
    desired: StateMap,
    updatedAt: Timestamp,
  }),
);
export type DeviceState = z.infer<typeof DeviceState>;
