/**
 * In-test UDP peers built on @nexus/udp-protocol: a device, a minimal relay and a lossy path.
 * Everything binds 127.0.0.1 on an ephemeral port.
 */
import { createSocket, type Socket } from 'node:dgram';
import {
  decodeMessage,
  decodeRelay,
  DeviceHandshake,
  encodeMessage,
  encodeRelay,
  RecentCommands,
  verifyRegistration,
  type AckMessage,
  type Capability,
  type CmdMessage,
  type Message,
  type Session,
  type StateMap,
} from '@nexus/udp-protocol';

const LOCAL = '127.0.0.1';

export const bound = (): Promise<Socket> =>
  new Promise((resolve) => {
    const socket = createSocket('udp4');
    socket.on('error', () => {});
    socket.bind(0, LOCAL, () => resolve(socket));
  });

export const closed = (socket: Socket) =>
  new Promise<void>((resolve) => socket.close(() => resolve()));

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function until<T>(
  what: string,
  probe: () => T | Promise<T>,
  ms = 8000,
): Promise<NonNullable<T>> {
  const deadline = performance.now() + ms;
  for (;;) {
    const value = await probe();
    if (value) return value as NonNullable<T>;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

export const LIGHT: Capability[] = [
  { name: 'power', type: 'boolean', writable: true },
  { name: 'brightness', type: 'integer', min: 0, max: 100, writable: true },
];

export interface TestDeviceOptions {
  deviceId: string;
  /** base64url, as the API returns it. */
  key: string;
  /** The hub's UDP port, or the relay's. */
  port: number;
  /** Set to talk through a relay. */
  hubId?: string;
  caps?: Capability[];
  state?: StateMap;
}

export class TestDevice {
  readonly state: StateMap;
  /** Every command applied, by id (a retransmit must not apply twice). */
  readonly applied: string[] = [];
  /** How many `cmd` datagrams arrived, duplicates included. */
  received = 0;
  /** 'ok' applies and acks, 'refuse' answers ok:false, 'silent' never answers. */
  mode: 'ok' | 'refuse' | 'silent' = 'ok';
  session: Session | null = null;
  /** `hb` answers from the hub. */
  heartbeats = 0;
  private socket!: Socket;
  private readonly handshake: DeviceHandshake;
  private readonly recent = new RecentCommands();
  private heartbeat: NodeJS.Timeout | undefined;
  private established: (() => void) | undefined;

  constructor(private readonly options: TestDeviceOptions) {
    this.state = { ...(options.state ?? { power: false, brightness: 10 }) };
    this.handshake = new DeviceHandshake({
      deviceId: options.deviceId,
      psk: Buffer.from(options.key, 'base64url'),
    });
  }

  /** Handshakes, then sends `hello`. False if the hub stays silent for `ms`. */
  async connect(ms = 3000): Promise<boolean> {
    if (!this.socket) {
      this.socket = await bound();
      this.socket.on('message', (d) => this.receive(d));
    }
    this.session = null;
    let done = false;
    const welcomed = new Promise<void>((r) => (this.established = r)).then(() => (done = true));
    const deadline = performance.now() + ms;
    for (let attempt = 0; !done && performance.now() < deadline; attempt++) {
      // Alternate: repeat the last packet, then start over (a lost or stale cookie).
      const again = attempt % 2 === 1 ? this.handshake.lastPacket : null;
      this.transmit(again ?? this.handshake.start());
      await Promise.race([welcomed, sleep(100)]);
    }
    if (done) this.hello();
    return done;
  }

  hello(): void {
    this.send({ t: 'hello', caps: this.options.caps ?? LIGHT, fw: '1.0.0', state: this.state });
  }

  startHeartbeat(ms: number): void {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => this.send({ t: 'hb' }), ms);
  }
  stopHeartbeat(): void {
    clearInterval(this.heartbeat);
  }

  report(values: StateMap): void {
    Object.assign(this.state, values);
    this.send({ t: 'state', s: this.state });
  }

  send(message: Message): void {
    if (!this.session) return;
    const encoded = encodeMessage(message);
    if (!encoded.ok) throw new Error(encoded.error);
    this.transmit(this.session.seal(encoded.value));
  }

  async close(): Promise<void> {
    this.stopHeartbeat();
    if (this.socket) await closed(this.socket);
  }

  private transmit(packet: Uint8Array): void {
    const { hubId, port } = this.options;
    const datagram = hubId
      ? encodeRelay({
          type: 'to-hub',
          hubId: Buffer.from(hubId, 'hex'),
          peer: new Uint8Array(),
          packet,
        })
      : packet;
    this.socket.send(datagram, port, LOCAL);
  }

  private receive(datagram: Uint8Array): void {
    const type = datagram[0]! & 0x0f;
    if (type === 0x2 || type === 0x4) {
      const result = this.handshake.handle(datagram);
      if (result.kind === 'send') this.transmit(result.packet);
      else if (result.kind === 'established') {
        this.session = result.session;
        this.established?.();
      }
      return;
    }
    const opened = this.session?.open(datagram);
    if (!opened?.ok) return;
    if (opened.value.type === 'close') {
      this.session = null;
      return;
    }
    const decoded = decodeMessage(opened.value.plaintext);
    if (!decoded.ok) return;
    if (decoded.value.message.t === 'cmd') this.command(decoded.value.message);
    else if (decoded.value.message.t === 'hb') this.heartbeats++;
  }

  private command({ id, cap, val }: CmdMessage): void {
    this.received++;
    if (this.mode === 'silent') return;
    let ack: AckMessage | undefined = this.recent.get(id);
    if (!ack) {
      if (this.mode === 'refuse') ack = { t: 'ack', id, ok: false, err: 'jammed' };
      else {
        this.state[cap] = val;
        this.applied.push(id);
        ack = { t: 'ack', id, ok: true, s: { ...this.state } };
      }
      this.recent.remember(ack);
    }
    this.send(ack);
  }
}

/** The NXR/1 forwarding rules in miniature, for one hub. */
export class TestRelay {
  registrations = 0;
  private hub: { address: string; port: number } | undefined;
  private lastTimestamp: bigint | undefined;
  private readonly peers = new Map<string, { address: string; port: number }>();

  private constructor(
    private readonly socket: Socket,
    private readonly secret: Uint8Array,
  ) {
    socket.on('message', (data, from) => {
      const decoded = decodeRelay(data);
      if (!decoded.ok) return;
      const envelope = decoded.value;
      if (!('packet' in envelope)) {
        const ok = verifyRegistration(envelope, this.secret, Date.now(), this.lastTimestamp);
        if (!ok.ok) return;
        this.lastTimestamp = ok.value;
        this.hub = from;
        this.registrations++;
      } else if (envelope.type === 'to-hub') {
        if (!this.hub) return;
        const peer = Buffer.from(`${from.address}:${from.port}`);
        this.peers.set(peer.toString(), from);
        this.socket.send(encodeRelay({ ...envelope, peer }), this.hub.port, this.hub.address);
      } else if (from.port === this.hub?.port) {
        const to = this.peers.get(Buffer.from(envelope.peer).toString());
        if (to) this.socket.send(envelope.packet, to.port, to.address);
      }
    });
  }

  static async start(secret: Uint8Array): Promise<TestRelay> {
    return new TestRelay(await bound(), secret);
  }
  get port(): number {
    return this.socket.address().port;
  }
  close(): Promise<void> {
    return closed(this.socket);
  }
}

/** A path between devices and the hub that drops and reorders datagrams both ways. */
export class LossyPath {
  dropped = 0;
  forwarded = 0;
  /** Off until set, so the test decides when the weather starts. */
  lossy = false;
  private readonly upstream = new Map<number, Promise<Socket>>();
  private closing = false;

  private constructor(
    private readonly front: Socket,
    hubPort: number,
    private readonly random: () => number,
    private readonly loss: number,
  ) {
    front.on('message', (data, from) => {
      let up = this.upstream.get(from.port);
      if (!up) {
        up = bound().then((s) => {
          s.on('message', (reply) => this.pass(() => front.send(reply, from.port, LOCAL)));
          return s;
        });
        this.upstream.set(from.port, up);
      }
      void up.then((s) => this.pass(() => s.send(data, hubPort, LOCAL)));
    });
  }

  private pass(send: () => void): void {
    if (this.closing) return;
    if (!this.lossy) return send();
    if (this.random() < this.loss) {
      this.dropped++;
      return;
    }
    this.forwarded++;
    // A random delay larger than the gap between packets reorders them.
    setTimeout(() => !this.closing && send(), Math.floor(this.random() * 40));
  }

  static async start(hubPort: number, random: () => number, loss = 0.2): Promise<LossyPath> {
    return new LossyPath(await bound(), hubPort, random, loss);
  }
  get port(): number {
    return this.front.address().port;
  }
  async close(): Promise<void> {
    this.closing = true;
    await closed(this.front);
    for (const s of this.upstream.values()) await closed(await s);
  }
}
