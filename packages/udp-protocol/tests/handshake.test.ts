import { Buffer } from 'node:buffer';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  aeadSeal,
  decodePacket,
  deriveSessionKeys,
  DeviceHandshake,
  encodeCookie,
  encodeHeader,
  encodeHello2,
  encodeWelcome,
  HubProtocol,
  MAX_PENDING_SESSIONS,
  PacketType,
  type Source,
} from '../src/index.js';
import {
  bytes,
  connect,
  counterRandom,
  DEVICE,
  handshake,
  packetOf,
  PSK,
  SOURCE,
  world,
} from './helpers.js';

const OTHER: Source = { address: '198.51.100.7', port: 1234 };
const at = (port: number): Source => ({ address: '203.0.113.1', port });

describe('device handshake', () => {
  it('checks its configuration', () => {
    expect(() => new DeviceHandshake({ deviceId: '', psk: PSK })).toThrow(RangeError);
    expect(() => new DeviceHandshake({ deviceId: 'a', psk: Buffer.alloc(3) })).toThrow(RangeError);
  });

  it('walks idle → cookie → welcome → established', () => {
    const { hub } = world();
    const device = new DeviceHandshake({ deviceId: DEVICE, psk: PSK });
    expect(device.state).toBe('idle');
    expect(device.lastPacket).toBeNull();
    expect(device.handle(encodeCookie(Buffer.alloc(16)))).toEqual({
      kind: 'drop',
      reason: 'unexpected',
    });
    const hello = device.start();
    expect(device.state).toBe('awaiting-cookie');
    expect(device.lastPacket).toEqual(hello);
    expect(device.handle(Buffer.alloc(0))).toEqual({ kind: 'drop', reason: 'empty' });
    const earlyWelcome = encodeWelcome(Buffer.alloc(32), Buffer.alloc(8), Buffer.alloc(23));
    expect(device.handle(earlyWelcome).kind).toBe('drop');

    // A forged cookie does not wedge the handshake: the real one still wins.
    expect(device.handle(encodeCookie(Buffer.alloc(16))).kind).toBe('send');
    const hello2 = packetOf(device.handle(packetOf(hub.handle(hello, SOURCE))));
    expect(device.state).toBe('awaiting-welcome');
    expect(device.lastPacket).toEqual(hello2);

    const welcome = packetOf(hub.handle(hello2, SOURCE));
    expect(welcome.length).toBeLessThanOrEqual(hello2.length);
    expect(device.handle(welcome).kind).toBe('established');
    expect(device.state).toBe('established');
    expect(device.lastPacket).toBeNull();
    expect(device.handle(welcome)).toEqual({ kind: 'drop', reason: 'unexpected' });
    expect(device.handle(encodeCookie(Buffer.alloc(16))).kind).toBe('drop');
  });

  it('rejects a tampered or foreign WELCOME and keeps waiting', () => {
    const { hub } = world();
    const device = new DeviceHandshake({ deviceId: DEVICE, psk: PSK });
    const hello2 = packetOf(device.handle(packetOf(hub.handle(device.start(), SOURCE))));
    const welcome = packetOf(hub.handle(hello2, SOURCE));
    for (let i = 1; i < welcome.length; i++) {
      const tampered = Buffer.from(welcome);
      tampered.writeUInt8(tampered.readUInt8(i) ^ 1, i);
      expect(device.handle(tampered)).toEqual({ kind: 'drop', reason: 'auth_failed' });
    }
    expect(device.handle(welcome).kind).toBe('established');
  });

  it('rejects a WELCOME that authenticates but says something else', () => {
    const random = counterRandom();
    const device = new DeviceHandshake({ deviceId: DEVICE, psk: PSK, randomBytes: random });
    device.start();
    device.handle(encodeCookie(Buffer.alloc(16)));
    const clientRandom = Buffer.alloc(32);
    clientRandom.writeUInt32BE(1, 0);
    const serverRandom = Buffer.alloc(32, 5);
    const sessionId = Buffer.alloc(8, 6);
    const keys = deriveSessionKeys(PSK, clientRandom, serverRandom, DEVICE);
    const aad = encodeHeader(PacketType.WELCOME, sessionId, 0n);
    const sealed = aeadSeal(keys.s2c, 0n, aad, bytes('goodbye'));
    expect(device.handle(encodeWelcome(serverRandom, sessionId, sealed))).toEqual({
      kind: 'drop',
      reason: 'auth_failed',
    });
  });

  it('fails against a hub that holds a different key', () => {
    const hub = new HubProtocol({ lookupPsk: () => Buffer.alloc(32, 0x12) });
    expect(() => handshake(hub)).toThrow('handshake failed: drop');
  });
});

