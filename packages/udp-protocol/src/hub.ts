import { Buffer } from 'node:buffer';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { view } from './bytes.js';
import {
  decodePacket,
  encodeCookie,
  encodeHeader,
  encodeWelcome,
  type DecodeError,
  type Hello2Packet,
  type HelloPacket,
  type SealedPacket,
} from './codec.js';
import {
  MAX_PENDING_SESSIONS,
  PacketType,
  PSK_BYTES,
  RANDOM_BYTES,
  SESSION_ID_BYTES,
  WELCOME_PLAINTEXT,
} from './constants.js';
import { CookieJar, type Clock, type RandomSource, type Source } from './cookie.js';
import { aeadSeal, deriveSessionKeys } from './keys.js';
import { Session, type OpenError } from './session.js';

/** Returns the device's 32-byte key, or undefined for unknown and revoked devices. */
export type PskLookup = (deviceId: string) => Uint8Array | undefined;

export type HubDropReason =
  DecodeError | OpenError | 'unexpected' | 'unknown_device' | 'bad_cookie' | 'unknown_session';

export type HubResult =
  /** Send `packet` back to where the datagram came from. */
  | { kind: 'reply'; stage: 'cookie' | 'welcome'; deviceId: string; packet: Uint8Array }
  /** `established` is true on the first packet of a new session. */
  | { kind: 'data'; deviceId: string; plaintext: Uint8Array; established: boolean }
  | { kind: 'close'; deviceId: string }
  | { kind: 'drop'; reason: HubDropReason };

/** A packet to send to a device, and where. */
export interface Outbound {
  packet: Uint8Array;
  peer: Source;
}

interface Entry {
  session: Session;
  clientRandom: Buffer;
  welcome: Uint8Array;
  peer: Source;
}
interface Slot {
  active: Entry | null;
  pending: Entry[];
}

const sameSource = (a: Source, b: Source): boolean =>
  a.port === b.port && Buffer.from(a.address).equals(Buffer.from(b.address));

/** A private copy: relay peers are views into a receive buffer. */
const keep = ({ address, port }: Source): Source => ({
  address: typeof address === 'string' ? address : Buffer.from(address),
  port,
});

const drop = (reason: HubDropReason): HubResult => ({ kind: 'drop', reason });

/**
 * The hub side of NXU/1. Nothing is stored before a HELLO2 with a valid cookie arrives.
 *
 * HELLO2 does not prove that the sender holds the device key, so a new session stays *pending* and
 * the device's active session is kept until a DATA packet authenticates under the new keys. A
 * repeated HELLO2 gets the same WELCOME again.
 */
export class HubProtocol {
  private readonly lookupPsk: PskLookup;
  private readonly random: RandomSource;
  private readonly cookies: CookieJar;
  private readonly slots = new Map<string, Slot>();
  private readonly sessions = new Map<string, Entry>();

  constructor(options: { lookupPsk: PskLookup; randomBytes?: RandomSource; now?: Clock }) {
    this.lookupPsk = options.lookupPsk;
    this.random = options.randomBytes ?? nodeRandomBytes;
    this.cookies = new CookieJar({ randomBytes: this.random, now: options.now ?? Date.now });
  }

  handle(datagram: Uint8Array, source: Source): HubResult {
    const decoded = decodePacket(datagram);
    if (!decoded.ok) return drop(decoded.error);
    const packet = decoded.value;
    switch (packet.type) {
      case 'hello':
        return this.hello(packet, source);
      case 'hello2':
        return this.hello2(packet, source);
      case 'data':
      case 'close':
        return this.sealedPacket(packet, source);
      default:
        return drop('unexpected');
    }
  }

  /** True once the device has a confirmed session. */
  isConnected(deviceId: string): boolean {
    return this.slots.get(deviceId)?.active != null;
  }

  /** A DATA packet for the device, or null when it has no confirmed session. */
  seal(deviceId: string, plaintext: Uint8Array): Outbound | null {
    const entry = this.slots.get(deviceId)?.active;
    return entry ? { packet: entry.session.seal(plaintext), peer: entry.peer } : null;
  }

  /** Ends the device's session and returns the CLOSE packet to send, if there was one. */
  close(deviceId: string): Outbound | null {
    const entry = this.slots.get(deviceId)?.active;
    const out = entry ? { packet: entry.session.close(), peer: entry.peer } : null;
    this.forget(deviceId);
    return out;
  }

