import { Buffer } from 'node:buffer';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { assertLength } from './bytes.js';
import {
  decodePacket,
  encodeHeader,
  encodeHello,
  encodeHello2,
  isDeviceId,
  type DecodeError,
  type WelcomePacket,
} from './codec.js';
import { PacketType, PSK_BYTES, RANDOM_BYTES, WELCOME_PLAINTEXT } from './constants.js';
import type { RandomSource } from './cookie.js';
import { aeadOpen, deriveSessionKeys } from './keys.js';
import { Session } from './session.js';

export type DeviceState = 'idle' | 'awaiting-cookie' | 'awaiting-welcome' | 'established';
export type DeviceResult =
  | { kind: 'send'; packet: Uint8Array }
  | { kind: 'established'; session: Session }
  | { kind: 'drop'; reason: DecodeError | 'unexpected' | 'auth_failed' };

/**
 * The device side of the handshake. Call `start()`, send what it returns, and feed received
 * datagrams to `handle()`. To retransmit, send `lastPacket` again; if the hub stays silent, call
 * `start()` again (the cookie may have expired). Once established, use the session.
 */
export class DeviceHandshake {
  private readonly deviceId: string;
  private readonly psk: Uint8Array;
  private readonly random: RandomSource;
  private clientRandom: Uint8Array = new Uint8Array();
  private current: DeviceState = 'idle';
  private sent: Uint8Array | null = null;

  constructor(options: { deviceId: string; psk: Uint8Array; randomBytes?: RandomSource }) {
    if (!isDeviceId(options.deviceId)) throw new RangeError('invalid deviceId');
    assertLength(options.psk, PSK_BYTES, 'psk');
    this.deviceId = options.deviceId;
    this.psk = Buffer.from(options.psk);
    this.random = options.randomBytes ?? nodeRandomBytes;
  }

  get state(): DeviceState {
    return this.current;
  }

  get lastPacket(): Uint8Array | null {
    return this.sent;
  }

  /** Begins (or restarts) a handshake and returns the HELLO to send. */
  start(): Uint8Array {
    this.clientRandom = this.random(RANDOM_BYTES);
    this.current = 'awaiting-cookie';
    this.sent = encodeHello(this.deviceId, this.clientRandom);
    return this.sent;
  }

  handle(datagram: Uint8Array): DeviceResult {
    const decoded = decodePacket(datagram);
    if (!decoded.ok) return { kind: 'drop', reason: decoded.error };
    const packet = decoded.value;
    const waiting = this.current === 'awaiting-cookie' || this.current === 'awaiting-welcome';
    // A later COOKIE is accepted too, so one forged cookie cannot wedge the handshake.
    if (packet.type === 'cookie' && waiting) {
      this.current = 'awaiting-welcome';
      this.sent = encodeHello2(this.deviceId, this.clientRandom, packet.cookie);
      return { kind: 'send', packet: this.sent };
    }
    if (packet.type === 'welcome' && this.current === 'awaiting-welcome') {
      return this.welcome(packet);
    }
    return { kind: 'drop', reason: 'unexpected' };
  }

  private welcome(packet: WelcomePacket): DeviceResult {
    const keys = deriveSessionKeys(this.psk, this.clientRandom, packet.serverRandom, this.deviceId);
    const aad = encodeHeader(PacketType.WELCOME, packet.sessionId, 0n);
    const plaintext = aeadOpen(keys.s2c, 0n, aad, packet.sealed);
    if (plaintext === null || !Buffer.from(WELCOME_PLAINTEXT).equals(plaintext)) {
      return { kind: 'drop', reason: 'auth_failed' };
    }
    this.current = 'established';
    this.sent = null;
    const session = new Session({
      role: 'device',
      deviceId: this.deviceId,
      sessionId: packet.sessionId,
      keys,
    });
    return { kind: 'established', session };
  }
}
