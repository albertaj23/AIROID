/**
 * Access codes (contract 2.3.0, ADR-0016). A hub code, from the hub's owner, lets an account create
 * one network. A join code, from a network's admins, lets an account join that network. A code is
 * returned once, by the request that makes it, and is only ever sent back in a request body.
 */
import { z } from 'zod';
import { AccessCodeId, DisplayName, Timestamp } from './common.js';
import { named } from './registry.js';

/**
 * A code as a person typed it (case, dashes and the look-alikes I, L and O don't matter). Only the
 * length is checked here: a malformed code gets the same answer as a wrong one.
 */
export const AccessCode = named('AccessCode', z.string().max(256));

/** The body of the join preview and of joining. */
export const JoinCodeRequest = named('JoinCodeRequest', z.strictObject({ code: AccessCode }));
export type JoinCodeRequest = z.infer<typeof JoinCodeRequest>;

/** Whose network a valid join code is for. */
export const JoinPreview = named(
  'JoinPreview',
  z.object({
    networkName: DisplayName,
    /** Usernames of its admins. */
    admins: z.array(z.string()),
    /** True when joining waits for an admin's approval. */
    approveJoins: z.boolean(),
  }),
);
export type JoinPreview = z.infer<typeof JoinPreview>;

const limits = {
  createdAt: Timestamp,
  expiresAt: Timestamp,
  maxUses: z.number().int().positive(),
  usesLeft: z.number().int().nonnegative(),
};

/** A network's join code as its admins see it afterwards: never the code itself. */
export const JoinCode = named('JoinCode', z.object(limits));
export type JoinCode = z.infer<typeof JoinCode>;

/** `joinCode` is absent when the network has no usable code. */
export const JoinCodeStatus = named('JoinCodeStatus', z.object({ joinCode: JoinCode.optional() }));
export type JoinCodeStatus = z.infer<typeof JoinCodeStatus>;

/** A join code just made, shown this once (XXXXX-XXXXX). */
export const IssuedJoinCode = named('IssuedJoinCode', z.object({ ...limits, code: z.string() }));
export type IssuedJoinCode = z.infer<typeof IssuedJoinCode>;

/** Both left out: 10 uses, 7 days. */
export const MakeJoinCodeRequest = named(
  'MakeJoinCodeRequest',
  z.strictObject({
    maxUses: z.number().int().min(1).max(50).optional(),
    expiresInDays: z.number().int().min(1).max(30).optional(),
  }),
);
export type MakeJoinCodeRequest = z.infer<typeof MakeJoinCodeRequest>;

const hubCode = { id: AccessCodeId, createdAt: Timestamp, expiresAt: Timestamp };
/** An unused, unexpired hub code: one use, 24 hours. */
export const HubCode = named('HubCode', z.object(hubCode));
export type HubCode = z.infer<typeof HubCode>;
export const HubCodeList = named('HubCodeList', z.object({ items: z.array(HubCode) }));
export type HubCodeList = z.infer<typeof HubCodeList>;
/** A hub code just made, shown this once. */
export const IssuedHubCode = named('IssuedHubCode', z.object({ ...hubCode, code: z.string() }));
export type IssuedHubCode = z.infer<typeof IssuedHubCode>;

export const HubCodeIdParams = z.strictObject({ id: AccessCodeId });
