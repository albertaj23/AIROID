import { z } from 'zod';
import { CapabilityList } from './capability.js';
import { AdapterConfig, DeviceType } from './device.js';
import { named } from './registry.js';
import { StateMap } from './state.js';

/** A built-in simulator profile. Clients build "add device" forms from these (FR-SIM-02). */
export const SimulatorProfile = named(
  'SimulatorProfile',
  z.object({
    profile: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    type: DeviceType,
    defaultName: z.string(),
    capabilities: CapabilityList,
    defaultState: StateMap,
    defaultConfig: AdapterConfig,
  }),
);
export type SimulatorProfile = z.infer<typeof SimulatorProfile>;

export const SimulatorProfileList = named(
  'SimulatorProfileList',
  z.object({ items: z.array(SimulatorProfile) }),
);

/** POST /simulator/devices/:id/connectivity — take a simulated device online/offline (FR-SIM-05). */
export const SimConnectivityRequest = named(
  'SimConnectivityRequest',
  z.strictObject({ online: z.boolean() }),
);
