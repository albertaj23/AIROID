import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { peerBytes } from '../src/address.js';
import { startRelay, type RelayServer } from '../src/server.js';
import {
  credential,
  LOCAL,
  Peer,
  registration,
  TestDevice,
  TestHub,
  toDevice,
  toHub,
  until,
} from './helpers.js';

const hubA = credential();
const hubB = credential();
let server: RelayServer;
const opened: Peer[] = [];

beforeEach(async () => {
  server = await startRelay({ host: LOCAL, port: 0, hubs: [hubA, hubB] });
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((peer) => peer.close()));
  await server.close();
});

const startHub = async (hub = hubA): Promise<TestHub> => {
  const started = await TestHub.start(server, hub);
  opened.push(started.peer);
  return started;
};
const startDevice = async (hub: TestHub, id = 'dev_1'): Promise<TestDevice> => {
  const device = await TestDevice.start(server, hub, id);
  opened.push(device.peer);
  return device;
};
const openPeer = async (): Promise<Peer> => {
  const peer = await Peer.open(server.port);
  opened.push(peer);
  return peer;
};
const dropped = (reason: string, count = 1): Promise<void> =>
  until(() => ((server.stats().dropped as Record<string, number>)[reason] ?? 0) >= count);
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100));

describe('forwarding over loopback', () => {
  it('passes an NXU handshake and encrypted DATA both ways, untouched', async () => {
    const hub = await startHub();
    const device = await startDevice(hub);
    const session = await device.connect(hub);

    const up = session.seal(Buffer.from('{"t":"hb"}'));
    await device.send(up);
    const { result, envelope } = await hub.serve();
    expect(Buffer.from(envelope.packet)).toEqual(Buffer.from(up));
    expect(Buffer.from(envelope.peer)).toEqual(peerBytes(LOCAL, device.peer.socket.address().port));
    expect(result).toMatchObject({ kind: 'data', deviceId: 'dev_1', established: true });

    const down = hub.protocol.seal('dev_1', Buffer.from('command'));
    if (!down) throw new Error('no session');
    await hub.peer.send(toDevice(hubA.hubId, envelope.peer, down.packet));
    const received = await device.peer.receive();
    // The device gets the bare NXU packet, without an envelope.
    expect(received).toEqual(Buffer.from(down.packet));
    const openedPacket = session.open(received);
    expect(openedPacket.ok && Buffer.from(openedPacket.value.plaintext).toString()).toBe('command');
    expect(server.stats()).toMatchObject({ toHub: 3, toDevice: 3, dropped: {} });
  });

  it('keeps two hubs apart', async () => {
    const a = await startHub(hubA);
    const b = await startHub(hubB);
    const devA = await startDevice(a, 'dev_a');
    const devB = await startDevice(b, 'dev_b');
    await devA.send(Buffer.from('for A'));
    await devB.send(Buffer.from('for B'));
    const fromA = await a.serve();
    const fromB = await b.serve();
    expect(Buffer.from(fromA.envelope.packet).toString()).toBe('for A');
    expect(Buffer.from(fromB.envelope.packet).toString()).toBe('for B');

    // Hub B may not reach A's device, under its own id or under A's.
    await b.peer.send(toDevice(hubB.hubId, fromA.envelope.peer, Buffer.from('x')));
    await dropped('unknown_peer');
    await b.peer.send(toDevice(hubA.hubId, fromA.envelope.peer, Buffer.from('x')));
    await dropped('not_hub');
    // Nor hub A, by posing as one of its devices.
    await b.peer.send(toHub(hubA.hubId, Buffer.from('x')));
    await dropped('from_hub');
    await settle();
    expect(devA.peer.inbox).toHaveLength(0);
    expect(a.peer.inbox).toHaveLength(0);
  });

  it('does not let a hub send to an address that never wrote to it', async () => {
    const hub = await startHub();
    const stranger = await openPeer();
    const address = peerBytes(LOCAL, stranger.socket.address().port);
    await hub.peer.send(toDevice(hubA.hubId, address, Buffer.from('spray')));
    await dropped('unknown_peer');
    await settle();
    expect(stranger.inbox).toHaveLength(0);
  });

  it('drops silently for unknown and unregistered hubs, and never answers the sender', async () => {
    const sender = await openPeer();
    await sender.send(toHub(credential().hubId, Buffer.from('x')));
    await sender.send(registration(credential()));
    await dropped('unknown_hub', 2);
    await sender.send(toHub(hubB.hubId, Buffer.from('x')));
    await dropped('unregistered_hub');
    await sender.send(toDevice(hubB.hubId, peerBytes(LOCAL, 9), Buffer.from('x')));
    await dropped('not_hub');
    await sender.send(registration({ hubId: hubB.hubId, secret: credential().secret }));
    await dropped('bad_mac');
    await sender.send(registration(hubB, Date.now() - 61_000));
    await dropped('stale');
    await settle();
    expect(sender.inbox).toHaveLength(0);
    expect(server.stats()).toMatchObject({ registrations: 0, hubsRegistered: 0 });
  });

  it('does not let a replayed registration move a hub', async () => {
    const real = await openPeer();
    const thief = await openPeer();
    const device = await openPeer();
    const captured = registration(hubA);
    await real.send(captured);
    await until(() => server.stats().registrations === 1);
    await thief.send(captured);
    await dropped('replayed');
    await device.send(toHub(hubA.hubId, Buffer.from('x')));
    await real.receive();
    expect(thief.inbox).toHaveLength(0);
  });

  it('survives 2000 packets without loss and keeps its tables small', async () => {
    const total = 2000;
    const relay = await startRelay({
      host: LOCAL,
      port: 0,
      hubs: [hubA],
      limits: { source: { perSecond: 1e6, burst: 1e6 } },
    });
    const hub = await TestHub.start(relay, hubA);
    const senders = await Promise.all([1, 2, 3, 4].map(() => Peer.open(relay.port)));
    opened.push(hub.peer, ...senders);
    for (let i = 0; i < total; i += 100) {
      await Promise.all(
        Array.from({ length: 100 }, (_, j) =>
          (senders[j % senders.length] as Peer).send(
            toHub(hubA.hubId, Buffer.from(`packet-${i + j}`)),
          ),
        ),
      );
      // Paced by what has arrived, so the test measures the relay and not socket buffers.
      await until(() => hub.peer.inbox.length >= i + 100);
    }
    expect(hub.peer.inbox).toHaveLength(total);
    expect(relay.stats()).toMatchObject({ toHub: total, sendErrors: 0, peers: 4, sources: 1 });
    await relay.close();
  });
});
