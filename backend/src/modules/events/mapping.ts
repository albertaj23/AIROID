/**
 * Domain event → persisted EventRecord mapping (BE-009, FR-LOG-01…04). Pure: every lookup it needs
 * comes in through `MappingContext`. The payload keys per type are documented in README.md and are
 * part of what both clients render, so change them only together with the README.
 */
import type {
  CommandRecord,
  EventRecord,
  EventType,
  ScalarValue,
  StateMap,
} from '@nexus/contracts';
import type { DomainEvent } from '../../core/bus.js';

/** An event ready to persist, minus id (assigned by the module). */
export interface MappedEvent {
  type: EventType;
  deviceId?: string;
  actor?: EventRecord['actor'];
  payload: Record<string, unknown>;
  timestamp: string;
}

export interface MappingContext {
  /**
   * Writable capability names of a device, or undefined if the device is unknown. Used to tell
   * user-visible state changes from read-only telemetry (see README "device.state_changed").
   */
  writableCapabilities(deviceId: string): ReadonlySet<string> | undefined;
  /** Current reported state of a device (resolves the value a successful `toggle` produced). */
  reported(deviceId: string): StateMap | undefined;
}

const pick = (map: StateMap, names: string[]): Record<string, ScalarValue> => {
  const out: Record<string, ScalarValue> = {};
  for (const n of names) if (n in map) out[n] = map[n] as ScalarValue;
  return out;
};

function commandEvent(c: CommandRecord, at: string, ctx: MappingContext): MappedEvent {
  const req = c.request;
  const payload: Record<string, unknown> = {
    commandId: c.id,
    commandType: req.type,
    capability: req.capability,
  };
  if (req.type === 'set') payload.value = req.value;
  const who = c.actor ? { actor: c.actor } : {};
  if (c.status === 'succeeded') {
    if (req.type === 'toggle') {
      // The bus is synchronous and the command manager publishes right after applying the result,
      // so the reported value now is the one this toggle produced.
      const v = ctx.reported(c.deviceId)?.[req.capability];
      if (v !== undefined) payload.value = v;
    }
    if (c.resultVersion !== undefined) payload.resultVersion = c.resultVersion;
    return { type: 'command.succeeded', deviceId: c.deviceId, ...who, payload, timestamp: at };
  }
  payload.status = c.status;
  payload.error = c.error
    ? { code: c.error.code, message: c.error.message }
    : { code: 'INTERNAL', message: c.status };
  return { type: 'command.failed', deviceId: c.deviceId, ...who, payload, timestamp: at };
}

/**
 * Maps one bus event to the event-log record it produces, or undefined when it is not logged:
 *  - group.changed and server.status have no EventType (they are realtime-only),
 *  - command.completed while still `pending` (never published today; guarded anyway),
 *  - device.state with no reported change (desired-only) or with only read-only telemetry changes.
 */
export function mapDomainEvent(e: DomainEvent, ctx: MappingContext): MappedEvent | undefined {
  switch (e.type) {
    case 'device.created':
      return {
        type: 'device.registered',
        deviceId: e.device.id,
        payload: { name: e.device.name, type: e.device.type, connection: e.device.connection },
        timestamp: e.at,
      };
    case 'device.changed':
      return {
        type: 'device.updated',
        deviceId: e.device.id,
        payload: { name: e.device.name, type: e.device.type, rev: e.device.rev },
        timestamp: e.at,
      };
    case 'device.deleted':
      return {
        type: 'device.removed',
        deviceId: e.deviceId,
        payload: { name: e.device.name, type: e.device.type },
        timestamp: e.at,
      };
    case 'device.state': {
      if (e.changed.length === 0) return undefined;
      const writable = ctx.writableCapabilities(e.state.deviceId);
      if (!writable || !e.changed.some((n) => writable.has(n))) return undefined;
      const changed = [...e.changed].sort();
      return {
        type: 'device.state_changed',
        deviceId: e.state.deviceId,
        payload: { changed, values: pick(e.state.reported, changed), version: e.state.version },
        timestamp: e.at,
      };
    }
    case 'device.status':
      return {
        type: 'device.status_changed',
        deviceId: e.deviceId,
        payload: { status: e.status, version: e.version },
        timestamp: e.at,
      };
    case 'command.completed':
      if (e.command.status === 'pending') return undefined;
      return commandEvent(e.command, e.at, ctx);
    case 'connection.failure':
      return {
        type: 'connection.failure',
        ...(e.deviceId ? { deviceId: e.deviceId } : {}),
        payload: { adapter: e.adapter, error: { message: e.message } },
        timestamp: e.at,
      };
    case 'device.moved':
      return {
        type: 'device.moved',
        deviceId: e.deviceId,
        payload: {
          ...(e.fromGroupId ? { fromGroupId: e.fromGroupId } : {}),
          ...(e.toGroupId ? { toGroupId: e.toGroupId } : {}),
        },
        timestamp: e.at,
      };
    case 'discovery.approved':
      return {
        type: 'discovery.approved',
        deviceId: e.deviceId,
        payload: { candidateId: e.candidateId },
        timestamp: e.at,
      };
    case 'server.started':
      return {
        type: 'server.started',
        payload: { bootId: e.bootId, version: e.version },
        timestamp: e.at,
      };
    case 'group.changed':
    case 'server.status':
    case 'access.updated':
    case 'session.revoked':
      return undefined;
  }
}
