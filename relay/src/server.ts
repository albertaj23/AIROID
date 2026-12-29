import { createSocket } from 'node:dgram';
import { isIPv6 } from 'node:net';
import { Relay, type RelayOptions, type Snapshot } from './relay.js';

export interface ServerOptions extends RelayOptions {
  host: string;
  /** 0 picks a free port. */
  port: number;
}

export interface RelayServer {
  port: number;
  stats(): Snapshot;
  close(): Promise<void>;
}

const BUFFER_BYTES = 4 * 1024 * 1024;
const PRUNE_MS = 30_000;

export async function startRelay(options: ServerOptions): Promise<RelayServer> {
  const relay = new Relay(options);
  const socket = createSocket(isIPv6(options.host) ? 'udp6' : 'udp4');
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(options.port, options.host, () => {
      socket.off('error', reject);
      resolve();
    });
  });
  // Best effort: the kernel may cap these.
  for (const grow of [
    () => socket.setRecvBufferSize(BUFFER_BYTES),
    () => socket.setSendBufferSize(BUFFER_BYTES),
  ]) {
    try {
      grow();
    } catch {
      // keep the default
    }
  }

  const failed = (error: Error | null): void => {
    if (error) relay.counters.sendErrors++;
  };
  socket.on('message', (datagram, from) => {
    const out = relay.handle(datagram, from);
    if (!out) return;
    try {
      socket.send(out.packet, out.port, out.address, failed);
    } catch (error) {
      failed(error as Error);
    }
  });
  // Log the code only: never datagram contents.
  socket.on('error', (error: NodeJS.ErrnoException) => {
    console.error(`relay: socket error ${error.code ?? 'unknown'}`);
  });
  const timer = setInterval(() => relay.prune(), PRUNE_MS);
  timer.unref();

  return {
    port: socket.address().port,
    stats: () => relay.snapshot(),
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(timer);
        socket.close(() => resolve());
      }),
  };
}
