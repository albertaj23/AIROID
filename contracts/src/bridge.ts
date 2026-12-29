/**
 * Home bridges (2.4.0): a program at home that connects a network's local devices to the online
 * hub. The WebSocket protocol is not part of the contract yet.
 */
import { z } from 'zod';
import { BridgeId, DisplayName, NetworkId, Timestamp } from './common.js';
import { named } from './registry.js';

const bridge = {
  id: BridgeId,
  name: DisplayName,
  createdAt: Timestamp,
  /** Absent until it has connected once. */
  lastSeenAt: Timestamp.optional(),
  connected: z.boolean(),
};
export const Bridge = named('Bridge', z.object(bridge));
export type Bridge = z.infer<typeof Bridge>;
export const BridgeList = named('BridgeList', z.object({ items: z.array(Bridge) }));
export type BridgeList = z.infer<typeof BridgeList>;
export const CreateBridgeRequest = named(
  'CreateBridgeRequest',
  z.strictObject({ name: DisplayName }),
);
export type CreateBridgeRequest = z.infer<typeof CreateBridgeRequest>;
/** The only answer that carries the bridge's token. */
export const IssuedBridge = named(
  'IssuedBridge',
  z.object({ ...bridge, token: z.string().min(32).max(256) }),
);
export type IssuedBridge = z.infer<typeof IssuedBridge>;
export const BridgeParams = z.strictObject({ id: NetworkId, bridgeId: BridgeId });
