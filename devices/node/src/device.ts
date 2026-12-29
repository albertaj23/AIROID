import { Buffer } from 'node:buffer';
import { createSocket, type Socket } from 'node:dgram';
import {
  decodeMessage,
  decodePacket,
  DeviceHandshake,
  encodeMessage,
  encodeRelay,
  HEARTBEAT_MS,
  HUB_ID_BYTES,
  isStateMap,
  OFFLINE_AFTER_MS,
  PacketType,
  PSK_BYTES,
  RecentCommands,
  STATE_REPORT_MS,
  type AckMessage,
  type CmdMessage,
  type Message,
  type Session,
  type StateMap,
} from '@nexus/udp-protocol';
import {
  driftState,
  parseProfile,
  PROFILES,
  rejectCommand,
  type Profile,
  type ProfileName,
} from './profiles.js';

export interface Endpoint {
  host: string;
  port: number;
}
export interface RelayTarget extends Endpoint {
  /** 32 hex characters, or the 16 bytes. */
  hubId: string | Uint8Array;
}

export interface Timing {
  /** First handshake retry; doubles up to `maxBackoffMs`. */
  retryMs: number;
  maxBackoffMs: number;
  heartbeatMs: number;
  stateReportMs: number;
  /** Nothing authenticated from the hub for this long: handshake again. */
  hubSilenceMs: number;
  driftMs: number;
}

export const DEFAULT_TIMING: Timing = {
  retryMs: 1000,
  maxBackoffMs: 30_000,
  heartbeatMs: HEARTBEAT_MS,
  stateReportMs: STATE_REPORT_MS,
  hubSilenceMs: OFFLINE_AFTER_MS,
  driftMs: 5000,
};

/** `hello` is sent again this long after WELCOME, in case the first copy was lost. */
const HELLO_REPEAT_MS = [1000, 3000];

export interface DeviceOptions {
  deviceId: string;
  /** The device key: 32 bytes, or their base64url form. */
  key: string | Uint8Array;
  /** Exactly one of `hub` (direct) and `relay`. */
  hub?: Endpoint;
  relay?: RelayTarget;
  profile: ProfileName | Profile;
  /** Local address to bind (default: any). */
  bindAddress?: string;
  timing?: Partial<Timing>;
  /** Source of [0, 1) numbers for drift and backoff jitter. */
  random?: () => number;
}

export interface DeviceEvents {
  connected: [];
  disconnected: [reason: 'hub_close' | 'hub_silent'];
  command: [{ id: string; cap: string; val: CmdMessage['val']; ok: boolean; duplicate: boolean }];
  state: [StateMap];
  error: [Error];
}

export interface DeviceHandle {
  readonly deviceId: string;
  readonly connected: boolean;
  /** A copy of the current state. */
  readonly state: StateMap;
  /** Changes values locally (a physical switch, a test reading) and reports them. */
  set(values: StateMap): void;
  on<E extends keyof DeviceEvents>(
    event: E,
    listener: (...args: DeviceEvents[E]) => void,
  ): () => void;
  /** Sends CLOSE and releases the socket. */
  stop(): Promise<void>;
}

function toKey(key: string | Uint8Array): Uint8Array {
  const bytes = typeof key === 'string' ? Buffer.from(key, 'base64url') : Buffer.from(key);
  // The message never includes the key.
  if (bytes.length !== PSK_BYTES) throw new Error(`device key must be ${PSK_BYTES} bytes`);
  return bytes;
}

function toHubId(hubId: string | Uint8Array): Uint8Array {
  const bytes = typeof hubId === 'string' ? Buffer.from(hubId, 'hex') : Buffer.from(hubId);
  if (bytes.length !== HUB_ID_BYTES) throw new Error('hubId must be 32 hex characters');
  return bytes;
}

type Listener = (...args: unknown[]) => void;

