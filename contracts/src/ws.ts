import { z } from 'zod';
import { Access } from './access.js';
import { CommandRecord } from './command.js';
import { BootId, DeviceId, GroupId, Timestamp } from './common.js';
import { ConnectionStatus, Device } from './device.js';
import { Group } from './group.js';
import { named } from './registry.js';
import { CapabilityName } from './capability.js';
import { DeviceState } from './state.js';

/** Realtime protocol version (ADR-0004). Bumped only for breaking changes. */
export const PROTOCOL_VERSION = 1;
export const WS_PATH = '/api/v1/ws';

const envelope = <T extends string, D extends z.ZodType>(type: T, data: D) =>
  z.object({
    type: z.literal(type),
    id: z.string().min(1).max(64),
    ts: Timestamp,
    /** Per-connection sequence, starting at 1. A gap means the client must resync. */
    seq: z.number().int().positive(),
    bootId: BootId,
    data,
  });

export const ServerHello = named(
  'ServerHello',
  envelope(
    'server:hello',
    z.object({
      protocolVersion: z.number().int().positive(),
      serverTime: Timestamp,
      heartbeatMs: z.number().int().positive(),
    }),
  ),
);
export const ServerStatusMessage = named(
  'ServerStatusMessage',
  envelope(
    'server:status',
    z.object({
      status: z.enum(['ok', 'degraded', 'shutting_down']),
      urls: z.array(z.string()).optional(),
    }),
  ),
);
export const DeviceUpdatedMessage = named(
  'DeviceUpdatedMessage',
  envelope('device:updated', z.object({ state: DeviceState, changed: z.array(CapabilityName) })),
);
export const DeviceStatusMessage = named(
  'DeviceStatusMessage',
  envelope(
    'device:status',
    z.object({
      deviceId: DeviceId,
      status: ConnectionStatus,
      version: z.number().int().nonnegative(),
    }),
  ),
);
export const DeviceCreatedMessage = named(
  'DeviceCreatedMessage',
  envelope('device:created', z.object({ device: Device })),
);
export const DeviceChangedMessage = named(
  'DeviceChangedMessage',
  envelope('device:changed', z.object({ device: Device })),
);
export const DeviceDeletedMessage = named(
  'DeviceDeletedMessage',
  envelope('device:deleted', z.object({ deviceId: DeviceId })),
);
export const GroupChangedMessage = named(
  'GroupChangedMessage',
  envelope(
    'group:changed',
    z.object({ groupId: GroupId, group: Group.optional(), deleted: z.boolean() }),
  ),
);
export const CommandResultMessage = named(
  'CommandResultMessage',
  envelope('command:result', z.object({ command: CommandRecord })),
);
/**
 * ADR-0015: what this connection may see changed. Clients must resnapshot, and drop devices and
 * groups that are no longer listed.
 */
export const AccessChangedMessage = named(
  'AccessChangedMessage',
  envelope('access.changed', z.object({ access: Access })),
);
export const PongMessage = named(
  'PongMessage',
  envelope('pong', z.object({ nonce: z.string().max(64).optional() })),
);

/** Every server → client message. Clients must ignore types they do not know. */
export const ServerMessage = named(
  'ServerMessage',
  z.discriminatedUnion('type', [
    ServerHello,
    ServerStatusMessage,
    DeviceUpdatedMessage,
    DeviceStatusMessage,
    DeviceCreatedMessage,
    DeviceChangedMessage,
    DeviceDeletedMessage,
    GroupChangedMessage,
    CommandResultMessage,
    AccessChangedMessage,
    PongMessage,
  ]),
);
export type ServerMessage = z.infer<typeof ServerMessage>;
export type ServerMessageType = ServerMessage['type'];

export const ClientSubscribe = named(
  'ClientSubscribe',
  z.strictObject({
    type: z.literal('client:subscribe'),
    id: z.string().min(1).max(64).optional(),
    data: z.strictObject({
      scope: z.union([
        z.literal('all'),
        z.strictObject({ deviceIds: z.array(DeviceId).min(1).max(256) }),
      ]),
    }),
  }),
);
export const ClientPing = named(
  'ClientPing',
  z.strictObject({
    type: z.literal('client:ping'),
    id: z.string().min(1).max(64).optional(),
    data: z.strictObject({ nonce: z.string().max(64).optional() }),
  }),
);
/** Every client → server message. */
export const ClientMessage = named(
  'ClientMessage',
  z.discriminatedUnion('type', [ClientSubscribe, ClientPing]),
);
export type ClientMessage = z.infer<typeof ClientMessage>;

/** WebSocket close codes used by the server. */
export const WS_CLOSE = {
  unauthenticated: 4001,
  protocolError: 4002,
  slowConsumer: 4008,
  shuttingDown: 1001,
} as const;
