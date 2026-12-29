import { Buffer } from 'node:buffer';
import { view } from './bytes.js';
import { decodePacket, encodeHeader, type DecodeError, type SealedPacket } from './codec.js';
import { CLOSE_PLAINTEXT, MAX_COUNTER, MAX_PLAINTEXT_BYTES, PacketType } from './constants.js';
import { aeadOpen, aeadSeal, type DirectionKeys, type SessionKeys } from './keys.js';
import { ReplayWindow } from './replay.js';
import { err, ok, type Result } from './result.js';

export type Role = 'device' | 'hub';
export type OpenError =
  DecodeError | 'not_sealed' | 'wrong_session' | 'replay' | 'auth_failed' | 'closed';
export interface Opened {
  type: 'data' | 'close';
  plaintext: Uint8Array;
  counter: bigint;
}

/** One established (or, on the hub, not yet confirmed) NXU session, as seen by one side. */
export class Session {
  readonly deviceId: string;
  readonly sessionId: Uint8Array;
  private readonly sendKeys: DirectionKeys;
  private readonly receiveKeys: DirectionKeys;
  private readonly window = new ReplayWindow();
  private sendCounter = 1n;
  private isClosed = false;

  constructor(options: { role: Role; deviceId: string; sessionId: Uint8Array; keys: SessionKeys }) {
    const { role, keys } = options;
    this.deviceId = options.deviceId;
    this.sessionId = Buffer.from(options.sessionId);
    this.sendKeys = role === 'hub' ? keys.s2c : keys.c2s;
    this.receiveKeys = role === 'hub' ? keys.c2s : keys.s2c;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  /** Highest counter received and authenticated, or -1. */
  get highestReceived(): bigint {
    return this.window.highest;
  }

  /** A DATA packet. Throws on a caller's mistake: oversize plaintext or a closed session. */
  seal(plaintext: Uint8Array): Uint8Array {
    if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) throw new RangeError('plaintext too large');
    return this.sealAs(PacketType.DATA, plaintext);
  }

  /** The CLOSE packet; the session cannot be used afterwards. */
  close(): Uint8Array {
    const packet = this.sealAs(PacketType.CLOSE, Buffer.from(CLOSE_PLAINTEXT));
    this.isClosed = true;
    return packet;
  }

  /** Opens a received DATA or CLOSE datagram. Never throws. */
  open(datagram: Uint8Array): Result<Opened, OpenError> {
    const decoded = decodePacket(datagram);
    if (!decoded.ok) return decoded;
    const packet = decoded.value;
    if (packet.type !== 'data' && packet.type !== 'close') return err('not_sealed');
    return this.openPacket(packet);
  }

  openPacket(packet: SealedPacket): Result<Opened, OpenError> {
    if (this.isClosed) return err('closed');
    if (!view(packet.sessionId).equals(this.sessionId)) return err('wrong_session');
    const { counter, type } = packet;
    // Counter 0 belongs to WELCOME; DATA and CLOSE start at 1.
    if (counter === 0n || !this.window.check(counter)) return err('replay');
    const plaintext = aeadOpen(this.receiveKeys, counter, packet.header, packet.sealed);
    if (plaintext === null) return err('auth_failed');
    this.window.commit(counter);
    if (type === 'close') {
      if (!view(plaintext).equals(Buffer.from(CLOSE_PLAINTEXT))) return err('auth_failed');
      this.isClosed = true;
    }
    return ok({ type, plaintext, counter });
  }

  private sealAs(type: number, plaintext: Uint8Array): Uint8Array {
    if (this.isClosed) throw new Error('session closed');
    if (this.sendCounter > MAX_COUNTER) throw new Error('counter exhausted');
    const counter = this.sendCounter++;
    const header = encodeHeader(type, this.sessionId, counter);
    return Buffer.concat([header, aeadSeal(this.sendKeys, counter, header, plaintext)]);
  }
}
