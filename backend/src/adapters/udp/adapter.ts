/**
 * Real devices over NXU/1 (ADR-0013). `HubProtocol` authenticates; this adapter turns messages into
 * state, status and capabilities, and commands into retransmitted `cmd` messages.
 *
 *  - Online on any authenticated message; offline after `offlineAfterMs` of silence or a CLOSE.
 *  - Every `hb` is answered with an `hb`: devices start a new handshake when they hear nothing
 *    authenticated for 65 s. `hello` may arrive several times; only changes are reported.
 *  - A relay never acknowledges a registration, so only device traffic through it confirms it.
 *  - A command resolves on the matching `ack`. Without one it is retransmitted until the command
 *    timeout; the command manager, whose timer started first, records `timed_out`.
 *  - Nothing is ever sent to a source that has not proved itself, apart from the cookie reply,
 *    which is smaller than the request.
 */
import { randomBytes } from 'node:crypto';
import { Capability as CapabilitySchema, type Capability, type StateMap } from '@nexus/contracts';
import {
  decodeMessage,
  encodeMessage,
  HubProtocol,
  PacketType,
  type Message,
  type PskLookup,
  type Source,
} from '@nexus/udp-protocol';
import type {
  AdapterContext,
  CommandResult,
  DeviceAdapter,
  DeviceCommand,
} from '../../core/adapter.js';
import { checkCapabilityValue, findCapability } from '../../core/capabilities.js';
import type { TimerHandle } from '../../core/clock.js';
import { createRateLimiter, type Rate } from './rate-limit.js';
import { retransmit } from './retransmit.js';
import {
  openDirectListener,
  openRelayClient,
  type DirectListener,
  type UdpTransport,
} from './sockets.js';

export interface UdpAdapterOptions {
  direct?: { host: string; port: number };
  relay?: { host: string; port: number; hubId: Uint8Array; secret: Uint8Array };
  lookupPsk: PskLookup;
  offlineAfterMs: number;
  commandTimeoutMs: number;
}

export interface UdpAdapter extends DeviceAdapter {
  readonly type: 'udp';
  /** The bound port of the direct listener; undefined when off or it could not bind. */
  directPort(): number | undefined;
  /** Undefined without a relay. */
  relayStatus(): 'registering' | 'active' | undefined;
  /** Drops every session of the device (revoke, key rotation, deletion) and marks it offline. */
  forget(deviceId: string): void;
}

/** Handshake packets cost a key lookup; data packets are cheap to refuse. */
export const HANDSHAKE_RATE: Rate = { perSecond: 10, burst: 50 };
export const DATAGRAM_RATE: Rate = { perSecond: 200, burst: 400 };
const GLOBAL_HANDSHAKE_RATE: Rate = { perSecond: 500, burst: 1000 };
/** Relay devices but no traffic through the relay for this long: warn (once per silence). */
export const RELAY_SILENCE_WARN_MS = 180_000;
/** Past the manager's own timeout, so it (not this adapter) decides `timed_out`. */
const GIVE_UP_GRACE_MS = 100;

interface Managed {
  viaRelay: boolean;
  capabilities: Capability[];
  reported: StateMap;
  online: boolean;
  offlineTimer?: TimerHandle;
}
interface Pending {
  deviceId: string;
  capability: string;
  value: DeviceCommand['value'];
  stop(): void;
  resolve(result: CommandResult): void;
}

const HEARTBEAT = Buffer.from(JSON.stringify({ t: 'hb' }));

const offlineResult = (message: string): CommandResult => ({
  ok: false,
  code: 'DEVICE_OFFLINE',
  message,
});
const failed = (message: string): CommandResult => ({ ok: false, code: 'ADAPTER_ERROR', message });

/** Only values the device's own capabilities accept. */
const validState = (capabilities: readonly Capability[], state: StateMap): StateMap => {
  const out: StateMap = {};
  for (const [name, value] of Object.entries(state)) {
    const cap = findCapability(capabilities, name);
    if (cap && checkCapabilityValue(cap, value).ok) out[name] = value;
  }
  return out;
};

