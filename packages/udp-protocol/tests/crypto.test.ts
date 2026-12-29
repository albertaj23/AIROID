import { Buffer } from 'node:buffer';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  aeadOpen,
  aeadSeal,
  buildNonce,
  computeCookie,
  CookieJar,
  deriveSessionKeys,
  encodeHeader,
  equalBytes,
  MAX_COUNTER,
  MAX_PLAINTEXT_BYTES,
  PacketType,
  ReplayWindow,
  Session,
} from '../src/index.js';
import { bytes, DEVICE, PSK } from './helpers.js';

const clientRandom = Buffer.alloc(32, 2);
const serverRandom = Buffer.alloc(32, 3);
const keys = deriveSessionKeys(PSK, clientRandom, serverRandom, DEVICE);
const sessionId = Buffer.alloc(8, 4);
const pair = () => ({
  device: new Session({ role: 'device', deviceId: DEVICE, sessionId, keys }),
  hub: new Session({ role: 'hub', deviceId: DEVICE, sessionId, keys }),
});
const openError = (session: Session, packet: Uint8Array) => {
  const result = session.open(packet);
  return result.ok ? 'ok' : result.error;
};

describe('key schedule and AEAD', () => {
  it('derives four distinct values that depend on every input', () => {
    const all = (k: typeof keys) =>
      Buffer.concat([k.c2s.key, k.s2c.key, k.c2s.ivPrefix, k.s2c.ivPrefix]).toString('hex');
    expect(keys.c2s.key).toHaveLength(32);
    expect(keys.s2c.ivPrefix).toHaveLength(4);
    expect(keys.c2s.key).not.toEqual(keys.s2c.key);
    const other = Buffer.alloc(32, 9);
    for (const changed of [
      deriveSessionKeys(other, clientRandom, serverRandom, DEVICE),
      deriveSessionKeys(PSK, other, serverRandom, DEVICE),
      deriveSessionKeys(PSK, clientRandom, other, DEVICE),
      deriveSessionKeys(PSK, clientRandom, serverRandom, 'other'),
    ]) {
      expect(all(changed)).not.toBe(all(keys));
    }
    expect(() => deriveSessionKeys(Buffer.alloc(16), clientRandom, serverRandom, 'a')).toThrow(
      RangeError,
    );
  });

  it('builds the nonce from prefix and counter', () => {
    expect(Buffer.from(buildNonce(Buffer.from([1, 2, 3, 4]), 5n)).toString('hex')).toBe(
      '010203040000000000000005',
    );
    expect(() => buildNonce(Buffer.alloc(3), 1n)).toThrow(RangeError);
  });

  it('rejects a short or altered ciphertext', () => {
    const sealed = aeadSeal(keys.c2s, 1n, bytes('aad'), bytes('hi'));
    expect(aeadOpen(keys.c2s, 1n, bytes('aad'), sealed)).toEqual(bytes('hi'));
    expect(aeadOpen(keys.c2s, 2n, bytes('aad'), sealed)).toBeNull();
    expect(aeadOpen(keys.c2s, 1n, bytes('aae'), sealed)).toBeNull();
    expect(aeadOpen(keys.s2c, 1n, bytes('aad'), sealed)).toBeNull();
    expect(aeadOpen(keys.c2s, 1n, bytes('aad'), sealed.subarray(0, 15))).toBeNull();
  });
});

