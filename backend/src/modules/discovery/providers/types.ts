import type {
  AdapterConfig,
  AdapterType,
  Capability,
  DiscoveryCandidate,
  DeviceType,
  StateMap,
} from '@nexus/contracts';

export type DiscoverySource = DiscoveryCandidate['source'];

/** What a provider reports for one device it found. */
export interface CandidateSeed {
  /** Stable per source: re-scanning yields the same key, so a device is never offered twice. */
  key: string;
  name: string;
  type: DeviceType;
  connection: AdapterType;
  capabilities: Capability[];
  adapterConfig: AdapterConfig;
  /** Optional starting values, passed to registration on approval. */
  initialState?: StateMap;
}

/**
 * A discovery mechanism (FR-DISC-01/03/04). MVP: the simulated provider. mDNS, SSDP and MQTT
 * providers implement the same interface later (see ../README.md).
 */
export interface DiscoveryProvider {
  readonly source: DiscoverySource;
  scan(): Promise<CandidateSeed[]>;
}
