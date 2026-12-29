import { Buffer, isUtf8 } from 'node:buffer';
import { view } from './bytes.js';
import {
  isCapabilityName,
  isRecord,
  isScalar,
  MAX_CAPABILITIES,
  parseCapability,
  type Capability,
  type Scalar,
} from './capability.js';
import { MAX_PLAINTEXT_BYTES, REMEMBERED_COMMAND_IDS } from './constants.js';
import { err, ok, type Result } from './result.js';

export type StateMap = Record<string, Scalar>;

export interface HelloMessage {
  t: 'hello';
  caps: Capability[];
  fw: string;
  state: StateMap;
}
export interface StateMessage {
  t: 'state';
  s: StateMap;
}
export interface CmdMessage {
  t: 'cmd';
  id: string;
  cap: string;
  val: Scalar;
}
export type AckMessage =
  | { t: 'ack'; id: string; ok: true; s: StateMap }
  | { t: 'ack'; id: string; ok: false; err: string };
export interface HeartbeatMessage {
  t: 'hb';
}
export type Message = HelloMessage | StateMessage | CmdMessage | AckMessage | HeartbeatMessage;

export type MessageError = 'too_large' | 'bad_encoding' | 'bad_json' | 'unknown_type' | 'invalid';

export interface Decoded {
  message: Message;
  /** Names of capabilities of unknown types that were left out of a `hello`. */
  ignoredCapabilities: string[];
}

const MAX_FIRMWARE_CHARS = 64;
const MAX_ERROR_CHARS = 256;

const isCommandId = (v: unknown): v is string =>
  typeof v === 'string' && /^cmd_[A-Za-z0-9_-]{1,60}$/.test(v);

export function isStateMap(v: unknown): v is StateMap {
  return (
    isRecord(v) &&
    Object.entries(v).every(([name, value]) => isCapabilityName(name) && isScalar(value))
  );
}

type Parsed = Result<Decoded, 'unknown_type' | 'invalid'>;

const done = (message: Message, ignoredCapabilities: string[] = []): Parsed =>
  ok({ message, ignoredCapabilities });

function parseHello(input: Record<string, unknown>): Parsed {
  const { caps, fw, state } = input;
  if (!Array.isArray(caps) || caps.length > MAX_CAPABILITIES) return err('invalid');
  if (typeof fw !== 'string' || fw.length < 1 || fw.length > MAX_FIRMWARE_CHARS) {
    return err('invalid');
  }
  if (!isStateMap(state)) return err('invalid');
  const known: Capability[] = [];
  const ignored: string[] = [];
  const names = new Set<string>();
  for (const cap of caps) {
    const parsed = parseCapability(cap);
    if (parsed.kind === 'invalid') return err('invalid');
    const name = parsed.kind === 'ok' ? parsed.capability.name : parsed.name;
    if (names.has(name)) return err('invalid');
    names.add(name);
    if (parsed.kind === 'ok') known.push(parsed.capability);
    else ignored.push(name);
  }
  return done({ t: 'hello', caps: known, fw, state }, ignored);
}

function parseAck(input: Record<string, unknown>): Parsed {
  const { id, ok: success, s, err: reason } = input;
  if (!isCommandId(id)) return err('invalid');
  if (success === true && isStateMap(s)) return done({ t: 'ack', id, ok: true, s });
  if (success === false && typeof reason === 'string' && reason.length <= MAX_ERROR_CHARS) {
    return done({ t: 'ack', id, ok: false, err: reason });
  }
  return err('invalid');
}

/** Validates a parsed message; unknown keys are dropped. */
export function parseMessage(input: unknown): Parsed {
  if (!isRecord(input) || typeof input.t !== 'string') return err('invalid');
  switch (input.t) {
    case 'hello':
      return parseHello(input);
    case 'state':
      return isStateMap(input.s) ? done({ t: 'state', s: input.s }) : err('invalid');
    case 'cmd': {
      const { id, cap, val } = input;
      return isCommandId(id) && isCapabilityName(cap) && isScalar(val)
        ? done({ t: 'cmd', id, cap, val })
        : err('invalid');
    }
    case 'ack':
      return parseAck(input);
    case 'hb':
      return done({ t: 'hb' });
    default:
      return err('unknown_type');
  }
}

/** Decodes a DATA plaintext. Never throws. */
export function decodeMessage(plaintext: Uint8Array): Result<Decoded, MessageError> {
  if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) return err('too_large');
  if (!isUtf8(plaintext)) return err('bad_encoding');
  let json: unknown;
  try {
    json = JSON.parse(view(plaintext).toString('utf8'));
  } catch {
    return err('bad_json');
  }
  return parseMessage(json);
}

/** Compact JSON, validated against the same rules the receiver applies. */
export function encodeMessage(message: Message): Result<Uint8Array, 'too_large' | 'invalid'> {
  const checked = parseMessage(message);
  if (!checked.ok) return err('invalid');
  const bytes = Buffer.from(JSON.stringify(message));
  return bytes.length > MAX_PLAINTEXT_BYTES ? err('too_large') : ok(bytes);
}

/**
 * The device's memory of the last 32 command ids. Keeps the ack it sent for each, so a
 * retransmitted command is answered again without being applied again.
 */
export class RecentCommands {
  private readonly acks = new Map<string, AckMessage>();

  get(id: string): AckMessage | undefined {
    return this.acks.get(id);
  }

  remember(ack: AckMessage): void {
    this.acks.delete(ack.id);
    this.acks.set(ack.id, ack);
    if (this.acks.size > REMEMBERED_COMMAND_IDS) {
      this.acks.delete(this.acks.keys().next().value as string);
    }
  }
}