describe('session', () => {
  it('round-trips in both directions, counting from 1', () => {
    const { device, hub } = pair();
    expect(hub.highestReceived).toBe(-1n);
    for (let i = 1n; i <= 3n; i++) {
      expect(hub.open(device.seal(bytes(`up ${i}`)))).toEqual({
        ok: true,
        value: { type: 'data', plaintext: bytes(`up ${i}`), counter: i },
      });
      expect(device.open(hub.seal(bytes('down')))).toMatchObject({ value: { counter: i } });
    }
    expect(hub.highestReceived).toBe(3n);
  });

  it('fails when any single byte is flipped, without moving the window', () => {
    const { device, hub } = pair();
    const packet = device.seal(bytes('{"t":"hb"}'));
    for (let i = 0; i < packet.length; i++) {
      for (const bit of [0x01, 0x80]) {
        const tampered = Buffer.from(packet);
        tampered.writeUInt8(tampered.readUInt8(i) ^ bit, i);
        expect(hub.open(tampered).ok, `byte ${i}`).toBe(false);
      }
    }
    expect(hub.open(packet).ok).toBe(true);
  });

  it('drops replays, reflections and foreign packets', () => {
    const { device, hub } = pair();
    const packet = device.seal(bytes('a'));
    expect(openError(device, packet)).toBe('auth_failed'); // reflected to its sender
    expect(openError(hub, packet)).toBe('ok');
    expect(openError(hub, packet)).toBe('replay');
    const zero = encodeHeader(PacketType.DATA, sessionId, 0n);
    expect(openError(hub, Buffer.concat([zero, aeadSeal(keys.c2s, 0n, zero, bytes('x'))]))).toBe(
      'replay',
    );
    const other = new Session({
      role: 'device',
      deviceId: DEVICE,
      sessionId: Buffer.alloc(8),
      keys,
    });
    expect(openError(hub, other.seal(bytes('a')))).toBe('wrong_session');
    expect(openError(hub, Buffer.from([0x11]))).toBe('bad_length');
    expect(openError(hub, Buffer.concat([Buffer.from([0x12]), Buffer.alloc(16)]))).toBe(
      'not_sealed',
    );
  });

  it('closes both ends', () => {
    const { device, hub } = pair();
    const close = device.close();
    expect(device.closed).toBe(true);
    expect(() => device.seal(bytes('x'))).toThrow('session closed');
    expect(hub.open(close)).toMatchObject({ ok: true, value: { type: 'close' } });
    expect(hub.closed).toBe(true);
    expect(openError(hub, close)).toBe('closed');
  });

  it('requires the close plaintext', () => {
    const { hub } = pair();
    const header = encodeHeader(PacketType.CLOSE, sessionId, 1n);
    const forged = Buffer.concat([header, aeadSeal(keys.c2s, 1n, header, bytes('CLOSE'))]);
    expect(openError(hub, forged)).toBe('auth_failed');
    expect(hub.closed).toBe(false);
  });

  it('enforces the plaintext limit and counter exhaustion', () => {
    const { device } = pair();
    expect(device.seal(Buffer.alloc(MAX_PLAINTEXT_BYTES))).toHaveLength(1133);
    expect(() => device.seal(Buffer.alloc(MAX_PLAINTEXT_BYTES + 1))).toThrow(RangeError);
    Object.assign(device, { sendCounter: MAX_COUNTER });
    device.seal(bytes('last'));
    expect(() => device.seal(bytes('x'))).toThrow('counter exhausted');
  });
});

describe('replay window', () => {
  it('matches a model over any order of counters', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 300 }), { maxLength: 200 }), (counters) => {
        const window = new ReplayWindow();
        const seen = new Set<number>();
        let top = -1;
        for (const n of counters) {
          const expected = !seen.has(n) && n > top - 64;
          expect(window.check(BigInt(n))).toBe(expected);
          if (!expected) continue;
          window.commit(BigInt(n));
          seen.add(n);
          top = Math.max(top, n);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('handles jumps far beyond the window', () => {
    const window = new ReplayWindow();
    window.commit(1n);
    window.commit(MAX_COUNTER);
    expect(window.highest).toBe(MAX_COUNTER);
    expect(window.check(1n)).toBe(false);
    expect(window.check(MAX_COUNTER - 63n)).toBe(true);
    expect(window.check(MAX_COUNTER - 64n)).toBe(false);
  });
});

describe('cookie', () => {
  const source = { address: '192.0.2.10', port: 4000 };

  it('binds address, port, device id and client random', () => {
    const secret = Buffer.alloc(32, 1);
    const base = computeCookie(secret, source, 'a', clientRandom);
    expect(base).toHaveLength(16);
    expect(
      computeCookie(secret, { address: bytes('192.0.2.10'), port: 4000 }, 'a', clientRandom),
    ).toEqual(base);
    const jar = new CookieJar();
    const cookie = jar.issue(source, 'a', clientRandom);
    expect(jar.verify(cookie, source, 'a', clientRandom)).toBe(true);
    expect(jar.verify(cookie, { ...source, port: 4001 }, 'a', clientRandom)).toBe(false);
    expect(jar.verify(cookie, { ...source, address: '192.0.2.11' }, 'a', clientRandom)).toBe(false);
    expect(jar.verify(cookie, source, 'b', clientRandom)).toBe(false);
    expect(jar.verify(cookie, source, 'a', serverRandom)).toBe(false);
    expect(jar.verify(cookie.subarray(1), source, 'a', clientRandom)).toBe(false);
    expect(equalBytes(bytes('a'), bytes('a'))).toBe(true);
  });

  it('accepts the previous secret for one period only', () => {
    let now = 0;
    const jar = new CookieJar({ now: () => now });
    const first = jar.issue(source, 'a', clientRandom);
    const check = (cookie: Uint8Array) => jar.verify(cookie, source, 'a', clientRandom);
    now = 119_999;
    expect(jar.issue(source, 'a', clientRandom)).toEqual(first);
    now = 120_000;
    const second = jar.issue(source, 'a', clientRandom);
    expect(second).not.toEqual(first);
    expect(check(first)).toBe(true);
    now = 240_000;
    expect(check(first)).toBe(false);
    expect(check(second)).toBe(true);
    now = 600_000;
    expect(check(second)).toBe(false);
  });
});
