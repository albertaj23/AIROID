import { Buffer } from 'node:buffer';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  decodeRelay,
  encodeRegistration,
  encodeRelay,
  MAX_PACKET_BYTES,
  MAX_PEER_BYTES,
  registrationMac,
  verifyRegistration,
} from '../src/index.js';

const hubId = Buffer.alloc(16, 1);
const secret = Buffer.alloc(32, 2);
const now = 1_790_000_000_000;
const error = (datagram: Uint8Array) => {
  const result = decodeRelay(datagram);
  return result.ok ? 'ok' : result.error;
};

describe('relay envelope', () => {
  it('round-trips forwards, within 1200 bytes at the limits', () => {
    for (const type of ['to-hub', 'to-device'] as const) {
      for (const peer of [Buffer.alloc(0), Buffer.alloc(MAX_PEER_BYTES, 3)]) {
        const packet = Buffer.alloc(MAX_PACKET_BYTES, 4);
        const wire = encodeRelay({ type, hubId, peer, packet });
        expect(wire.length).toBeLessThanOrEqual(1200);
        expect(decodeRelay(wire)).toEqual({ ok: true, value: { type, hubId, peer, packet } });
      }
    }
  });

  it('round-trips and verifies registrations', () => {
    for (const type of ['hub-register', 'hub-keepalive'] as const) {
      const decoded = decodeRelay(encodeRegistration(type, secret, hubId, now));
      if (!decoded.ok || !('mac' in decoded.value)) throw new Error('bad');
      expect(decoded.value.type).toBe(type);
      expect(verifyRegistration(decoded.value, secret, now)).toEqual({
        ok: true,
        value: BigInt(now),
      });
    }
  });

  it('rejects wrong, stale and replayed registrations', () => {
    const timestamp = BigInt(now);
    const envelope = { hubId, timestamp, mac: registrationMac(secret, hubId, timestamp) };
    const check = (at: number, last?: bigint, key = secret) => {
      const result = verifyRegistration(envelope, key, at, last);
      return result.ok ? 'ok' : result.error;
    };
    expect(check(now, undefined, Buffer.alloc(32))).toBe('bad_mac');
    expect(check(now + 60_000)).toBe('ok');
    expect(check(now + 60_001)).toBe('stale');
    expect(check(now - 60_001)).toBe('stale');
    expect(check(now, timestamp - 1n)).toBe('ok');
    expect(check(now, timestamp)).toBe('replayed');
  });

  it('reports typed errors', () => {
    const forward = Buffer.from(
      encodeRelay({ type: 'to-hub', hubId, peer: Buffer.alloc(2), packet: Buffer.alloc(3) }),
    );
    const edit = (offset: number, value: number) => {
      const out = Buffer.from(forward);
      out[offset] = value;
      return out;
    };
    expect(error(Buffer.alloc(1201))).toBe('too_large');
    expect(error(forward.subarray(0, 20))).toBe('bad_length');
    expect(error(edit(0, 0x58))).toBe('bad_magic');
    expect(error(edit(4, 9))).toBe('bad_kind');
    expect(error(edit(4, 1))).toBe('bad_length');
    expect(error(forward.subarray(0, 21))).toBe('bad_length');
    expect(error(forward.subarray(0, 24))).toBe('bad_length');
    expect(error(edit(21, MAX_PEER_BYTES + 1))).toBe('bad_length');
    const big = Buffer.concat([forward.subarray(0, 24), Buffer.alloc(MAX_PACKET_BYTES + 1)]);
    expect(error(big)).toBe('bad_length');
  });

  it('refuses to encode invalid values', () => {
    const base = { type: 'to-hub', hubId, peer: Buffer.alloc(0), packet: Buffer.alloc(1) } as const;
    expect(() => encodeRelay({ ...base, hubId: Buffer.alloc(1) })).toThrow(/hubId/);
    expect(() => encodeRelay({ ...base, peer: Buffer.alloc(45) })).toThrow(/peer/);
    expect(() => encodeRelay({ ...base, packet: Buffer.alloc(0) })).toThrow(/packet/);
    expect(() => encodeRelay({ ...base, packet: Buffer.alloc(1134) })).toThrow(/packet/);
    expect(() =>
      encodeRelay({ type: 'hub-register', hubId, timestamp: 1n, mac: Buffer.alloc(1) }),
    ).toThrow(/mac/);
    expect(() => registrationMac(Buffer.alloc(1), hubId, 1n)).toThrow(/secret/);
  });

  it('never throws on random input', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 1300 }),
        fc.option(fc.integer({ min: 1, max: 4 })),
        (tail, kind) => {
          const input =
            kind === null ? tail : Buffer.concat([Buffer.from('NXR1'), Buffer.from([kind]), tail]);
          expect(() => decodeRelay(input)).not.toThrow();
        },
      ),
      { numRuns: 2000 },
    );
  });
});