class Device implements DeviceHandle {
  readonly deviceId: string;
  private readonly profile: Profile;
  private readonly current: StateMap;
  private readonly timing: Timing;
  private readonly random: () => number;
  private readonly target: Endpoint;
  private readonly hubId: Uint8Array | null;
  private readonly socket: Socket;
  private readonly handshake: DeviceHandshake;
  private readonly recent = new RecentCommands();
  private readonly listeners = new Map<keyof DeviceEvents, Set<Listener>>();
  private session: Session | null = null;
  private attempts = 0;
  private stopping: Promise<void> | null = null;
  private retryTimer: NodeJS.Timeout | undefined;
  private silenceTimer: NodeJS.Timeout | undefined;
  private helloTimers: NodeJS.Timeout[] = [];
  private intervals: NodeJS.Timeout[] = [];

  constructor(options: DeviceOptions) {
    const { hub, relay } = options;
    if (!hub === !relay) throw new Error('give exactly one of hub and relay');
    this.target = (hub ?? relay) as Endpoint;
    this.hubId = relay ? toHubId(relay.hubId) : null;
    this.deviceId = options.deviceId;
    this.profile = parseProfile(
      typeof options.profile === 'string' ? PROFILES[options.profile] : options.profile,
    );
    this.current = { ...this.profile.state };
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.random = options.random ?? Math.random;
    this.handshake = new DeviceHandshake({ deviceId: options.deviceId, psk: toKey(options.key) });

    this.socket = createSocket(this.target.host.includes(':') ? 'udp6' : 'udp4');
    this.socket.on('error', (error) => this.emit('error', error));
    this.socket.on('message', (datagram) => this.receive(datagram));
    this.socket.bind({ port: 0, address: options.bindAddress }, () => {
      if (this.stopping) return;
      this.connect();
      this.intervals = [
        setInterval(() => this.send({ t: 'hb' }), this.timing.heartbeatMs),
        setInterval(() => this.report(), this.timing.stateReportMs),
        setInterval(() => this.tick(), this.timing.driftMs),
      ];
    });
  }

  get connected(): boolean {
    return this.session !== null;
  }

  get state(): StateMap {
    return { ...this.current };
  }

  set(values: StateMap): void {
    if (!isStateMap(values)) throw new Error('invalid state values');
    Object.assign(this.current, values);
    this.changed();
    this.report();
  }

