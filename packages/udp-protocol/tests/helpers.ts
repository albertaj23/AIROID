import { Buffer } from 'node:buffer';
import { DeviceHandshake, HubProtocol, type Session, type Source } from '../src/index.js';

export const PSK = Buffer.alloc(32, 0x11);
export const DEVICE = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0T1A';
export const SOURCE: Source = { address: '192.0.2.10', port: 50000 };
export const bytes = (text: string) => Buffer.from(text);

/** A deterministic, non-repeating "random" source. */
export function counterRandom() {
  let n = 0;
  return (length: number) => {
    const out = Buffer.alloc(length);
    out.writeUInt32BE(++n, 0);
    return out;
  };
}

export function world() {
  const keys = new Map<string, Uint8Array>([[DEVICE, PSK]]);
  const clock = { now: 1_000_000 };
  const hub = new HubProtocol({
    lookupPsk: (id) => keys.get(id),
    now: () => clock.now,
  });
  return { hub, keys, clock };
}

export function packetOf(result: { kind: string }): Uint8Array {
  if (!('packet' in result)) throw new Error(`no packet: ${JSON.stringify(result)}`);
  return result.packet as Uint8Array;
}

/** Runs the handshake; the hub session is still pending until the device sends DATA. */
export function handshake(
  hub: HubProtocol,
  source: Source = SOURCE,
  device = new DeviceHandshake({ deviceId: DEVICE, psk: PSK }),
) {
  const hello = device.start();
  const hello2 = packetOf(device.handle(packetOf(hub.handle(hello, source))));
  const welcome = packetOf(hub.handle(hello2, source));
  const done = device.handle(welcome);
  if (done.kind !== 'established') throw new Error(`handshake failed: ${done.kind}`);
  return { device, session: done.session, hello, hello2, welcome };
}

export function connect(hub: HubProtocol, source: Source = SOURCE): Session {
  const { session } = handshake(hub, source);
  const first = hub.handle(session.seal(bytes('first')), source);
  if (first.kind !== 'data') throw new Error(`not connected: ${first.kind}`);
  return session;
}
