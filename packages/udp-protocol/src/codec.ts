import { Buffer } from 'node:buffer';
import { assertLength, u64, view } from './bytes.js';
import {
  COOKIE_BYTES,
  HEADER_BYTES,
  HELLO_BYTES,
  MAX_DATAGRAM_BYTES,
  MAX_DEVICE_ID_BYTES,
  PacketType,
  PROTOCOL_VERSION,
  RANDOM_BYTES,
  SESSION_ID_BYTES,
  TAG_BYTES,
  CLOSE_PLAINTEXT,
  WELCOME_PLAINTEXT,
} from './constants.js';
import { err, ok, type Result } from './result.js';

export interface HelloPacket {
  type: 'hello';
  deviceId: string;
  clientRandom: Uint8Array;
}
export interface CookiePacket {
  type: 'cookie';
  cookie: Uint8Array;
}
export interface Hello2Packet {
  type: 'hello2';
  deviceId: string;
  clientRandom: Uint8Array;
  cookie: Uint8Array;
}
export interface WelcomePacket {
  type: 'welcome';
  serverRandom: Uint8Array;
  sessionId: Uint8Array;
  /** AEAD ciphertext followed by the 16-byte tag. */
  sealed: Uint8Array;
}
export interface SealedPacket {
  type: 'data' | 'close';
  sessionId: Uint8Array;
  counter: bigint;
  /** byte0 ‖ sessionId ‖ counter, exactly as received. */
  header: Uint8Array;
  sealed: Uint8Array;
}
export type Packet = HelloPacket | CookiePacket | Hello2Packet | WelcomePacket | SealedPacket;

export type DecodeError =
  | 'empty'
  | 'too_large'
  | 'bad_version'
  | 'bad_type'
  | 'bad_length'
  | 'bad_device_id'
  | 'bad_padding';

export const COOKIE_PACKET_BYTES = 1 + COOKIE_BYTES;
export const WELCOME_PACKET_BYTES =
  1 + RANDOM_BYTES + SESSION_ID_BYTES + WELCOME_PLAINTEXT.length + TAG_BYTES;
export const CLOSE_PACKET_BYTES = HEADER_BYTES + CLOSE_PLAINTEXT.length + TAG_BYTES;

export function firstByte(type: number): number {
  return (PROTOCOL_VERSION << 4) | type;
}

/** 1–40 printable ASCII characters (0x21–0x7e). */
export function isDeviceId(value: string): boolean {
  return value.length <= MAX_DEVICE_ID_BYTES && /^[\x21-\x7e]+$/.test(value);
}

function idAndRandom(type: number, deviceId: string, clientRandom: Uint8Array): Buffer {
  if (!isDeviceId(deviceId)) throw new RangeError('invalid deviceId');
  assertLength(clientRandom, RANDOM_BYTES, 'clientRandom');
  return Buffer.concat([
    Buffer.from([firstByte(type), deviceId.length]),
    Buffer.from(deviceId, 'latin1'),
    clientRandom,
  ]);
}

export function encodeHello(deviceId: string, clientRandom: Uint8Array): Uint8Array {
  const out = Buffer.alloc(HELLO_BYTES);
  idAndRandom(PacketType.HELLO, deviceId, clientRandom).copy(out);
  return out;
}

export function encodeCookie(cookie: Uint8Array): Uint8Array {
  assertLength(cookie, COOKIE_BYTES, 'cookie');
  return Buffer.concat([Buffer.from([firstByte(PacketType.COOKIE)]), cookie]);
}

export function encodeHello2(
  deviceId: string,
  clientRandom: Uint8Array,
  cookie: Uint8Array,
): Uint8Array {
  assertLength(cookie, COOKIE_BYTES, 'cookie');
  return Buffer.concat([idAndRandom(PacketType.HELLO2, deviceId, clientRandom), cookie]);
}

export function encodeWelcome(
  serverRandom: Uint8Array,
  sessionId: Uint8Array,
  sealed: Uint8Array,
): Uint8Array {
  assertLength(serverRandom, RANDOM_BYTES, 'serverRandom');
  assertLength(sessionId, SESSION_ID_BYTES, 'sessionId');
  assertLength(sealed, WELCOME_PLAINTEXT.length + TAG_BYTES, 'sealed welcome');
  return Buffer.concat([
    Buffer.from([firstByte(PacketType.WELCOME)]),
    serverRandom,
    sessionId,
    sealed,
  ]);
}

