/**
 * Realtime analysis for the load suite (TST-002): message identity, loss between two markers,
 * per-client propagation samples, and the classification of WsConnection errors.
 *
 * Loss rule: every client subscribes to "all" before the start marker, and the hub's bus is
 * synchronous (BE-008), so every client must receive the same broadcast stream between the start
 * and the end marker. The reference is the union of all clients' streams plus what REST confirmed
 * (every command id, every probe's resultVersion); a key a client lacks is a lost message.
 */

/** Identity of a broadcast message (seq and envelope id differ per connection, so they are not used). */
export function messageKey(type: string, data: unknown): string | undefined {
  const d = (data ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'device:updated': {
      const s = d.state as { deviceId?: string; version?: number } | undefined;
      return s ? updatedKey(String(s.deviceId), Number(s.version)) : undefined;
    }
    case 'device:status':
      return `status:${String(d.deviceId)}:${String(d.version)}`;
    case 'device:created':
    case 'device:changed': {
      const dev = d.device as { id?: string; rev?: number } | undefined;
      return dev ? `${type}:${String(dev.id)}:${String(dev.rev)}` : undefined;
    }
    case 'device:deleted':
      return `device:deleted:${String(d.deviceId)}`;
    case 'command:result': {
      const c = d.command as { id?: string } | undefined;
      return c ? resultKey(String(c.id)) : undefined;
    }
    case 'group:changed':
      return `group:changed:${String(d.groupId)}`;
    default:
      // hello, pong (per connection) and server:status are not part of the broadcast stream.
      return undefined;
  }
}

export const updatedKey = (deviceId: string, version: number) =>
  `device:updated:${deviceId}:${version}`;
export const resultKey = (commandId: string) => `command:result:${commandId}`;

export interface Keyed {
  type: string;
  data: unknown;
}

/**
 * The broadcast keys strictly between the first message matching `isStart` and the first
 * matching `isEnd` after it. Undefined when either marker is missing.
 */
export function windowKeys(
  received: readonly Keyed[],
  isStart: (m: Keyed) => boolean,
  isEnd: (m: Keyed) => boolean,
): string[] | undefined {
  const start = received.findIndex(isStart);
  if (start < 0) return undefined;
  const endRel = received.slice(start + 1).findIndex(isEnd);
  if (endRel < 0) return undefined;
  const keys: string[] = [];
  for (const m of received.slice(start + 1, start + 1 + endRel)) {
    const k = messageKey(m.type, m.data);
    if (k !== undefined) keys.push(k);
  }
  return keys;
}

export interface StreamAnalysis {
  /** Distinct keys every client should have. */
  reference: number;
  /** Per client: reference keys it never received. */
  perClientMissing: number[];
  /** Sum of perClientMissing. */
  lost: number;
  /** Clients whose stream differs from client 0's in content or order (0 when all agree). */
  orderMismatches: number;
  /** Keys received more than once by one client (the hub must never repeat a broadcast). */
  duplicates: number;
  /** A few missing keys, for the report. */
  sampleMissing: string[];
}

export function analyzeStreams(
  streams: readonly (readonly string[])[],
  expected: Iterable<string> = [],
): StreamAnalysis {
  const reference = new Set<string>(expected);
  for (const s of streams) for (const k of s) reference.add(k);
  const perClientMissing: number[] = [];
  const sampleMissing: string[] = [];
  let duplicates = 0;
  for (const s of streams) {
    const have = new Set(s);
    duplicates += s.length - have.size;
    let missing = 0;
    for (const k of reference) {
      if (have.has(k)) continue;
      missing++;
      if (sampleMissing.length < 10) sampleMissing.push(k);
    }
    perClientMissing.push(missing);
  }
  const first = streams[0] ?? [];
  const orderMismatches = streams.filter(
    (s) => s.length !== first.length || s.some((k, i) => k !== first[i]),
  ).length;
  return {
    reference: reference.size,
    perClientMissing,
    lost: perClientMissing.reduce((a, b) => a + b, 0),
    orderMismatches,
    duplicates,
    sampleMissing,
  };
}

export interface Probe {
  /** updatedKey(deviceId, resultVersion) of the command's confirmed state. */
  key: string;
  /** performance.now() just before the command POST was sent. */
  sentAt: number;
}

/**
 * Command-sent -> `device:updated` received, one sample per client per probe. `arrivals[i]` maps
 * a message key to its performance.now() arrival on client i. Missing arrivals are counted.
 */
export function propagationSamples(
  probes: readonly Probe[],
  arrivals: readonly ReadonlyMap<string, number>[],
): { samples: number[]; missing: number } {
  const samples: number[] = [];
  let missing = 0;
  for (const p of probes) {
    for (const a of arrivals) {
      const at = a.get(p.key);
      if (at === undefined) missing++;
      else samples.push(at - p.sentAt);
    }
  }
  return { samples, missing };
}

/** Splits WsConnection.errors into seq gaps ("seq N after M ...") and everything else. */
export function classifyWsErrors(errors: readonly string[]): {
  seqGaps: number;
  protocolErrors: number;
} {
  let seqGaps = 0;
  for (const e of errors) if (/^seq \d+ after /.test(e)) seqGaps++;
  return { seqGaps, protocolErrors: errors.length - seqGaps };
}