  /** Forgets every session of a device, silently (revoke, key rotation, device deleted). */
  forget(deviceId: string): void {
    const slot = this.slots.get(deviceId);
    if (!slot) return;
    for (const entry of [slot.active, ...slot.pending]) this.unindex(entry);
    this.slots.delete(deviceId);
  }

  private key(deviceId: string): Uint8Array | null {
    const psk = this.lookupPsk(deviceId);
    return psk?.byteLength === PSK_BYTES ? psk : null;
  }

  private hello(packet: HelloPacket, source: Source): HubResult {
    const { deviceId, clientRandom } = packet;
    if (!this.key(deviceId)) return drop('unknown_device');
    const cookie = this.cookies.issue(source, deviceId, clientRandom);
    return { kind: 'reply', stage: 'cookie', deviceId, packet: encodeCookie(cookie) };
  }

  private hello2(packet: Hello2Packet, source: Source): HubResult {
    const { deviceId, clientRandom, cookie } = packet;
    if (!this.cookies.verify(cookie, source, deviceId, clientRandom)) return drop('bad_cookie');
    const psk = this.key(deviceId);
    if (!psk) return drop('unknown_device');

    const slot = this.slots.get(deviceId) ?? { active: null, pending: [] };
    this.slots.set(deviceId, slot);
    const random = view(clientRandom);
    const repeat = [slot.active, ...slot.pending].find(
      (e) => e !== null && e.clientRandom.equals(random) && sameSource(e.peer, source),
    );
    if (repeat) return { kind: 'reply', stage: 'welcome', deviceId, packet: repeat.welcome };

    const entry = this.newEntry(deviceId, psk, clientRandom, source);
    // One pending handshake per source, and only a few per device.
    const stale = slot.pending.findIndex((e) => sameSource(e.peer, source));
    if (stale >= 0) this.unindex(...slot.pending.splice(stale, 1));
    if (slot.pending.length >= MAX_PENDING_SESSIONS) this.unindex(...slot.pending.splice(0, 1));
    slot.pending.push(entry);
    this.sessions.set(view(entry.session.sessionId).toString('hex'), entry);
    return { kind: 'reply', stage: 'welcome', deviceId, packet: entry.welcome };
  }

  private newEntry(
    deviceId: string,
    psk: Uint8Array,
    clientRandom: Uint8Array,
    source: Source,
  ): Entry {
    const serverRandom = this.random(RANDOM_BYTES);
    let sessionId = view(this.random(SESSION_ID_BYTES));
    while (this.sessions.has(sessionId.toString('hex'))) {
      sessionId = view(this.random(SESSION_ID_BYTES));
    }
    const keys = deriveSessionKeys(psk, clientRandom, serverRandom, deviceId);
    const aad = encodeHeader(PacketType.WELCOME, sessionId, 0n);
    const sealed = aeadSeal(keys.s2c, 0n, aad, Buffer.from(WELCOME_PLAINTEXT));
    return {
      session: new Session({ role: 'hub', deviceId, sessionId, keys }),
      clientRandom: Buffer.from(clientRandom),
      welcome: encodeWelcome(serverRandom, sessionId, sealed),
      peer: keep(source),
    };
  }

  private sealedPacket(packet: SealedPacket, source: Source): HubResult {
    const entry = this.sessions.get(view(packet.sessionId).toString('hex'));
    if (!entry) return drop('unknown_session');
    const { deviceId } = entry.session;
    const highest = entry.session.highestReceived;
    const opened = entry.session.openPacket(packet);
    if (!opened.ok) return drop(opened.error);
    // `sessions` and `slots` change together, so an indexed entry always has a slot.
    const slot = this.slots.get(deviceId) as Slot;
    const established = slot.active !== entry;

    if (opened.value.type === 'close') {
      this.unindex(entry);
      if (established) {
        slot.pending.splice(slot.pending.indexOf(entry), 1);
        // Closing an unconfirmed session leaves the active one alone.
        return drop('closed');
      }
      slot.active = null;
      return { kind: 'close', deviceId };
    }

    if (established) {
      this.unindex(slot.active);
      slot.pending.splice(slot.pending.indexOf(entry), 1);
      slot.active = entry;
    }
    // Follow a device whose address changed (NAT rebinding), but never on a late packet.
    if (opened.value.counter > highest) entry.peer = keep(source);
    return { kind: 'data', deviceId, plaintext: opened.value.plaintext, established };
  }

  private unindex(...entries: (Entry | null)[]): void {
    for (const entry of entries) {
      if (entry) this.sessions.delete(view(entry.session.sessionId).toString('hex'));
    }
  }
}
