import { z } from 'zod';
import { Capability, CapabilityList } from './capability.js';
import {
  DeviceId,
  DisplayName,
  GroupId,
  Metadata,
  NetworkId,
  ScalarValue,
  Timestamp,
} from './common.js';
import { named } from './registry.js';
import { DeviceState, StateMap } from './state.js';

export const DeviceType = named(
  'DeviceType',
  z.enum(['light', 'switch', 'plug', 'sensor', 'thermostat', 'speaker', 'generic']),
);
export type DeviceType = z.infer<typeof DeviceType>;

export const ConnectionStatus = named('ConnectionStatus', z.enum(['online', 'offline', 'unknown']));
export type ConnectionStatus = z.infer<typeof ConnectionStatus>;

/**
 * Adapter (protocol) behind a device. `simulator` is always available; `udp` (ADR-0013) when the hub
 * has its UDP listener or a relay configured, and only through POST /devices/udp/provision.
 */
export const AdapterType = named(
  'AdapterType',
  z.enum(['simulator', 'mqtt', 'http', 'bluetooth', 'udp']),
);
export type AdapterType = z.infer<typeof AdapterType>;

/** Opaque per-device adapter settings, e.g. { profile: "light", latencyMs: 50 } for the simulator. */
export const AdapterConfig = named(
  'AdapterConfig',
  z
    .record(z.string().min(1).max(64), ScalarValue)
    .refine((m) => Object.keys(m).length <= 32, { message: 'at most 32 entries' }),
);
export type AdapterConfig = z.infer<typeof AdapterConfig>;

/**
 * The standard device representation (SRS §3.4). `status` and `connection` keep the SRS names.
 * `state` is present only when requested (?include=state) or in realtime payloads.
 */
export const Device = named(
  'Device',
  z.object({
    id: DeviceId,
    name: DisplayName,
    type: DeviceType,
    status: ConnectionStatus,
    connection: AdapterType,
    /** Empty only for a provisioned `udp` device that has not connected yet (ADR-0013). */
    capabilities: z
      .array(Capability)
      .max(32)
      .refine((caps) => new Set(caps.map((c) => c.name)).size === caps.length, {
        message: 'capability names must be unique',
      }),
    metadata: Metadata,
    adapterConfig: AdapterConfig,
    /** At most one group: groups are exclusive (ADR-0011). Kept as an array for compatibility. */
    groupIds: z.array(GroupId),
    /** +1 on every metadata change (name, type, metadata, groups). */
    rev: z.number().int().positive(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    state: DeviceState.optional(),
    /** The network it belongs to. Sent by every hub from 2.2.0. */
    networkId: NetworkId.optional(),
  }),
);
export type Device = z.infer<typeof Device>;

export const DeviceListResponse = named('DeviceListResponse', z.object({ items: z.array(Device) }));
export type DeviceListResponse = z.infer<typeof DeviceListResponse>;

export const DeviceListQuery = z.strictObject({
  include: z.enum(['state']).optional(),
  type: DeviceType.optional(),
  groupId: GroupId.optional(),
});

/** POST /devices (FR-DEV-01/03). */
export const CreateDeviceRequest = named(
  'CreateDeviceRequest',
  z.strictObject({
    name: DisplayName,
    type: DeviceType,
    connection: AdapterType,
    capabilities: CapabilityList,
    metadata: Metadata.optional(),
    adapterConfig: AdapterConfig.optional(),
    /** At most one group (ADR-0011). A device already in another group is moved. */
    groupIds: z.array(GroupId).max(1).optional(),
    /** Optional starting values for the reported state. */
    initialState: StateMap.optional(),
    /** Left out: the only network the caller administers (400 when there are several). */
    networkId: NetworkId.optional(),
  }),
);
export type CreateDeviceRequest = z.infer<typeof CreateDeviceRequest>;

/** PATCH /devices/:id (FR-DEV-04). Capabilities and connection are fixed after registration. */
export const UpdateDeviceRequest = named(
  'UpdateDeviceRequest',
  z
    .strictObject({
      name: DisplayName.optional(),
      type: DeviceType.optional(),
      metadata: Metadata.optional(),
      /** At most one group (ADR-0011); `[]` removes the device from its group; another group moves it. */
      groupIds: z.array(GroupId).max(1).optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' }),
);
export type UpdateDeviceRequest = z.infer<typeof UpdateDeviceRequest>;

export const DeviceIdParams = z.strictObject({ id: DeviceId });