  on<E extends keyof DeviceEvents>(
    event: E,
    listener: (...args: DeviceEvents[E]) => void,
  ): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set.add(listener as Listener));
    return () => void set.delete(listener as Listener);
  }

  stop(): Promise<void> {
    this.stopping ??= new Promise((resolve) => {
      this.clearTimers();
      const done = () => this.socket.close(() => resolve());
      const packet = this.session?.close();
      this.session = null;
      if (packet) this.transmit(packet, done);
      else done();
    });
    return this.stopping;
  }

  private emit<E extends keyof DeviceEvents>(event: E, ...args: DeviceEvents[E]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(...args);
    }
  }

  private transmit(packet: Uint8Array, done?: () => void): void {
    const datagram = this.hubId
      ? encodeRelay({ type: 'to-hub', hubId: this.hubId, peer: new Uint8Array(), packet })
      : packet;
    this.socket.send(datagram, this.target.port, this.target.host, (error) => {
      if (error) this.emit('error', error);
      done?.();
    });
  }

  private send(message: Message): void {
    if (!this.session) return;
    const encoded = encodeMessage(message);
    if (encoded.ok) this.transmit(this.session.seal(encoded.value));
    else this.emit('error', new Error(`cannot send ${message.t}: ${encoded.error}`));
  }

  /** Starts a handshake. An existing session stays in use until the new one is ready. */
  private connect(): void {
    this.attempts = 0;
    this.transmit(this.handshake.start());
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    clearTimeout(this.retryTimer);
    const { retryMs, maxBackoffMs } = this.timing;
    const delay = Math.min(maxBackoffMs, retryMs * 2 ** this.attempts);
    this.retryTimer = setTimeout(
      () => {
        this.attempts += 1;
        // Alternate: resend the same packet (a lost WELCOME is repeated), then start over.
        const again = this.attempts % 2 === 1 ? this.handshake.lastPacket : null;
        this.transmit(again ?? this.handshake.start());
        this.scheduleRetry();
      },
      delay * (1 + this.random() * 0.2),
    );
  }

  private receive(datagram: Uint8Array): void {
    if (this.stopping) return;
    const decoded = decodePacket(datagram);
    if (!decoded.ok) return;
    const { type } = decoded.value;
    if (type === 'cookie' || type === 'welcome') {
      const result = this.handshake.handle(datagram);
      if (result.kind === 'send') this.transmit(result.packet);
      else if (result.kind === 'established') this.established(result.session);
      return;
    }
    if (!this.session || (datagram[0]! & 0x0f) === PacketType.HELLO) return;
    const opened = this.session.open(datagram);
    if (!opened.ok) return;
    if (opened.value.type === 'close') {
      this.drop('hub_close');
      // Wait before coming back; the hub asked us to go.
      this.retryTimer = setTimeout(() => this.connect(), this.timing.retryMs);
      return;
    }
    this.heard();
    const message = decodeMessage(opened.value.plaintext);
    if (message.ok && message.value.message.t === 'cmd') this.command(message.value.message);
  }

  private established(session: Session): void {
    clearTimeout(this.retryTimer);
    const resumed = this.session !== null;
    this.session = session;
    this.heard();
    this.hello();
    this.helloTimers.forEach(clearTimeout);
    this.helloTimers = HELLO_REPEAT_MS.map((ms) => setTimeout(() => this.hello(), ms));
    if (!resumed) this.emit('connected');
  }

  private hello(): void {
    this.send({
      t: 'hello',
      caps: this.profile.capabilities,
      fw: this.profile.fw as string,
      state: this.current,
    });
  }

  private heard(): void {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      // Heartbeats carry no reply in NXU/1, so silence is not proof of a problem: refresh the
      // session without dropping it. The device reports disconnected only if that fails too.
      this.connect();
      this.silenceTimer = setTimeout(() => this.drop('hub_silent'), this.timing.hubSilenceMs);
    }, this.timing.hubSilenceMs);
  }

  private drop(reason: 'hub_close' | 'hub_silent'): void {
    if (!this.session) return;
    this.session = null;
    clearTimeout(this.silenceTimer);
    clearTimeout(this.retryTimer);
    this.helloTimers.forEach(clearTimeout);
    if (reason === 'hub_silent') this.connect();
    this.emit('disconnected', reason);
  }

  private command({ id, cap, val }: CmdMessage): void {
    const previous = this.recent.get(id);
    if (previous) {
      this.send(previous);
      this.emit('command', { id, cap, val, ok: previous.ok, duplicate: true });
      return;
    }
    const reason = rejectCommand(this.profile, cap, val);
    let ack: AckMessage;
    if (reason === null) {
      this.current[cap] = val;
      driftState(this.profile, this.current, this.random);
      ack = { t: 'ack', id, ok: true, s: { ...this.current } };
    } else {
      ack = { t: 'ack', id, ok: false, err: reason };
    }
    this.recent.remember(ack);
    this.send(ack);
    this.emit('command', { id, cap, val, ok: ack.ok, duplicate: false });
    if (ack.ok) this.changed();
  }

  private changed(): void {
    this.emit('state', this.state);
  }

  private report(): void {
    this.send({ t: 'state', s: this.current });
  }

  private tick(): void {
    if (!driftState(this.profile, this.current, this.random)) return;
    this.changed();
    this.report();
  }

  private clearTimers(): void {
    clearTimeout(this.retryTimer);
    clearTimeout(this.silenceTimer);
    this.helloTimers.forEach(clearTimeout);
    this.intervals.forEach(clearInterval);
  }
}

/** Starts an emulated device. It connects (and reconnects) on its own until `stop()`. */
export function startDevice(options: DeviceOptions): DeviceHandle {
  return new Device(options);
}
