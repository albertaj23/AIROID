import { z } from 'zod';
import { DisplayName, GroupId, NetworkId, UserGroupId, UserId } from './common.js';
import { NetworkMembership } from './network.js';
import { named } from './registry.js';

/**
 * User groups (ADR-0015). Members of a user group may see and control the device groups granted to
 * it; only admins manage. A user group belongs to one network, whose admins see all of it; ungrouped
 * devices are for that network's admins only.
 */
export const UserGroup = named(
  'UserGroup',
  z.object({
    id: UserGroupId,
    name: DisplayName,
    description: z.string().max(256).optional(),
    userIds: z.array(UserId),
    deviceGroupIds: z.array(GroupId),
    /** The network it belongs to. Sent by every hub from 2.2.0. */
    networkId: NetworkId.optional(),
  }),
);
export type UserGroup = z.infer<typeof UserGroup>;

export const UserGroupList = named('UserGroupList', z.object({ items: z.array(UserGroup) }));
export type UserGroupList = z.infer<typeof UserGroupList>;

const userIds = z.array(UserId).max(256);
const deviceGroupIds = z.array(GroupId).max(256);

export const CreateUserGroupRequest = named(
  'CreateUserGroupRequest',
  z.strictObject({
    name: DisplayName,
    description: z.string().max(256).optional(),
    userIds: userIds.optional(),
    deviceGroupIds: deviceGroupIds.optional(),
    /** Left out: the only network the caller administers (400 when there are several). */
    networkId: NetworkId.optional(),
  }),
);
export type CreateUserGroupRequest = z.infer<typeof CreateUserGroupRequest>;

export const UpdateUserGroupRequest = named(
  'UpdateUserGroupRequest',
  z
    .strictObject({ name: DisplayName.optional(), description: z.string().max(256).optional() })
    .refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' }),
);
export type UpdateUserGroupRequest = z.infer<typeof UpdateUserGroupRequest>;

/** Replaces the members. */
export const SetUserGroupMembersRequest = named(
  'SetUserGroupMembersRequest',
  z.strictObject({ userIds }),
);
export type SetUserGroupMembersRequest = z.infer<typeof SetUserGroupMembersRequest>;

/** Replaces the granted device groups. */
export const SetUserGroupGrantsRequest = named(
  'SetUserGroupGrantsRequest',
  z.strictObject({ deviceGroupIds }),
);
export type SetUserGroupGrantsRequest = z.infer<typeof SetUserGroupGrantsRequest>;

export const UserGroupIdParams = z.strictObject({ id: UserGroupId });

/**
 * What the signed-in account may use. `admin`: it administers at least one network.
 * `deviceGroupIds`: the device groups it can see and control, across its networks. Being the hub
 * owner is `User.role`.
 */
export const Access = named(
  'Access',
  z.object({
    admin: z.boolean(),
    deviceGroupIds: z.array(GroupId),
    /** The account's memberships. Sent by every hub from 2.2.0. */
    networks: z.array(NetworkMembership).optional(),
  }),
);
export type Access = z.infer<typeof Access>;