describe('hub handshake', () => {
  it('is stateless and silent until it has a reason to answer', () => {
    const { hub, keys } = world();
    const hello = new DeviceHandshake({ deviceId: 'nobody', psk: PSK }).start();
    expect(hub.handle(hello, SOURCE)).toEqual({ kind: 'drop', reason: 'unknown_device' });
    keys.set('nobody', Buffer.alloc(5));
    expect(hub.handle(hello, SOURCE)).toEqual({ kind: 'drop', reason: 'unknown_device' });
    expect(hub.handle(Buffer.from([0x99]), SOURCE)).toEqual({
      kind: 'drop',
      reason: 'bad_version',
    });
    expect(hub.handle(encodeCookie(Buffer.alloc(16)), SOURCE)).toEqual({
      kind: 'drop',
      reason: 'unexpected',
    });
    const forged = encodeHello2(DEVICE, Buffer.alloc(32), Buffer.alloc(16));
    expect(hub.handle(forged, SOURCE)).toEqual({ kind: 'drop', reason: 'bad_cookie' });
    expect(hub.isConnected(DEVICE)).toBe(false);
    expect(hub.seal(DEVICE, bytes('x'))).toBeNull();
    expect(hub.close(DEVICE)).toBeNull();
  });

  it('answers HELLO2 only from the address its cookie was issued to', () => {
    const { hub, keys } = world();
    const device = new DeviceHandshake({ deviceId: DEVICE, psk: PSK });
    const hello2 = packetOf(device.handle(packetOf(hub.handle(device.start(), SOURCE))));
    expect(hub.handle(hello2, OTHER)).toEqual({ kind: 'drop', reason: 'bad_cookie' });
    keys.delete(DEVICE); // revoked between the two messages
    expect(hub.handle(hello2, SOURCE)).toEqual({ kind: 'drop', reason: 'unknown_device' });
  });

  it('forgets cookies after two periods', () => {
    const { hub, clock } = world();
    const device = new DeviceHandshake({ deviceId: DEVICE, psk: PSK });
    const hello2 = packetOf(device.handle(packetOf(hub.handle(device.start(), SOURCE))));
    clock.now += 240_000;
    expect(hub.handle(hello2, SOURCE)).toEqual({ kind: 'drop', reason: 'bad_cookie' });
  });

  it('carries data both ways once confirmed', () => {
    const { hub } = world();
    const { session, hello2, welcome } = handshake(hub);
    // A retransmitted HELLO2 gets the very same WELCOME.
    expect(packetOf(hub.handle(hello2, SOURCE))).toEqual(welcome);
    expect(hub.isConnected(DEVICE)).toBe(false);
    expect(hub.seal(DEVICE, bytes('x'))).toBeNull();

    const up = session.seal(bytes('up'));
    expect(hub.handle(up, SOURCE)).toEqual({
      kind: 'data',
      deviceId: DEVICE,
      plaintext: bytes('up'),
      established: true,
    });
    expect(hub.handle(up, SOURCE)).toEqual({ kind: 'drop', reason: 'replay' });
    expect(hub.handle(session.seal(bytes('2')), SOURCE)).toMatchObject({ established: false });
    expect(packetOf(hub.handle(hello2, SOURCE))).toEqual(welcome);

    const down = hub.seal(DEVICE, bytes('down'));
    expect(down?.peer).toEqual(SOURCE);
    expect(session.open(down!.packet)).toMatchObject({ value: { plaintext: bytes('down') } });
    expect(hub.isConnected(DEVICE)).toBe(true);
  });

  it('keeps the active session until the new one proves the key', () => {
    const { hub } = world();
    const old = connect(hub);

    // Someone who knows only the device id, from their own address.
    const attacker = new DeviceHandshake({ deviceId: DEVICE, psk: Buffer.alloc(32, 0x66) });
    const hello2 = packetOf(attacker.handle(packetOf(hub.handle(attacker.start(), OTHER))));
    expect(hub.handle(hello2, OTHER).kind).toBe('reply');
    expect(hub.seal(DEVICE, bytes('x'))?.peer).toEqual(SOURCE);
    expect(hub.handle(old.seal(bytes('still here')), SOURCE).kind).toBe('data');

    // The real device restarts: its first DATA replaces the old session.
    const fresh = handshake(hub, at(1)).session;
    expect(hub.handle(fresh.seal(bytes('hi')), at(1))).toMatchObject({ established: true });
    expect(hub.handle(old.seal(bytes('late')), SOURCE)).toEqual({
      kind: 'drop',
      reason: 'unknown_session',
    });
    expect(hub.seal(DEVICE, bytes('x'))?.peer).toEqual(at(1));
  });

  it('bounds unconfirmed sessions per source and per device', () => {
    const { hub } = world();
    const first = handshake(hub, at(1)).session;
    const replaced = handshake(hub, at(1)).session;
    expect(hub.handle(first.seal(bytes('a')), at(1))).toMatchObject({ reason: 'unknown_session' });
    const rest = Array.from({ length: MAX_PENDING_SESSIONS }, (_, i) => handshake(hub, at(i + 2)));
    expect(hub.handle(replaced.seal(bytes('a')), at(1))).toMatchObject({
      reason: 'unknown_session',
    });
    expect(hub.handle(rest.at(-1)!.session.seal(bytes('a')), at(5)).kind).toBe('data');
  });

  it('follows an address change only on a newer packet', () => {
    const { hub } = world();
    const session = connect(hub);
    const late = session.seal(bytes('late'));
    const newer = session.seal(bytes('newer'));
    expect(hub.handle(newer, at(7)).kind).toBe('data');
    expect(hub.handle(late, at(8)).kind).toBe('data');
    expect(hub.seal(DEVICE, bytes('x'))?.peer).toEqual(at(7));
  });

  it('keeps its own copy of a binary peer address', () => {
    const { hub } = world();
    const address = Buffer.from([192, 0, 2, 1, 0, 80]);
    connect(hub, { address, port: 0 });
    address.fill(0);
    expect(hub.seal(DEVICE, bytes('x'))?.peer).toEqual({
      address: Buffer.from([192, 0, 2, 1, 0, 80]),
      port: 0,
    });
  });

  it('closes from either side', () => {
    const { hub } = world();
    const byDevice = connect(hub);
    expect(hub.handle(byDevice.close(), SOURCE)).toEqual({ kind: 'close', deviceId: DEVICE });
    expect(hub.isConnected(DEVICE)).toBe(false);

    const byHub = connect(hub);
    const out = hub.close(DEVICE);
    expect(byHub.open(out!.packet)).toMatchObject({ value: { type: 'close' } });
    expect(hub.isConnected(DEVICE)).toBe(false);
  });

  it('closing an unconfirmed session leaves the active one', () => {
    const { hub } = world();
    connect(hub);
    const pending = handshake(hub, at(1)).session;
    expect(hub.handle(pending.close(), at(1))).toEqual({ kind: 'drop', reason: 'closed' });
    expect(hub.isConnected(DEVICE)).toBe(true);
  });

  it('forgets everything about a revoked device', () => {
    const { hub } = world();
    const active = connect(hub);
    const pending = handshake(hub, at(1)).session;
    hub.forget(DEVICE);
    hub.forget(DEVICE);
    for (const session of [active, pending]) {
      expect(hub.handle(session.seal(bytes('x')), SOURCE)).toMatchObject({
        reason: 'unknown_session',
      });
    }
    // Also with only a pending session.
    handshake(hub);
    expect(hub.close(DEVICE)).toBeNull();
  });

  it('never reuses a session id', () => {
    const ids = [1, 1, 2];
    const counting = counterRandom();
    const hub = new HubProtocol({
      lookupPsk: () => PSK,
      randomBytes: (n) => (n === 8 ? Buffer.alloc(8, ids.shift()) : counting(n)),
    });
    handshake(hub, at(1));
    const { welcome } = handshake(hub, at(2));
    expect(decodePacket(welcome)).toMatchObject({ value: { sessionId: Buffer.alloc(8, 2) } });
  });
});

describe('hostile input to the hub', () => {
  it('random and mutated packets never throw and are never amplified', () => {
    const { hub } = world();
    const real = handshake(hub);
    const data = real.session.seal(bytes('{"t":"hb"}'));
    const corpus = [real.hello, real.hello2, real.welcome, data];
    const mutated = fc
      .tuple(
        fc.constantFrom(...corpus),
        fc.array(fc.tuple(fc.nat(200), fc.nat(255)), { maxLength: 4 }),
        fc.integer({ min: -40, max: 40 }),
      )
      .map(([packet, edits, resize]) => {
        const out = Buffer.alloc(Math.max(0, packet.length + resize));
        out.set(packet.subarray(0, out.length));
        for (const [i, v] of edits) if (i < out.length) out[i] = v;
        return out;
      });
    fc.assert(
      fc.property(
        fc.oneof(fc.uint8Array({ maxLength: 1300 }), mutated),
        fc.constantFrom(SOURCE, OTHER),
        (datagram, source) => {
          const result = hub.handle(datagram, source);
          if (result.kind === 'reply') {
            expect(result.packet.length).toBeLessThanOrEqual(datagram.length);
          }
        },
      ),
      { numRuns: 4000 },
    );
  });
});
