import { Buffer } from 'node:buffer';
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import {
  decodeMessage,
  decodeRelay,
  encodeMessage,
  encodeRelay,
  HubProtocol,
  type Message,
  type Source,
} from '@nexus/udp-protocol';

export const DEVICE_ID = 'dev_TEST';
export const KEY = Buffer.alloc(32, 0x11);
export const HUB_ID = Buffer.alloc(16, 0xc1);

function bind(): Promise<Socket> {
  const socket = createSocket('udp4');
  return new Promise((resolve) => socket.bind(0, '127.0.0.1', () => resolve(socket)));
}
const close = (socket: Socket) => new Promise<void>((resolve) => socket.close(() => resolve()));

/** Waits for real I/O; works under fake timers because it only uses setImmediate. */
export async function until(condition: () => boolean, ms = 5000): Promise<void> {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export interface TestHub {
  port: number;
  protocol: HubProtocol;
  /** Every message received, in order. */
  messages: Message[];
  /** Number of new sessions that sent a first packet. */
  sessions: number;
  closed: number;
  echoHeartbeats: boolean;
  send(message: Message): void;
  sendClose(): void;
  stop(): Promise<void>;
}

/** A hub on loopback. With `relay`, it speaks NXR/1 envelopes to that port. */
export async function testHub(relay?: { port: number }): Promise<TestHub> {
  const socket = await bind();
  const protocol = new HubProtocol({ lookupPsk: (id) => (id === DEVICE_ID ? KEY : undefined) });

  const reply = (packet: Uint8Array, to: Source) => {
    if (!relay) return socket.send(packet, to.port, to.address as string);
    const envelope = encodeRelay({
      type: 'to-device',
      hubId: HUB_ID,
      peer: to.address as Uint8Array,
      packet,
    });
    socket.send(envelope, relay.port, '127.0.0.1');
  };

  const hub: TestHub = {
    port: socket.address().port,
    protocol,
    messages: [],
    sessions: 0,
    closed: 0,
    echoHeartbeats: true,
    send(message) {
      const encoded = encodeMessage(message);
      if (!encoded.ok) throw new Error(encoded.error);
      const out = protocol.seal(DEVICE_ID, encoded.value);
      if (!out) throw new Error('device not connected');
      reply(out.packet, out.peer);
    },
    sendClose() {
      const out = protocol.close(DEVICE_ID);
      if (out) reply(out.packet, out.peer);
    },
    stop: () => close(socket),
  };

  socket.on('message', (datagram: Buffer, info: RemoteInfo) => {
    let source: Source = { address: info.address, port: info.port };
    let packet: Uint8Array = datagram;
    if (relay) {
      const envelope = decodeRelay(datagram);
      if (!envelope.ok || envelope.value.type !== 'to-hub') return;
      source = { address: envelope.value.peer, port: 0 };
      packet = envelope.value.packet;
    }
    const result = protocol.handle(packet, source);
    if (result.kind === 'reply') reply(result.packet, source);
    else if (result.kind === 'close') hub.closed += 1;
    else if (result.kind === 'data') {
      if (result.established) hub.sessions += 1;
      const decoded = decodeMessage(result.plaintext);
      if (!decoded.ok) return;
      hub.messages.push(decoded.value.message);
      if (decoded.value.message.t === 'hb' && hub.echoHeartbeats) hub.send({ t: 'hb' });
    }
  });
  return hub;
}

/** Envelope forwarding only: no registration, no limits (that is the relay service's job). */
export async function testRelay(hubPort: () => number) {
  const socket = await bind();
  const forwarded = { toHub: 0, toDevice: 0 };
  socket.on('message', (datagram: Buffer, info: RemoteInfo) => {
    const decoded = decodeRelay(datagram);
    if (!decoded.ok) return;
    const envelope = decoded.value;
    if (envelope.type === 'to-hub' && envelope.peer.byteLength === 0) {
      const peer = Buffer.alloc(6);
      Buffer.from(info.address.split('.').map(Number)).copy(peer);
      peer.writeUInt16BE(info.port, 4);
      forwarded.toHub += 1;
      socket.send(encodeRelay({ ...envelope, peer }), hubPort(), '127.0.0.1');
    } else if (envelope.type === 'to-device') {
      const peer = Buffer.from(envelope.peer);
      forwarded.toDevice += 1;
      socket.send(envelope.packet, peer.readUInt16BE(4), [...peer.subarray(0, 4)].join('.'));
    }
  });
  return { port: socket.address().port, forwarded, stop: () => close(socket) };
}
