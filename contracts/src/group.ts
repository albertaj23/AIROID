import { z } from 'zod';
import { CapabilityName } from './capability.js';
import { IdempotencyKey, CommandRecord } from './command.js';
import { DeviceId, DisplayName, GroupId, NetworkId, ScalarValue, Timestamp } from './common.js';
import { named } from './registry.js';

/** Device group (FR-DEV-07). Groups are exclusive: a device is in at most one group (ADR-0011). */
export const Group = named(
  'Group',
  z.object({
    id: GroupId,
    name: DisplayName,
    description: z.string().max(256).optional(),
    deviceIds: z.array(DeviceId),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    /** The network it belongs to. Sent by every hub from 2.2.0. */
    networkId: NetworkId.optional(),
  }),
);
export type Group = z.infer<typeof Group>;

export const GroupListResponse = named('GroupListResponse', z.object({ items: z.array(Group) }));

export const CreateGroupRequest = named(
  'CreateGroupRequest',
  z.strictObject({
    name: DisplayName,
    description: z.string().max(256).optional(),
    /** Devices already in another group are moved into this one (ADR-0011). */
    deviceIds: z.array(DeviceId).max(256).optional(),
    /** Left out: the only network the caller administers (400 when there are several). */
    networkId: NetworkId.optional(),
  }),
);
export const UpdateGroupRequest = named(
  'UpdateGroupRequest',
  z
    .strictObject({ name: DisplayName.optional(), description: z.string().max(256).optional() })
    .refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' }),
);
/** Replaces membership. Devices in another group are moved here; devices left out become ungrouped. */
export const SetGroupMembersRequest = named(
  'SetGroupMembersRequest',
  z.strictObject({ deviceIds: z.array(DeviceId).max(256) }),
);

/**
 * POST /groups/:id/members (ADR-0012): adds devices, leaving the group's other members alone.
 * A device in another group is moved here; one already here is left as it is.
 */
export const AddGroupMembersRequest = named(
  'AddGroupMembersRequest',
  z.strictObject({ deviceIds: z.array(DeviceId).min(1).max(256) }),
);
export type AddGroupMembersRequest = z.infer<typeof AddGroupMembersRequest>;

/** A device whose group changed; an omitted id means ungrouped. */
export const MovedDevice = named(
  'MovedDevice',
  z.object({
    deviceId: DeviceId,
    fromGroupId: GroupId.optional(),
    toGroupId: GroupId.optional(),
  }),
);
export type MovedDevice = z.infer<typeof MovedDevice>;

/** Answer of addGroupMembers / removeGroupMember: `moved` is sorted by device id. */
export const GroupMembershipChange = named(
  'GroupMembershipChange',
  z.object({ group: Group, moved: z.array(MovedDevice) }),
);
export type GroupMembershipChange = z.infer<typeof GroupMembershipChange>;

/**
 * POST /groups/:id/commands (ADR-0011): one `set` for every member that can write the capability.
 * Each member gets its own command (own queue, timeout, result). `idempotencyKey` applies per device.
 */
export const GroupCommandRequest = named(
  'GroupCommandRequest',
  z.strictObject({
    capability: CapabilityName,
    value: ScalarValue,
    idempotencyKey: IdempotencyKey.optional(),
  }),
);
export type GroupCommandRequest = z.infer<typeof GroupCommandRequest>;

export const GroupCommandItem = named(
  'GroupCommandItem',
  z.object({
    deviceId: DeviceId,
    outcome: z.enum(['submitted', 'skipped']),
    /** Why a member was skipped. */
    reason: z.enum(['no_capability', 'read_only']).optional(),
    /** The member's command as accepted (pending, or rejected with its error). */
    command: CommandRecord.optional(),
  }),
);
export const GroupCommandResponse = named(
  'GroupCommandResponse',
  z.object({ groupId: GroupId, items: z.array(GroupCommandItem) }),
);
export type GroupCommandResponse = z.infer<typeof GroupCommandResponse>;
export const GroupIdParams = z.strictObject({ id: GroupId });
export const GroupMemberParams = z.strictObject({ id: GroupId, deviceId: DeviceId });