export function createUdpAdapter(ctx: AdapterContext, options: UdpAdapterOptions): UdpAdapter {
  const { clock, log } = ctx;
  const hub = new HubProtocol({ lookupPsk: options.lookupPsk, now: () => clock.now().getTime() });
  const devices = new Map<string, Managed>();
  /** Devices that may hold a session, to say CLOSE to on shutdown. */
  const sessions = new Set<string>();
  const pending = new Map<string, Pending>();
  const handshakes = createRateLimiter(clock, HANDSHAKE_RATE);
  const allHandshakes = createRateLimiter(clock, GLOBAL_HANDSHAKE_RATE);
  const datagrams = createRateLimiter(clock, DATAGRAM_RATE);
  let direct: DirectListener | undefined;
  let relay: UdpTransport | undefined;
  /** Last envelope from the relay, and when the current watch for one began. */
  let relayHeardAt: number | undefined;
  let relayWatch: TimerHandle | undefined;
  let relayWarned = false;
  const now = () => clock.now().getTime();

  const watchRelay = (since: number) => {
    relayWatch = clock.setTimeout(() => {
      const silent = (relayHeardAt ?? 0) < since;
      if (silent && !relayWarned && [...devices.values()].some((d) => d.viaRelay)) {
        relayWarned = true;
        log.warn(
          { relay: options.relay?.host },
          'no device traffic through the relay; check the relay address, hub id and secret',
        );
      }
      watchRelay(now());
    }, RELAY_SILENCE_WARN_MS);
  };

  const send = (packet: Uint8Array, peer: Source): Promise<void> => {
    const transport = typeof peer.address === 'string' ? direct : relay;
    return transport?.send(packet, peer) ?? Promise.resolve();
  };

  const settle = (commandId: string, result: CommandResult) => {
    const command = pending.get(commandId);
    if (!command) return;
    pending.delete(commandId);
    command.stop();
    command.resolve(result);
  };
  const failPending = (deviceId: string, result: CommandResult) => {
    for (const [id, p] of pending) if (p.deviceId === deviceId) settle(id, result);
  };

  const clearOfflineTimer = (device: Managed) => {
    if (device.offlineTimer !== undefined) clock.clearTimeout(device.offlineTimer);
    delete device.offlineTimer;
  };
  const goOffline = (deviceId: string) => {
    const device = devices.get(deviceId);
    if (!device) return;
    clearOfflineTimer(device);
    if (!device.online) return;
    device.online = false;
    ctx.reportStatus(deviceId, 'offline');
  };
  const heard = (deviceId: string, device: Managed) => {
    clearOfflineTimer(device);
    device.offlineTimer = clock.setTimeout(() => goOffline(deviceId), options.offlineAfterMs);
    if (device.online) return;
    device.online = true;
    ctx.reportStatus(deviceId, 'online');
  };

  const report = (deviceId: string, device: Managed, state: StateMap) => {
    const patch = validState(device.capabilities, state);
    if (Object.keys(patch).length === 0) return;
    Object.assign(device.reported, patch);
    ctx.reportState(deviceId, patch);
  };

  const onMessage = (deviceId: string, device: Managed, message: Message) => {
    switch (message.t) {
      case 'hello': {
        // The contract has the last word on what a capability is.
        const capabilities = message.caps.flatMap((c) => {
          const parsed = CapabilitySchema.safeParse(c);
          return parsed.success ? [parsed.data] : [];
        });
        device.capabilities = capabilities;
        ctx.reportCapabilities?.(deviceId, capabilities);
        report(deviceId, device, message.state);
        break;
      }
      case 'state':
        report(deviceId, device, message.s);
        break;
      case 'ack': {
        // Duplicates and acks for other devices' or finished commands are ignored.
        const command = pending.get(message.id);
        if (command?.deviceId !== deviceId) break;
        if (!message.ok) {
          const reason = message.err.replace(/\p{Cc}/gu, ' ').trim();
          settle(message.id, failed(reason || 'The device refused the command'));
          break;
        }
        const reported = validState(device.capabilities, {
          [command.capability]: command.value,
          ...message.s,
        });
        Object.assign(device.reported, reported);
        settle(message.id, { ok: true, reported });
        break;
      }
      case 'hb': {
        const out = hub.seal(deviceId, HEARTBEAT);
        if (out) void send(out.packet, out.peer);
        break;
      }
      default:
        // A cmd from a device means nothing.
        break;
    }
  };

  const receive = (datagram: Uint8Array, source: Source) => {
    try {
      if (typeof source.address !== 'string') {
        relayHeardAt = now();
        relayWarned = false;
      }
      const key =
        typeof source.address === 'string'
          ? source.address
          : `relay:${Buffer.from(source.address).toString('hex')}`;
      const type = (datagram[0] ?? 0) & 0x0f;
      if (type === PacketType.HELLO || type === PacketType.HELLO2) {
        if (!handshakes.take(key) || !allHandshakes.take('all')) return;
      } else if (!datagrams.take(key)) return;

      const result = hub.handle(datagram, source);
      if (result.kind === 'reply') {
        void send(result.packet, source);
        return;
      }
      if (result.kind === 'drop') return;
      const device = devices.get(result.deviceId);
      if (result.kind === 'close') {
        sessions.delete(result.deviceId);
        goOffline(result.deviceId);
        return;
      }
      if (!device) {
        // Deleted or revoked meanwhile: its session goes too. A device that only isn't attached
        // yet (hub still starting) keeps it.
        if (!options.lookupPsk(result.deviceId)) hub.forget(result.deviceId);
        return;
      }
      sessions.add(result.deviceId);
      const decoded = decodeMessage(result.plaintext);
      // Capabilities and state first, so whoever sees "online" sees them too.
      if (decoded.ok) onMessage(result.deviceId, device, decoded.value.message);
      heard(result.deviceId, device);
    } catch (err) {
      // A hostile datagram must never take the hub down.
      log.error({ err }, 'handling a datagram failed');
    }
  };

  return {
    type: 'udp',
    directPort: () => direct?.port,

    async connect() {
      // A failure of one path must not take the other down.
      if (options.direct) {
        try {
          direct = await openDirectListener({ ...options.direct, receive, log });
          log.info({ host: options.direct.host, port: direct.port }, 'udp listener started');
        } catch (err) {
          ctx.reportFailure(undefined, `udp listener failed: ${(err as Error).message}`);
        }
      }
      if (options.relay) {
        relay = await openRelayClient({ ...options.relay, receive, clock, log });
        log.info(
          { host: options.relay.host, port: options.relay.port },
          'relay: registering (unconfirmed)',
        );
        watchRelay(now());
      }
    },

    async disconnect() {
      const goodbyes = [...sessions].map((id) => {
        const out = hub.close(id);
        return out ? send(out.packet, out.peer) : Promise.resolve();
      });
      sessions.clear();
      if (relayWatch !== undefined) clock.clearTimeout(relayWatch);
      await Promise.all(goodbyes);
      await Promise.all([direct?.close(), relay?.close()]);
      direct = undefined;
      relay = undefined;
    },

    relayStatus() {
      if (!options.relay) return undefined;
      return relayHeardAt !== undefined && now() - relayHeardAt <= options.offlineAfterMs
        ? 'active'
        : 'registering';
    },

    async attach(device) {
      devices.set(device.id, {
        viaRelay: device.adapterConfig.via === 'relay',
        capabilities: device.capabilities,
        reported: { ...device.state?.reported },
        online: false,
      });
      return 'offline';
    },

    async detach(deviceId) {
      const device = devices.get(deviceId);
      if (device) clearOfflineTimer(device);
      devices.delete(deviceId);
      failPending(deviceId, offlineResult('Device was removed'));
    },

    forget(deviceId) {
      hub.forget(deviceId);
      sessions.delete(deviceId);
      failPending(deviceId, offlineResult('The device key changed or was revoked'));
      goOffline(deviceId);
    },

    async getState(deviceId) {
      return { ...devices.get(deviceId)?.reported };
    },

    async getCapabilities(deviceId) {
      return devices.get(deviceId)?.capabilities ?? [];
    },

    executeCommand(deviceId, command) {
      const device = devices.get(deviceId);
      if (!device?.online || !hub.isConnected(deviceId))
        return Promise.resolve(offlineResult('The device is not connected'));
      const id = command.id ?? `cmd_${randomBytes(12).toString('base64url')}`;
      const encoded = encodeMessage({
        t: 'cmd',
        id,
        cap: command.capability,
        val: command.value,
      });
      if (!encoded.ok) return Promise.resolve(failed('The value is too large to send over UDP'));
      return new Promise<CommandResult>((resolve) => {
        const entry: Pending = {
          deviceId,
          capability: command.capability,
          value: command.value,
          resolve,
          stop: () => {},
        };
        pending.set(id, entry);
        entry.stop = retransmit(
          clock,
          () => {
            // Sealed anew each time: a fresh counter, and the newest session after a reconnect.
            const out = hub.seal(deviceId, encoded.value);
            if (out) void send(out.packet, out.peer);
          },
          options.commandTimeoutMs + GIVE_UP_GRACE_MS,
          () => settle(id, failed('The device did not acknowledge the command')),
        );
      });
    },
  };
}
