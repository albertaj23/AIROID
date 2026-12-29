import { z } from 'zod';
import { Actor, DeviceId, EventId, GroupId, NetworkId, PageQuery, Timestamp } from './common.js';
import { named } from './registry.js';

/** Persisted event log types (FR-LOG-01..04). */
export const EventType = named(
  'EventType',
  z.enum([
    'device.registered',
    'device.updated',
    'device.removed',
    'device.state_changed',
    'device.status_changed',
    /** A device moved between groups (ADR-0011): payload { fromGroupId?, toGroupId? }. */
    'device.moved',
    'command.succeeded',
    'command.failed',
    'connection.failure',
    'discovery.approved',
    'server.started',
  ]),
);
export type EventType = z.infer<typeof EventType>;

export const EventRecord = named(
  'EventRecord',
  z.object({
    id: EventId,
    type: EventType,
    deviceId: DeviceId.optional(),
    /** Who did it, when a person did and the hub recorded it (2.4.0). */
    actor: Actor.optional(),
    payload: z.record(z.string(), z.unknown()),
    timestamp: Timestamp,
  }),
);
export type EventRecord = z.infer<typeof EventRecord>;

export const EventPage = named(
  'EventPage',
  z.object({ items: z.array(EventRecord), nextCursor: z.string().optional() }),
);
export type EventPage = z.infer<typeof EventPage>;

export const EventsQuery = PageQuery.extend({
  deviceId: DeviceId.optional(),
  /** Events of the devices that are currently members of this group (ADR-0011). */
  groupId: GroupId.optional(),
  type: EventType.optional(),
  /** Events of one network the caller belongs to. */
  networkId: NetworkId.optional(),
});
