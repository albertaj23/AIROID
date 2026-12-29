/**
 * Simulated discovery (FR-DISC-02, EXECUTION_PLAN §4.8): "finds" one virtual device per simulator
 * profile. The set is deterministic and every candidate has a stable key, so re-scanning never
 * duplicates a candidate. Nothing becomes a device until it is approved (FR-DISC-05).
 */
import { SIMULATOR_PROFILES } from '../../../adapters/simulator/index.js';
import type { CandidateSeed, DiscoveryProvider } from './types.js';

/** Friendly names for the virtual devices found on the "network". */
export const SIMULATED_DEVICE_NAMES: Record<string, string> = {
  light: 'Living Room Light',
  plug: 'Kitchen Plug',
  thermostat: 'Hallway Thermostat',
  sensor: 'Garden Sensor',
  speaker: 'Office Speaker',
};

export interface SimulatedDiscoveryOptions {
  /** Restrict to these profiles (default: all built-in profiles). */
  profiles?: string[];
}

export function simulatedDiscoveryProvider(
  opts: SimulatedDiscoveryOptions = {},
): DiscoveryProvider {
  const wanted = (p: string) => !opts.profiles || opts.profiles.includes(p);
  return {
    source: 'simulator',
    async scan(): Promise<CandidateSeed[]> {
      return SIMULATOR_PROFILES.filter((p) => wanted(p.profile)).map((p) => ({
        key: `sim-${p.profile}`,
        name: SIMULATED_DEVICE_NAMES[p.profile] ?? p.defaultName,
        type: p.type,
        connection: 'simulator',
        capabilities: structuredClone(p.capabilities),
        adapterConfig: { ...p.defaultConfig },
        initialState: { ...p.defaultState },
      }));
    },
  };
}
