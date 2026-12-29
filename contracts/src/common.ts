import { z } from 'zod';
import { named } from './registry.js';

/** Crockford base32 ULID body (26 chars). */
const ULID = '[0-9A-HJKMNP-TV-Z]{26}';

/** Prefixed ULID ids, e.g. dev_01JF8Z3W5Q9V2K7M4N6P8R0T1A (FR-DEV-02). */
export const ID_PREFIX = {
  device: 'dev',
  command: 'cmd',
  event: 'evt',
  group: 'grp',
  user: 'usr',
  session: 'ses',
  candidate: 'cand',
  message: 'msg',
  boot: 'boot',
  userGroup: 'ugr',
  network: 'net',
  accessCode: 'acc',
  bridge: 'brg',
} as const;
export type IdKind = keyof typeof ID_PREFIX;

export function idSchema(kind: IdKind) {
  return z
    .string()
    .regex(
      new RegExp(`^${ID_PREFIX[kind]}_${ULID}$`),
      `must be a ${kind} id (${ID_PREFIX[kind]}_<ULID>)`,
    );
}

export const DeviceId = named('DeviceId', idSchema('device'));
export const CommandId = named('CommandId', idSchema('command'));
export const EventId = named('EventId', idSchema('event'));
export const GroupId = named('GroupId', idSchema('group'));
export const UserId = named('UserId', idSchema('user'));
export const SessionId = named('SessionId', idSchema('session'));
export const CandidateId = named('CandidateId', idSchema('candidate'));
export const BootId = named('BootId', idSchema('boot'));
export const UserGroupId = named('UserGroupId', idSchema('userGroup'));
export const NetworkId = named('NetworkId', idSchema('network'));
export const AccessCodeId = named('AccessCodeId', idSchema('accessCode'));
export const BridgeId = named('BridgeId', idSchema('bridge'));

/** Who did something (2.4.0). Named `Actor` in the schema; recorded from the upgrade on. */
export const Actor = named('Actor', z.object({ id: UserId, username: z.string() }));
export type Actor = z.infer<typeof Actor>;

/** ISO-8601 UTC timestamp with milliseconds, e.g. 2026-12-23T10:15:30.123Z. */
export const Timestamp = named('Timestamp', z.iso.datetime({ offset: false, precision: 3 }));

/** Display name: trimmed, 1–64 characters. */
export const DisplayName = z.string().trim().min(1).max(64);

/** A single metadata or state value. */
export const ScalarValue = named(
  'ScalarValue',
  z.union([z.boolean(), z.number().finite(), z.string().max(1024)]),
);

/** Free-form key/value metadata (FR-DEV-03/04). Keys: 1–64 chars, at most 32 entries. */
export const Metadata = named(
  'Metadata',
  z
    .record(z.string().min(1).max(64), ScalarValue)
    .refine((m) => Object.keys(m).length <= 32, { message: 'at most 32 metadata entries' }),
);
export type Metadata = z.infer<typeof Metadata>;
export type ScalarValue = z.infer<typeof ScalarValue>;

/** Cursor-paged list query (events, command history). */
export const PageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.string().max(64).optional(),
});
