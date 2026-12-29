import { z } from 'zod';
import { CapabilityName } from './capability.js';
import { Actor, CommandId, DeviceId, PageQuery, ScalarValue, Timestamp } from './common.js';
import { ErrorBody } from './error.js';
import { named } from './registry.js';

/**
 * Client-generated key that makes a command submission safe to retry (CCR-REV-001, contract 1.1.0).
 * One fresh key per user action; reuse it only for automatic retries of that same attempt.
 * Same device + key + payload → the existing command; same key, different payload → 409 CONFLICT.
 */
export const IdempotencyKey = named(
  'IdempotencyKey',
  z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, '8-64 chars of A-Z a-z 0-9 _ -'),
);

export const SetCommand = named(
  'SetCommand',
  z.strictObject({
    type: z.literal('set'),
    capability: CapabilityName,
    value: ScalarValue,
    idempotencyKey: IdempotencyKey.optional(),
  }),
);
export const ToggleCommand = named(
  'ToggleCommand',
  z.strictObject({
    type: z.literal('toggle'),
    capability: CapabilityName,
    idempotencyKey: IdempotencyKey.optional(),
  }),
);

/** POST /devices/:id/commands body (FR-CMD-01). `toggle` applies to boolean capabilities only. */
export const CommandRequest = named(
  'CommandRequest',
  z.discriminatedUnion('type', [SetCommand, ToggleCommand]),
);
export type CommandRequest = z.infer<typeof CommandRequest>;

/** Command lifecycle (ADR-0005). `rejected` = failed validation before reaching the adapter. */
export const CommandStatus = named(
  'CommandStatus',
  z.enum(['pending', 'succeeded', 'failed', 'timed_out', 'rejected']),
);
export type CommandStatus = z.infer<typeof CommandStatus>;

/** A command and its outcome (FR-CMD-04/05/07). */
export const CommandRecord = named(
  'CommandRecord',
  z.object({
    id: CommandId,
    deviceId: DeviceId,
    /** Who sent it (2.4.0); absent for older commands. */
    actor: Actor.optional(),
    /** The command as submitted, without `idempotencyKey` (that is the top-level field below). */
    request: CommandRequest,
    /** Present when the submission carried one (CCR-REV-001). */
    idempotencyKey: IdempotencyKey.optional(),
    status: CommandStatus,
    /** Present when status is failed, timed_out or rejected. */
    error: ErrorBody.optional(),
    /** Device state version after a successful command. */
    resultVersion: z.number().int().nonnegative().optional(),
    createdAt: Timestamp,
    completedAt: Timestamp.optional(),
  }),
);
export type CommandRecord = z.infer<typeof CommandRecord>;

export const CommandPage = named(
  'CommandPage',
  z.object({ items: z.array(CommandRecord), nextCursor: z.string().optional() }),
);
export type CommandPage = z.infer<typeof CommandPage>;

export const CommandHistoryQuery = PageQuery;
export const CommandIdParams = z.strictObject({ id: CommandId });
