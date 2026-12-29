/**
 * The NXR/1 forwarding rules (ADR-0013), without sockets: one datagram in, at most one datagram out.
 * The relay never answers a sender; it only forwards to a registered hub or to a device that
 * recently wrote to that hub.
 */
import { Buffer } from 'node:buffer';
import {
  decodeRelay,
  encodeRelay,
  MAX_DATAGRAM_BYTES,
  RELAY_STALE_MS,
  verifyRegistration,
  type RelayForward,
  type RelayRegistration,
} from '@nexus/udp-protocol';
import { peerBytes, sourceKey } from './address.js';
import type { HubCredential } from './config.js';
import { LruMap, TokenBucket, type Rate } from './limits.js';

export interface Limits {
  /** Per source address, for everything not sent from a registered hub. */
  source: Rate;
  /** Per hub and per direction, so device traffic cannot starve the hub's replies. */
  hub: Rate;
  /** Rate-limit entries kept for sources. */
  maxSources: number;
  /** Forwarding entries kept per hub, so one hub's devices cannot evict another's. */
  maxPeersPerHub: number;
  /** A device is forgotten this long after its last packet. */
  peerTtlMs: number;
  /** A hub is forgotten this long after its last registration or keepalive. */
  hubTtlMs: number;
}

export const DEFAULT_LIMITS: Limits = {
  source: { perSecond: 100, burst: 200 },
  hub: { perSecond: 1000, burst: 4000 },
  maxSources: 10_000,
  // At 1000 pps a flood needs 50 s to turn the table over: longer than the 20 s heartbeat.
  maxPeersPerHub: 50_000,
  peerTtlMs: 90_000,
  hubTtlMs: RELAY_STALE_MS,
};

export type DropReason =
  | 'bad_source'
  | 'oversized'
  | 'rate_source'
  | 'rate_hub'
  | 'malformed'
  | 'unknown_hub'
  | 'bad_mac'
  | 'stale'
  | 'replayed'
  | 'unregistered_hub'
  | 'from_hub'
  | 'not_hub'
  | 'unknown_peer';

export interface Counters {
  received: number;
  registrations: number;
  toHub: number;
  toDevice: number;
  sendErrors: number;
  dropped: Partial<Record<DropReason, number>>;
}

export interface Snapshot extends Counters {
  hubsRegistered: number;
  peers: number;
  sources: number;
}

export interface Endpoint {
  address: string;
  port: number;
}
export interface Outgoing extends Endpoint {
  packet: Uint8Array;
}

interface Peer extends Endpoint {
  expires: number;
}
interface Hub {
  secret: Uint8Array;
  lastTimestamp: bigint | undefined;
  at: (Endpoint & { expires: number }) | null;
  peers: LruMap<Peer>;
  inbound: TokenBucket;
  outbound: TokenBucket;
}

export interface RelayOptions {
  hubs: HubCredential[];
  limits?: Partial<Limits>;
  /** Unix milliseconds, for registration timestamps. */
  now?: () => number;
  /** Monotonic milliseconds, for expiry and rate limits. */
  monotonic?: () => number;
}

export class Relay {
  private readonly limits: Limits;
  private readonly now: () => number;
  private readonly clock: () => number;
  private readonly hubs = new Map<string, Hub>();
  private readonly sources: LruMap<TokenBucket>;
  readonly counters: Counters = {
    received: 0,
    registrations: 0,
    toHub: 0,
    toDevice: 0,
    sendErrors: 0,
    dropped: {},
  };

  constructor(options: RelayOptions) {
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.now = options.now ?? Date.now;
    this.clock = options.monotonic ?? (() => performance.now());
    this.sources = new LruMap(this.limits.maxSources);
    const start = this.clock();
    for (const { hubId, secret } of options.hubs) {
      this.hubs.set(hubId, {
        secret,
        lastTimestamp: undefined,
        at: null,
        peers: new LruMap(this.limits.maxPeersPerHub),
        inbound: new TokenBucket(this.limits.hub, start),
        outbound: new TokenBucket(this.limits.hub, start),
      });
    }
  }

