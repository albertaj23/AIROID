import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import { assertLength, u64, view } from './bytes.js';
import {
  HUB_ID_BYTES,
  MAX_DATAGRAM_BYTES,
  MAX_PACKET_BYTES,
  MAX_PEER_BYTES,
  RELAY_MAGIC,
  RELAY_SECRET_BYTES,
  RELAY_STALE_MS,
  RelayKind,
} from './constants.js';
import { equalBytes } from './cookie.js';
import { err, ok, type Result } from './result.js';

export interface RelayRegistration {
  type: 'hub-register' | 'hub-keepalive';
  hubId: Uint8Array;
  /** Unix time in milliseconds. */
  timestamp: bigint;
  mac: Uint8Array;
}
export interface RelayForward {
  type: 'to-hub' | 'to-device';
  hubId: Uint8Array;
  /** Opaque to everyone but the relay. Empty in what a device sends. */
  peer: Uint8Array;
  /** The NXU packet. */
  packet: Uint8Array;
}
export type RelayEnvelope = RelayRegistration | RelayForward;

export type RelayError = 'too_large' | 'bad_magic' | 'bad_kind' | 'bad_length';

const PREFIX_BYTES = RELAY_MAGIC.length + 1 + HUB_ID_BYTES;
const MAC_BYTES = 32;
const REGISTRATION_BYTES = PREFIX_BYTES + 8 + MAC_BYTES;

const KINDS = {
  'hub-register': RelayKind.HUB_REGISTER,
  'hub-keepalive': RelayKind.HUB_KEEPALIVE,
  'to-hub': RelayKind.TO_HUB,
  'to-device': RelayKind.TO_DEVICE,
} as const;

/** HMAC-SHA256(hub–relay secret, hubId ‖ timestamp u64). */
export function registrationMac(
  secret: Uint8Array,
  hubId: Uint8Array,
  timestamp: bigint,
): Uint8Array {
  assertLength(secret, RELAY_SECRET_BYTES, 'relay secret');
  assertLength(hubId, HUB_ID_BYTES, 'hubId');
  return createHmac('sha256', secret).update(hubId).update(u64(timestamp)).digest();
}

export function encodeRelay(envelope: RelayEnvelope): Uint8Array {
  assertLength(envelope.hubId, HUB_ID_BYTES, 'hubId');
  const prefix = [Buffer.from(RELAY_MAGIC), Buffer.from([KINDS[envelope.type]]), envelope.hubId];
  if ('packet' in envelope) {
    const { peer, packet } = envelope;
    if (peer.byteLength > MAX_PEER_BYTES) throw new RangeError('peer too long');
    if (packet.byteLength < 1 || packet.byteLength > MAX_PACKET_BYTES) {
      throw new RangeError('bad inner packet size');
    }
    return Buffer.concat([...prefix, Buffer.from([peer.byteLength]), peer, packet]);
  }
  assertLength(envelope.mac, MAC_BYTES, 'mac');
  return Buffer.concat([...prefix, u64(envelope.timestamp), envelope.mac]);
}

/** A signed register or keepalive datagram. */
export function encodeRegistration(
  type: 'hub-register' | 'hub-keepalive',
  secret: Uint8Array,
  hubId: Uint8Array,
  nowMs: number,
): Uint8Array {
  const timestamp = BigInt(nowMs);
  return encodeRelay({ type, hubId, timestamp, mac: registrationMac(secret, hubId, timestamp) });
}

/** Never throws. The inner packet is not inspected beyond its size. */
export function decodeRelay(datagram: Uint8Array): Result<RelayEnvelope, RelayError> {
  const buf = view(datagram);
  if (buf.length > MAX_DATAGRAM_BYTES) return err('too_large');
  if (buf.length < PREFIX_BYTES) return err('bad_length');
  if (buf.toString('latin1', 0, RELAY_MAGIC.length) !== RELAY_MAGIC) return err('bad_magic');
  const kind = buf.readUInt8(RELAY_MAGIC.length);
  const hubId = buf.subarray(RELAY_MAGIC.length + 1, PREFIX_BYTES);

  if (kind === RelayKind.HUB_REGISTER || kind === RelayKind.HUB_KEEPALIVE) {
    if (buf.length !== REGISTRATION_BYTES) return err('bad_length');
    return ok({
      type: kind === RelayKind.HUB_REGISTER ? 'hub-register' : 'hub-keepalive',
      hubId,
      timestamp: buf.readBigUInt64BE(PREFIX_BYTES),
      mac: buf.subarray(PREFIX_BYTES + 8),
    });
  }
  if (kind !== RelayKind.TO_HUB && kind !== RelayKind.TO_DEVICE) return err('bad_kind');
  if (buf.length === PREFIX_BYTES) return err('bad_length');
  const peerLength = buf.readUInt8(PREFIX_BYTES);
  const packetAt = PREFIX_BYTES + 1 + peerLength;
  const size = buf.length - packetAt;
  if (peerLength > MAX_PEER_BYTES || size < 1 || size > MAX_PACKET_BYTES) return err('bad_length');
  return ok({
    type: kind === RelayKind.TO_HUB ? 'to-hub' : 'to-device',
    hubId,
    peer: buf.subarray(PREFIX_BYTES + 1, packetAt),
    packet: buf.subarray(packetAt),
  });
}

export type RegistrationError = 'bad_mac' | 'stale' | 'replayed';

/**
 * Checks a register/keepalive. Pass the last timestamp accepted from this hub: without it, a
 * captured registration could be replayed from another address for up to 60 s.
 */
export function verifyRegistration(
  envelope: Omit<RelayRegistration, 'type'>,
  secret: Uint8Array,
  nowMs: number,
  lastTimestamp?: bigint,
): Result<bigint, RegistrationError> {
  const { hubId, timestamp, mac } = envelope;
  if (!equalBytes(mac, registrationMac(secret, hubId, timestamp))) return err('bad_mac');
  const age = BigInt(nowMs) - timestamp;
  const limit = BigInt(RELAY_STALE_MS);
  if (age > limit || age < -limit) return err('stale');
  if (lastTimestamp !== undefined && timestamp <= lastTimestamp) return err('replayed');
  return ok(timestamp);
}
