import { Buffer } from 'node:buffer';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CLOSE_PACKET_BYTES,
  decodePacket,
  encodeCookie,
  encodeHeader,
  encodeHello,
  encodeHello2,
  encodeWelcome,
  firstByte,
  HELLO_BYTES,
  isDeviceId,
  MAX_DATAGRAM_BYTES,
  PacketType,
  WELCOME_PACKET_BYTES,
} from '../src/index.js';

const random = Buffer.alloc(32, 7);
const cookie = Buffer.alloc(16, 8);
const sid = Buffer.alloc(8, 9);

function decoded(packet: Uint8Array) {
  const result = decodePacket(packet);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
const error = (packet: Uint8Array) => {
  const result = decodePacket(packet);
  return result.ok ? 'ok' : result.error;
};

describe('codec', () => {
  it('round-trips every packet type', () => {
    const id = 'x'.repeat(40);
    const hello = encodeHello(id, random);
    expect(hello).toHaveLength(HELLO_BYTES);
    expect(hello[0]).toBe(0x11);
    expect(decoded(hello)).toEqual({ type: 'hello', deviceId: id, clientRandom: random });
    expect(decoded(encodeCookie(cookie))).toEqual({ type: 'cookie', cookie });
    expect(decoded(encodeHello2('d1', random, cookie))).toEqual({
      type: 'hello2',
      deviceId: 'd1',
      clientRandom: random,
      cookie,
    });
    const sealed = Buffer.alloc(23, 1);
    const welcome = encodeWelcome(random, sid, sealed);
    expect(welcome).toHaveLength(WELCOME_PACKET_BYTES);
    expect(decoded(welcome)).toEqual({
      type: 'welcome',
      serverRandom: random,
      sessionId: sid,
      sealed,
    });
    for (const [type, name, size] of [
      [PacketType.DATA, 'data', 40],
      [PacketType.CLOSE, 'close', CLOSE_PACKET_BYTES - 17],
    ] as const) {
      const header = encodeHeader(type, sid, 0x0102030405060708n);
      expect(decoded(Buffer.concat([header, Buffer.alloc(size)]))).toMatchObject({
        type: name,
        counter: 0x0102030405060708n,
        sessionId: sid,
        header,
      });
    }
  });

  it('decodes a view into a larger buffer', () => {
    const backing = Buffer.alloc(100);
    backing.set(encodeCookie(cookie), 10);
    expect(decodePacket(new Uint8Array(backing.buffer, backing.byteOffset + 10, 17)).ok).toBe(true);
  });

  it('reports typed errors', () => {
    const b = (type: number, length: number) => {
      const out = Buffer.alloc(length);
      out[0] = firstByte(type);
      return out;
    };
    expect(error(Buffer.alloc(0))).toBe('empty');
    expect(error(Buffer.alloc(MAX_DATAGRAM_BYTES + 1))).toBe('too_large');
    expect(error(Buffer.from([0x21]))).toBe('bad_version');
    expect(error(b(0, 4))).toBe('bad_type');
    expect(error(b(7, 4))).toBe('bad_type');
    expect(error(b(PacketType.COOKIE, 16))).toBe('bad_length');
    expect(error(b(PacketType.WELCOME, 63))).toBe('bad_length');
    expect(error(b(PacketType.DATA, 32))).toBe('bad_length');
    expect(error(b(PacketType.CLOSE, 39))).toBe('bad_length');
    expect(error(b(PacketType.HELLO, 95))).toBe('bad_length');
    expect(error(b(PacketType.HELLO, 96))).toBe('bad_device_id'); // empty id
    expect(error(b(PacketType.HELLO2, 1))).toBe('bad_length');

    const long = encodeHello('abc', random);
    long[1] = 41;
    expect(error(long)).toBe('bad_device_id');
    const space = encodeHello('abc', random);
    space[2] = 0x20;
    expect(error(space)).toBe('bad_device_id');
    const padded = encodeHello('abc', random);
    padded[95] = 1;
    expect(error(padded)).toBe('bad_padding');

    const hello2 = Buffer.from(encodeHello2('abc', random, cookie));
    expect(error(hello2.subarray(0, -1))).toBe('bad_length');
    expect(error(Buffer.concat([hello2, Buffer.alloc(1)]))).toBe('bad_length');
    expect(error(Buffer.from([firstByte(PacketType.HELLO2), 40, 0x61]))).toBe('bad_length');
  });

  it('refuses to encode invalid values', () => {
    expect(() => encodeHello('', random)).toThrow(RangeError);
    expect(() => encodeHello('é', random)).toThrow(RangeError);
    expect(() => encodeHello('x'.repeat(41), random)).toThrow(RangeError);
    expect(() => encodeHello('a', Buffer.alloc(31))).toThrow(/clientRandom/);
    expect(() => encodeCookie(Buffer.alloc(15))).toThrow(/cookie/);
    expect(() => encodeHello2('a', random, Buffer.alloc(1))).toThrow(/cookie/);
    expect(() => encodeWelcome(random, sid, Buffer.alloc(1))).toThrow(/sealed/);
    expect(() => encodeHeader(5, Buffer.alloc(1), 0n)).toThrow(/sessionId/);
    expect(isDeviceId('a b')).toBe(false);
  });

  it('never throws and never reads out of bounds on random input', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 1300 }),
        fc.constantFrom(undefined, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16),
        fc.integer({ min: 0, max: 64 }),
        (input, byte0, offset) => {
          if (byte0 !== undefined && input.length) input[0] = byte0;
          // Surround the datagram with 0xaa: a parsed field must stay inside the datagram.
          const backing = new Uint8Array(input.length + 128).fill(0xaa);
          backing.set(input, offset);
          const result = decodePacket(backing.subarray(offset, offset + input.length));
          if (!result.ok) return;
          for (const value of Object.values(result.value)) {
            if (!(value instanceof Uint8Array)) continue;
            expect(value.byteOffset).toBeGreaterThanOrEqual(backing.byteOffset + offset);
            expect(value.byteOffset + value.length).toBeLessThanOrEqual(
              backing.byteOffset + offset + input.length,
            );
          }
        },
      ),
      { numRuns: 3000 },
    );
  });
});