/** The DATA/CLOSE header, which is also the AAD (WELCOME uses counter 0). */
export function encodeHeader(type: number, sessionId: Uint8Array, counter: bigint): Uint8Array {
  assertLength(sessionId, SESSION_ID_BYTES, 'sessionId');
  return Buffer.concat([Buffer.from([firstByte(type)]), sessionId, u64(counter)]);
}

export function decodePacket(datagram: Uint8Array): Result<Packet, DecodeError> {
  const buf = view(datagram);
  if (buf.length === 0) return err('empty');
  if (buf.length > MAX_DATAGRAM_BYTES) return err('too_large');
  const byte0 = buf.readUInt8(0);
  if (byte0 >> 4 !== PROTOCOL_VERSION) return err('bad_version');

  switch (byte0 & 0x0f) {
    case PacketType.HELLO:
      return decodeHello(buf);
    case PacketType.COOKIE:
      if (buf.length !== COOKIE_PACKET_BYTES) return err('bad_length');
      return ok({ type: 'cookie', cookie: buf.subarray(1) });
    case PacketType.HELLO2:
      return decodeHello2(buf);
    case PacketType.WELCOME: {
      if (buf.length !== WELCOME_PACKET_BYTES) return err('bad_length');
      const sessionAt = 1 + RANDOM_BYTES;
      return ok({
        type: 'welcome',
        serverRandom: buf.subarray(1, sessionAt),
        sessionId: buf.subarray(sessionAt, sessionAt + SESSION_ID_BYTES),
        sealed: buf.subarray(sessionAt + SESSION_ID_BYTES),
      });
    }
    case PacketType.DATA:
      if (buf.length < HEADER_BYTES + TAG_BYTES) return err('bad_length');
      return ok(sealedPacket('data', buf));
    case PacketType.CLOSE:
      if (buf.length !== CLOSE_PACKET_BYTES) return err('bad_length');
      return ok(sealedPacket('close', buf));
    default:
      return err('bad_type');
  }
}

function sealedPacket(type: 'data' | 'close', buf: Buffer): SealedPacket {
  return {
    type,
    sessionId: buf.subarray(1, 1 + SESSION_ID_BYTES),
    counter: buf.readBigUInt64BE(1 + SESSION_ID_BYTES),
    header: buf.subarray(0, HEADER_BYTES),
    sealed: buf.subarray(HEADER_BYTES),
  };
}

/** Reads `idLen ‖ deviceId` at offset 1; the caller checks what follows. */
function readDeviceId(buf: Buffer): Result<{ deviceId: string; end: number }, DecodeError> {
  if (buf.length < 2) return err('bad_length');
  const end = 2 + buf.readUInt8(1);
  if (end > buf.length) return err('bad_length');
  const deviceId = buf.toString('latin1', 2, end);
  return isDeviceId(deviceId) ? ok({ deviceId, end }) : err('bad_device_id');
}

function decodeHello(buf: Buffer): Result<HelloPacket, DecodeError> {
  if (buf.length !== HELLO_BYTES) return err('bad_length');
  const id = readDeviceId(buf);
  if (!id.ok) return id;
  const { deviceId, end } = id.value;
  // A device id of at most 40 bytes always leaves room for the random inside 96 bytes.
  const padding = end + RANDOM_BYTES;
  if (buf.subarray(padding).some((b) => b !== 0)) return err('bad_padding');
  return ok({ type: 'hello', deviceId, clientRandom: buf.subarray(end, padding) });
}

function decodeHello2(buf: Buffer): Result<Hello2Packet, DecodeError> {
  const id = readDeviceId(buf);
  if (!id.ok) return id;
  const { deviceId, end } = id.value;
  if (buf.length !== end + RANDOM_BYTES + COOKIE_BYTES) return err('bad_length');
  return ok({
    type: 'hello2',
    deviceId,
    clientRandom: buf.subarray(end, end + RANDOM_BYTES),
    cookie: buf.subarray(end + RANDOM_BYTES),
  });
}
