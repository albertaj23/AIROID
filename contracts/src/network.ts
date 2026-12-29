/**
 * Networks (contract 2.2.0): device groups, devices, user groups and history belong to one network,
 * and administration is per network. The hub owner (`User.role` = admin) manages accounts and the
 * hub, and sees only the devices of the networks they belong to.
 */
import { z } from 'zod';
import { AccessCode, IssuedJoinCode } from './codes.js';
import { DisplayName, NetworkId, Timestamp, UserId } from './common.js';
import { named } from './registry.js';

/** A member's role inside one network. */
export const NetworkRole = named('NetworkRole', z.enum(['admin', 'member']));
export type NetworkRole = z.infer<typeof NetworkRole>;

/** A `pending` member has asked to join and sees nothing until an admin approves. */
export const NetworkMemberStatus = named('NetworkMemberStatus', z.enum(['active', 'pending']));
export type NetworkMemberStatus = z.infer<typeof NetworkMemberStatus>;

const network = {
  id: NetworkId,
  name: DisplayName,
  /** New members wait for an admin's approval. */
  approveJoins: z.boolean(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
};
/**
 * Who may see a network's activity (2.4.0): every member, the members an admin chose, or only
 * admins. Admins always may.
 */
export const ActivityAccess = named('ActivityAccess', z.enum(['members', 'chosen', 'admins']));
export type ActivityAccess = z.infer<typeof ActivityAccess>;
/** Optional: a hub before 2.4.0 sends none, which means `members`. */
const activity = { activityAccess: ActivityAccess.optional() };

export const Network = named('Network', z.object({ ...network, ...activity }));
export type Network = z.infer<typeof Network>;

/** The caller's own membership of a network. */
const own = { role: NetworkRole, status: NetworkMemberStatus };

export const NetworkMembership = named(
  'NetworkMembership',
  z.object({ id: NetworkId, name: DisplayName, ...own }),
);
export type NetworkMembership = z.infer<typeof NetworkMembership>;

export const MyNetwork = named(
  'MyNetwork',
  z.object({
    ...network,
    ...activity,
    ...own,
    /** Whether the caller may see this network's activity (2.4.0). Absent: they may. */
    canSeeActivity: z.boolean().optional(),
  }),
);
export type MyNetwork = z.infer<typeof MyNetwork>;

export const NetworkList = named('NetworkList', z.object({ items: z.array(MyNetwork) }));
export type NetworkList = z.infer<typeof NetworkList>;

export const CreateNetworkRequest = named(
  'CreateNetworkRequest',
  z.strictObject({
    name: DisplayName,
    /** A hub code from the hub's owner; the owner needs none (2.3.0). */
    hubCode: AccessCode.optional(),
  }),
);
export type CreateNetworkRequest = z.infer<typeof CreateNetworkRequest>;

export const CreateNetworkResponse = named(
  'CreateNetworkResponse',
  z.object({
    network: Network,
    /** The new network's join code, shown only here (2.3.0). */
    joinCode: IssuedJoinCode.optional(),
  }),
);
export type CreateNetworkResponse = z.infer<typeof CreateNetworkResponse>;

export const UpdateNetworkRequest = named(
  'UpdateNetworkRequest',
  z
    .strictObject({
      name: DisplayName.optional(),
      approveJoins: z.boolean().optional(),
      activityAccess: ActivityAccess.optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' }),
);
export type UpdateNetworkRequest = z.infer<typeof UpdateNetworkRequest>;

/** The network's current name, repeated to confirm the deletion. */
export const DeleteNetworkRequest = named(
  'DeleteNetworkRequest',
  z.strictObject({ name: DisplayName }),
);
export type DeleteNetworkRequest = z.infer<typeof DeleteNetworkRequest>;

/**
 * No email address: a network's admin need not be the hub owner, so the username is all they learn.
 */
export const NetworkMember = named(
  'NetworkMember',
  z.object({
    userId: UserId,
    username: z.string(),
    ...own,
    joinedAt: Timestamp,
    /** The "People I choose" switch for this member (2.4.0). */
    canSeeActivity: z.boolean().optional(),
  }),
);
export type NetworkMember = z.infer<typeof NetworkMember>;

export const NetworkMemberList = named(
  'NetworkMemberList',
  z.object({ items: z.array(NetworkMember) }),
);
export type NetworkMemberList = z.infer<typeof NetworkMemberList>;

/** Change a member's role, or approve a pending one (`status: active`). */
export const UpdateNetworkMemberRequest = named(
  'UpdateNetworkMemberRequest',
  z
    .strictObject({
      role: NetworkRole.optional(),
      status: z.literal('active').optional(),
      canSeeActivity: z.boolean().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' }),
);
export type UpdateNetworkMemberRequest = z.infer<typeof UpdateNetworkMemberRequest>;

/** What the hub owner sees of any network: names and counts, never devices. */
export const HubNetwork = named(
  'HubNetwork',
  z.object({
    ...network,
    admins: z.array(z.object({ userId: UserId, username: z.string(), disabled: z.boolean() })),
    memberCount: z.number().int().nonnegative(),
    deviceCount: z.number().int().nonnegative(),
  }),
);
export type HubNetwork = z.infer<typeof HubNetwork>;

export const HubNetworkList = named('HubNetworkList', z.object({ items: z.array(HubNetwork) }));
export type HubNetworkList = z.infer<typeof HubNetworkList>;

/** Recover a network whose admins are all gone or disabled. */
export const AddNetworkAdminRequest = named(
  'AddNetworkAdminRequest',
  z.strictObject({ userId: UserId }),
);
export type AddNetworkAdminRequest = z.infer<typeof AddNetworkAdminRequest>;

export const NetworkIdParams = z.strictObject({ id: NetworkId });
export const NetworkMemberParams = z.strictObject({ id: NetworkId, userId: UserId });
