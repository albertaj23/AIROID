/** The two ways datagrams reach the hub: the direct listener and the relay client. */
import { createSocket, type Socket } from 'node:dgram';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  decodeRelay,
  encodeRegistration,
  encodeRelay,
  RELAY_RENEW_MS,
  type Source,
} from '@nexus/udp-protocol';
import type { Clock, TimerHandle } from '../../core/clock.js';
import type { Logger } from '../../core/logger.js';

export interface UdpTransport {
  /** Never throws; UDP may lose anything anyway. */
  send(packet: Uint8Array, peer: Source): Promise<void>;
  close(): Promise<void>;
}
export type Receive = (datagram: Uint8Array, source: Source) => void;

export interface DirectListener extends UdpTransport {
  readonly port: number;
}

const family = (address: string) => (isIP(address) === 6 ? 'udp6' : 'udp4');

const bind = (socket: Socket, port: number, address: string): Promise<void> =>
  new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(port, address, () => {
      socket.off('error', reject);
      resolve();
    });
  });

const sendTo = (socket: Socket, datagram: Uint8Array, port: number, address: string) =>
  new Promise<void>((resolve) => {
    try {
      // Errors (unreachable, a spoofed port 0, a closed socket) are a lost datagram.
      socket.send(datagram, port, address, () => resolve());
    } catch {
      resolve();
    }
  });

const close = (socket: Socket) =>
  new Promise<void>((resolve) => {
    try {
      socket.close(() => resolve());
    } catch {
      resolve();
    }
  });

export async function openDirectListener(opts: {
  host: string;
  port: number;
  receive: Receive;
  log: Logger;
}): Promise<DirectListener> {
  const address = opts.host === 'localhost' ? '127.0.0.1' : opts.host;
  const socket = createSocket(family(address));
  try {
    await bind(socket, opts.port, address);
  } catch (err) {
    await close(socket);
    throw err;
  }
  socket.on('error', (err) => opts.log.warn({ err }, 'udp listener error'));
  socket.on('message', (data, from) => {
    opts.receive(data, { address: from.address, port: from.port });
  });
  const { port } = socket.address();
  return {
    port,
    send: (packet, peer) =>
      typeof peer.address === 'string'
        ? sendTo(socket, packet, peer.port, peer.address)
        : Promise.resolve(),
    close: () => close(socket),
  };
}

export async function openRelayClient(opts: {
  host: string;
  port: number;
  hubId: Uint8Array;
  secret: Uint8Array;
  receive: Receive;
  clock: Clock;
  log: Logger;
}): Promise<UdpTransport> {
  const { hubId, secret, clock, log } = opts;
  const hubHex = Buffer.from(hubId).toString('hex');
  let target: { address: string; family: 'udp4' | 'udp6' } | undefined;
  let socket: Socket | undefined;
  let timer: TimerHandle | undefined;
  let lastTimestamp = 0;
  let closed = false;

  const receive = (data: Buffer, from: { address: string; port: number }) => {
    if (from.port !== opts.port || from.address !== target?.address) return;
    const decoded = decodeRelay(data);
    if (!decoded.ok || decoded.value.type !== 'to-hub') return;
    const { peer, packet } = decoded.value;
    if (peer.byteLength === 0 || Buffer.from(decoded.value.hubId).toString('hex') !== hubHex)
      return;
    opts.receive(packet, { address: peer, port: 0 });
  };

  /** Resolves the relay's name (it may move) and opens the socket once there is an address. */
  const resolve = async () => {
    const found = await lookup(opts.host);
    if (closed) return;
    const next = { address: found.address, family: family(found.address) } as const;
    if (socket && target?.family !== next.family) {
      await close(socket);
      socket = undefined;
    }
    target = next;
    if (socket) return;
    const created = createSocket(next.family);
    const loopback = next.address === '::1' || next.address.startsWith('127.');
    const any = next.family === 'udp6' ? '::' : '0.0.0.0';
    await bind(created, 0, loopback ? next.address : any);
    created.on('error', (err) => log.warn({ err }, 'relay socket error'));
    created.on('message', receive);
    socket = created;
  };

  const register = async (type: 'hub-register' | 'hub-keepalive') => {
    try {
      await resolve();
    } catch (err) {
      log.warn({ err, relay: opts.host }, 'cannot reach the relay; will retry');
    }
    if (closed || !socket || !target) return;
    // The relay refuses a timestamp that is not newer than the last one.
    lastTimestamp = Math.max(clock.now().getTime(), lastTimestamp + 1);
    const datagram = encodeRegistration(type, secret, hubId, lastTimestamp);
    await sendTo(socket, datagram, opts.port, target.address);
  };

  const schedule = () => {
    timer = clock.setTimeout(() => {
      void register('hub-keepalive');
      schedule();
    }, RELAY_RENEW_MS);
  };
  await register('hub-register');
  schedule();

  return {
    async send(packet, peer) {
      if (typeof peer.address === 'string' || !socket || !target) return;
      const datagram = encodeRelay({ type: 'to-device', hubId, peer: peer.address, packet });
      await sendTo(socket, datagram, opts.port, target.address);
    },
    async close() {
      closed = true;
      if (timer !== undefined) clock.clearTimeout(timer);
      if (socket) await close(socket);
      socket = undefined;
    },
  };
}