  handle(datagram: Uint8Array, from: Endpoint): Outgoing | null {
    this.counters.received++;
    if (from.port === 0) return this.drop('bad_source');
    if (datagram.byteLength > MAX_DATAGRAM_BYTES) return this.drop('oversized');
    const now = this.clock();
    const fromHub = this.isHubAddress(from, now);
    if (!fromHub && !this.allowSource(from.address, now)) return this.drop('rate_source');

    const decoded = decodeRelay(datagram);
    if (!decoded.ok) return this.drop('malformed');
    const envelope = decoded.value;
    const hubId = Buffer.from(envelope.hubId).toString('hex');
    const hub = this.hubs.get(hubId);
    if (!hub) return this.drop('unknown_hub');

    if (!('packet' in envelope)) return this.register(hub, envelope, from, now);
    if (envelope.type === 'to-device') return this.toDevice(hub, envelope, from, now);
    // A hub must not be able to reach another hub by posing as its device.
    return fromHub ? this.drop('from_hub') : this.toHub(hub, envelope, from, now);
  }

  /** Forgets expired peers. Lookups check expiry themselves; this only frees memory. */
  prune(): void {
    const now = this.clock();
    for (const hub of this.hubs.values()) hub.peers.prune((peer) => peer.expires <= now);
  }

  snapshot(): Snapshot {
    const now = this.clock();
    const hubs = [...this.hubs.values()];
    return {
      ...this.counters,
      dropped: { ...this.counters.dropped },
      hubsRegistered: hubs.filter((h) => h.at !== null && h.at.expires > now).length,
      peers: hubs.reduce((sum, h) => sum + h.peers.size, 0),
      sources: this.sources.size,
    };
  }

  private register(hub: Hub, envelope: RelayRegistration, from: Endpoint, now: number): null {
    const verified = verifyRegistration(envelope, hub.secret, this.now(), hub.lastTimestamp);
    if (!verified.ok) return this.drop(verified.error);
    hub.lastTimestamp = verified.value;
    hub.at = { address: from.address, port: from.port, expires: now + this.limits.hubTtlMs };
    this.counters.registrations++;
    return null;
  }

  private toHub(hub: Hub, envelope: RelayForward, from: Endpoint, now: number): Outgoing | null {
    // Devices send addrLen 0; only the relay names peers.
    if (envelope.peer.byteLength !== 0) return this.drop('malformed');
    if (!hub.at || hub.at.expires <= now) return this.drop('unregistered_hub');
    if (!hub.inbound.take(now)) return this.drop('rate_hub');
    const peer = peerBytes(from.address, from.port);
    hub.peers.set(peer.toString('hex'), {
      address: from.address,
      port: from.port,
      expires: now + this.limits.peerTtlMs,
    });
    this.counters.toHub++;
    const packet = encodeRelay({ ...envelope, peer });
    return { packet, address: hub.at.address, port: hub.at.port };
  }

  private toDevice(hub: Hub, envelope: RelayForward, from: Endpoint, now: number): Outgoing | null {
    if (!hub.at || hub.at.expires <= now || !sameEndpoint(hub.at, from)) {
      return this.drop('not_hub');
    }
    const key = Buffer.from(envelope.peer).toString('hex');
    const peer = hub.peers.get(key);
    if (!peer || peer.expires <= now) {
      hub.peers.delete(key);
      return this.drop('unknown_peer');
    }
    if (!hub.outbound.take(now)) return this.drop('rate_hub');
    this.counters.toDevice++;
    return { packet: envelope.packet, address: peer.address, port: peer.port };
  }

  private isHubAddress(from: Endpoint, now: number): boolean {
    for (const { at } of this.hubs.values()) {
      if (at && at.expires > now && sameEndpoint(at, from)) return true;
    }
    return false;
  }

  private allowSource(address: string, now: number): boolean {
    const key = sourceKey(address);
    let bucket = this.sources.get(key);
    if (!bucket) {
      bucket = new TokenBucket(this.limits.source, now);
      this.sources.set(key, bucket);
    }
    return bucket.take(now);
  }

  private drop(reason: DropReason): null {
    this.counters.dropped[reason] = (this.counters.dropped[reason] ?? 0) + 1;
    return null;
  }
}

const sameEndpoint = (a: Endpoint, b: Endpoint): boolean =>
  a.port === b.port && a.address === b.address;
