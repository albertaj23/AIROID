import { z } from 'zod';
import { CapabilityList } from './capability.js';
import { CandidateId, DisplayName, GroupId, NetworkId, Timestamp } from './common.js';
import { AdapterConfig, AdapterType, DeviceType } from './device.js';
import { named } from './registry.js';

export const DiscoverySource = named(
  'DiscoverySource',
  z.enum(['simulator', 'mdns', 'ssdp', 'mqtt']),
);

/** A device found by discovery. It is not manageable until approved (FR-DISC-05). */
export const DiscoveryCandidate = named(
  'DiscoveryCandidate',
  z.object({
    id: CandidateId,
    source: DiscoverySource,
    name: DisplayName,
    type: DeviceType,
    connection: AdapterType,
    capabilities: CapabilityList,
    adapterConfig: AdapterConfig,
    discoveredAt: Timestamp,
    status: z.enum(['pending', 'approved', 'rejected']),
  }),
);
export type DiscoveryCandidate = z.infer<typeof DiscoveryCandidate>;

export const CandidateListResponse = named(
  'CandidateListResponse',
  z.object({ items: z.array(DiscoveryCandidate) }),
);
export const ScanRequest = named(
  'ScanRequest',
  z.strictObject({ sources: z.array(DiscoverySource).min(1).optional() }),
);
export const ApproveCandidateRequest = named(
  'ApproveCandidateRequest',
  z.strictObject({
    name: DisplayName.optional(),
    /** At most one group (ADR-0011). */
    groupIds: z.array(GroupId).max(1).optional(),
    /** Left out: the only network the caller administers (400 when there are several). */
    networkId: NetworkId.optional(),
  }),
);
export const CandidateIdParams = z.strictObject({ id: CandidateId });
