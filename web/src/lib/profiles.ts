import type { CreateDeviceRequest, SimulatorProfile } from '@nexus/contracts';

/**
 * Builds POST /devices from a server-provided simulator profile (ADR-0007 §6: clients never
 * hard-code capability sets). The profile id goes into adapterConfig so the simulator adapter
 * knows which behaviour to run.
 */
export function createRequestFromProfile(
  profile: SimulatorProfile,
  name: string,
  groupIds: readonly string[] = [],
): CreateDeviceRequest {
  const req: CreateDeviceRequest = {
    name: name.trim() || profile.defaultName,
    type: profile.type,
    connection: 'simulator',
    capabilities: profile.capabilities,
    adapterConfig: { ...profile.defaultConfig, profile: profile.profile },
    initialState: profile.defaultState,
  };
  if (groupIds.length) req.groupIds = [...groupIds];
  return req;
}
