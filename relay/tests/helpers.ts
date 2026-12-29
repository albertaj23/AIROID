import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import {
  decodeRelay,
  DeviceHandshake,
  encodeRegistration,
  encodeRelay,
  HubProtocol,
  type HubResult,
  type RelayForward,
  type Session,
} from '@nexus/udp-protocol';
import type { HubCredential } from '../src/config.js';
import type { RelayServer } from '../src/server.js';

export const LOCAL = '127.0.0.1';

export function credential(): HubCredential {
  return { hubId: randomBytes(16).toString('hex'), secret: randomBytes(32) };
}

export async function until(condition: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error('condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** A loopback UDP socket that queues what it receives. */
export class Peer {
  readonly inbox: Buffer[] = [];
  private constructor(
    readonly socket: Socket,
    private readonly relayPort: number,
  ) {
    socket.on('message', (data) => this.inbox.push(data));
  }

  static async open(relayPort: number): Promise<Peer> {
    const socket = createSocket('udp4');
    await new Promise<void>((resolve) => socket.bind(0, LOCAL, resolve));
    socket.setRecvBufferSize(4 * 1024 * 1024);
    return new Peer(socket, relayPort);
  }

  send(data: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.send(data, this.relayPort, LOCAL, (e) => (e ? reject(e) : resolve()));
    });
  }

  async receive(): Promise<Buffer> {
    await until(() => this.inbox.length > 0);
    return this.inbox.shift() as Buffer;
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.socket.close(() => resolve()));
  }
}

export const toHub = (hubId: string, packet: Uint8Array): Uint8Array =>
  encodeRelay({
    type: 'to-hub',
    hubId: Buffer.from(hubId, 'hex'),
    peer: new Uint8Array(),
    packet,
  });

export const toDevice = (hubId: string, peer: Uint8Array, packet: Uint8Array): Uint8Array =>
  encodeRelay({ type: 'to-device', hubId: Buffer.from(hubId, 'hex'), peer, packet });

export const registration = (hub: HubCredential, atMs = Date.now()): Uint8Array =>
  encodeRegistration('hub-register', hub.secret, Buffer.from(hub.hubId, 'hex'), atMs);

/** An in-test hub: registers with the relay and speaks NXU to devices through it. */
export class TestHub {
  private readonly psks = new Map<string, Uint8Array>();
  readonly protocol = new HubProtocol({ lookupPsk: (id) => this.psks.get(id) });

  private constructor(
    readonly credential: HubCredential,
    readonly peer: Peer,
  ) {}

  static async start(server: RelayServer, hub: HubCredential): Promise<TestHub> {
    const self = new TestHub(hub, await Peer.open(server.port));
    const before = server.stats().registrations;
    await self.peer.send(registration(hub));
    await until(() => server.stats().registrations > before);
    return self;
  }

  provision(deviceId: string): Uint8Array {
    const psk = randomBytes(32);
    this.psks.set(deviceId, psk);
    return psk;
  }

  /** Receives one forwarded envelope, handles it and sends any reply back. */
  async serve(): Promise<{ result: HubResult; envelope: RelayForward }> {
    const decoded = decodeRelay(await this.peer.receive());
    if (!decoded.ok || !('packet' in decoded.value)) throw new Error('not a forward envelope');
    const envelope = decoded.value;
    const result = this.protocol.handle(envelope.packet, { address: envelope.peer, port: 0 });
    if (result.kind === 'reply') {
      await this.peer.send(toDevice(this.credential.hubId, envelope.peer, result.packet));
    }
    return { result, envelope };
  }
}

export class TestDevice {
  private constructor(
    readonly hubId: string,
    readonly deviceId: string,
    readonly psk: Uint8Array,
    readonly peer: Peer,
  ) {}

  static async start(server: RelayServer, hub: TestHub, deviceId: string): Promise<TestDevice> {
    const psk = hub.provision(deviceId);
    return new TestDevice(hub.credential.hubId, deviceId, psk, await Peer.open(server.port));
  }

  send(packet: Uint8Array): Promise<void> {
    return this.peer.send(toHub(this.hubId, packet));
  }

  /** The complete NXU handshake through the relay. */
  async connect(hub: TestHub): Promise<Session> {
    const handshake = new DeviceHandshake({ deviceId: this.deviceId, psk: this.psk });
    await this.send(handshake.start());
    await hub.serve();
    const hello2 = handshake.handle(await this.peer.receive());
    if (hello2.kind !== 'send') throw new Error('expected HELLO2');
    await this.send(hello2.packet);
    await hub.serve();
    const done = handshake.handle(await this.peer.receive());
    if (done.kind !== 'established') throw new Error('handshake failed');
    return done.session;
  }
}
