import { Buffer } from 'node:buffer';
import { createHmac, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto';
import { COOKIE_BYTES, COOKIE_ROTATE_MS, KEY_BYTES } from './constants.js';

export type RandomSource = (length: number) => Uint8Array;
export type Clock = () => number;

/**
 * Where a datagram came from. `address` is whatever identifies the sender to the hub: the IP
 * string on the direct listener, or the opaque relay `peer` bytes (with port 0).
 */
export interface Source {
  address: string | Uint8Array;
  port: number;
}

/** HMAC-SHA256(secret, address ‖ port u16 ‖ deviceId ‖ clientRandom)[0..16]. */
export function computeCookie(
  secret: Uint8Array,
  source: Source,
  deviceId: string,
  clientRandom: Uint8Array,
): Uint8Array {
  const port = Buffer.alloc(2);
  port.writeUInt16BE(source.port);
  return createHmac('sha256', secret)
    .update(typeof source.address === 'string' ? Buffer.from(source.address) : source.address)
    .update(port)
    .update(deviceId, 'latin1')
    .update(clientRandom)
    .digest()
    .subarray(0, COOKIE_BYTES);
}

/** Constant-time equality for equal-length values; lengths are public. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}

/** The rotating cookie secrets: a new one every 120 s, the previous one still accepted. */
export class CookieJar {
  private readonly random: RandomSource;
  private readonly now: Clock;
  private current: Uint8Array;
  private previous: Uint8Array | null = null;
  private since: number;

  constructor(options: { randomBytes?: RandomSource; now?: Clock } = {}) {
    this.random = options.randomBytes ?? nodeRandomBytes;
    this.now = options.now ?? Date.now;
    this.current = this.random(KEY_BYTES);
    this.since = this.now();
  }

  issue(source: Source, deviceId: string, clientRandom: Uint8Array): Uint8Array {
    this.rotate();
    return computeCookie(this.current, source, deviceId, clientRandom);
  }

  verify(cookie: Uint8Array, source: Source, deviceId: string, clientRandom: Uint8Array): boolean {
    this.rotate();
    return [this.current, this.previous].some(
      (secret) =>
        secret !== null &&
        equalBytes(cookie, computeCookie(secret, source, deviceId, clientRandom)),
    );
  }

  private rotate(): void {
    const periods = Math.floor((this.now() - this.since) / COOKIE_ROTATE_MS);
    if (periods < 1) return;
    // After two or more idle periods even the last secret is too old to accept.
    this.previous = periods === 1 ? this.current : null;
    this.current = this.random(KEY_BYTES);
    this.since += periods * COOKIE_ROTATE_MS;
  }
}
