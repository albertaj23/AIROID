/** The forwarding rules with a fake clock: expiry, limits, bounds and fuzzing. */
import { Buffer } from 'node:buffer';
import { randomBytes, randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { peerBytes, sourceKey } from '../src/address.js';
import { Relay, type Endpoint, type Limits } from '../src/relay.js';
import { LruMap, TokenBucket } from '../src/limits.js';
import { credential, registration, toDevice, toHub } from './helpers.js';

const hub = credential();
const hubAt: Endpoint = { address: '192.0.2.1', port: 4000 };
const device: Endpoint = { address: '198.51.100.7', port: 5000 };
const peer = peerBytes(device.address, device.port);
const packet = Buffer.from('nxu');

function setup(limits: Partial<Limits> = {}) {
  const clock = { ms: 1_000_000 };
  const relay = new Relay({ hubs: [hub], limits, now: () => clock.ms, monotonic: () => clock.ms });
  const register = () => relay.handle(registration(hub, clock.ms), hubAt);
  const up = (from = device) => relay.handle(toHub(hub.hubId, packet), from);
  const down = (to = peer, from = hubAt) => relay.handle(toDevice(hub.hubId, to, packet), from);
  return { clock, relay, register, up, down };
}

describe('expiry', () => {
  it('forgets a hub after 60 s without keepalive', () => {
    const { clock, relay, register, up, down } = setup();
    register();
    clock.ms += 59_999;
    expect(up()).toMatchObject(hubAt);
    clock.ms += 1;
    expect(up()).toBeNull();
    expect(down()).toBeNull();
    expect(relay.snapshot()).toMatchObject({
      hubsRegistered: 0,
      dropped: { unregistered_hub: 1, not_hub: 1 },
    });
  });

  it('forgets a device 90 s after its last packet; hub traffic does not keep it', () => {
    const { clock, relay, register, up, down } = setup();
    register();
    up();
    for (let i = 0; i < 8; i++) {
      clock.ms += 10_000;
      register();
      expect(down()).toMatchObject(device);
    }
    clock.ms += 10_000;
    register();
    expect(down()).toBeNull();
    expect(relay.snapshot()).toMatchObject({ peers: 0, dropped: { unknown_peer: 1 } });
    up();
    clock.ms += 90_000;
    relay.prune();
    expect(relay.snapshot().peers).toBe(0);
  });

  it('rejects a registration that is not newer than the last one', () => {
    const { clock, relay, register } = setup();
    register();
    register();
    relay.handle(registration(hub, clock.ms - 1), device);
    expect(relay.snapshot()).toMatchObject({ registrations: 1, dropped: { replayed: 2 } });
  });
});

describe('limits', () => {
  it('limits a source by address, whatever its port, and refills', () => {
    const { clock, relay, register, up } = setup({ source: { perSecond: 10, burst: 5 } });
    register();
    for (let port = 1; port <= 8; port++) up({ address: device.address, port });
    expect(relay.snapshot()).toMatchObject({ toHub: 5, dropped: { rate_source: 3 } });
    clock.ms += 100;
    expect(up()).not.toBeNull();
    expect(up()).toBeNull();
  });

  it('limits each direction of a hub separately', () => {
    const { relay, register, up, down } = setup({ hub: { perSecond: 1, burst: 3 } });
    register();
    for (let i = 0; i < 5; i++) up();
    for (let i = 0; i < 5; i++) down();
    expect(relay.snapshot()).toMatchObject({ toHub: 3, toDevice: 3, dropped: { rate_hub: 4 } });
  });

  it('does not apply the source limit to the registered hub', () => {
    const { relay, register, up, down } = setup({ source: { perSecond: 1, burst: 1 } });
    register();
    up();
    for (let i = 0; i < 20; i++) down();
    expect(relay.snapshot().toDevice).toBe(20);
  });

  it('keeps its tables bounded and evicts the least recently used', () => {
    const { relay, register, up, down } = setup({ maxPeersPerHub: 3, maxSources: 5 });
    register();
    up();
    for (let i = 1; i <= 100; i++) {
      up({ address: `203.0.113.${i}`, port: 1 });
      up();
    }
    expect(relay.snapshot()).toMatchObject({ peers: 3, sources: 5 });
    expect(down()).toMatchObject(device);
    expect(down(peerBytes('203.0.113.1', 1))).toBeNull();
  });
});

describe('hostile input', () => {
  it('never throws, never forwards junk and never answers', () => {
    const { relay, register } = setup({ source: { perSecond: 1e9, burst: 1e9 } });
    register();
    const valid = [
      // Same timestamp as the accepted registration, so the relay must always refuse it. A newer
      // one is a genuine re-registration: on the rare iteration where the mutation leaves it
      // intact, the hub would rightly move to the fuzz source and later forwards go there.
      registration(hub, 1_000_000),
      toHub(hub.hubId, packet),
      toDevice(hub.hubId, peer, packet),
    ];
    for (let i = 0; i < 6000; i++) {
      let data: Buffer;
      if (i % 2 === 0) {
        data = randomBytes(randomInt(0, 1500));
      } else {
        data = Buffer.from(valid[i % valid.length] as Uint8Array);
        data[randomInt(0, data.length)] = randomInt(0, 256);
        data = data.subarray(0, randomInt(0, data.length + 1));
      }
      const from = { address: i % 3 ? device.address : '2001:db8::1', port: randomInt(0, 3) };
      const out = relay.handle(data, from);
      if (out) {
        // Anything forwarded goes to the hub, which is authenticated, never back to the sender.
        expect(out).toMatchObject(hubAt);
        expect(out.packet.byteLength).toBeLessThanOrEqual(1200);
      }
    }
    expect(relay.snapshot().received).toBe(6001);
  });

  it('rejects oversized datagrams, port 0 and a device that names a peer', () => {
    const { relay, register } = setup();
    register();
    relay.handle(Buffer.alloc(1201), device);
    relay.handle(toHub(hub.hubId, packet), { address: device.address, port: 0 });
    const named = Buffer.from(toDevice(hub.hubId, peer, packet));
    named[4] = 0x3;
    relay.handle(named, device);
    expect(relay.snapshot().dropped).toEqual({ oversized: 1, bad_source: 1, malformed: 1 });
  });

  it('keeps a full-size forwarded envelope within 1200 bytes, over IPv6 too', () => {
    const { relay, register } = setup();
    register();
    const out = relay.handle(toHub(hub.hubId, Buffer.alloc(1133)), {
      address: 'fe80::1%en0',
      port: 1,
    });
    expect(out?.packet.byteLength).toBe(4 + 1 + 16 + 1 + 18 + 1133);
  });
});

describe('helpers', () => {
  it('encodes peers and source keys', () => {
    expect(peerBytes('192.0.2.1', 258).toString('hex')).toBe('c00002010102');
    expect(peerBytes('2001:db8::1', 1).toString('hex')).toBe(
      '20010db80000000000000000000000010001',
    );
    expect(peerBytes('::ffff:192.0.2.1', 1).toString('hex')).toBe(
      '00000000000000000000ffffc00002010001',
    );
    expect(sourceKey('2001:db8:1:2::1')).toBe(sourceKey('2001:db8:1:2:ffff::9'));
    expect(sourceKey('2001:db8:1:3::1')).not.toBe(sourceKey('2001:db8:1:2::1'));
  });

  it('LruMap and TokenBucket', () => {
    const map = new LruMap<number>(2);
    map.set('a', 1);
    map.set('b', 2);
    map.get('a');
    map.set('c', 3);
    expect([map.get('a'), map.get('b'), map.get('c')]).toEqual([1, undefined, 3]);
    const bucket = new TokenBucket({ perSecond: 1, burst: 1 }, 0);
    expect([bucket.take(0), bucket.take(500), bucket.take(1000)]).toEqual([true, false, true]);
  });
});
