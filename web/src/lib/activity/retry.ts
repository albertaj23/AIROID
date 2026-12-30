// Whether a failed command can be sent again from the Activity page, and whether that needs the
// person's confirmation first. The hub still decides whether it is allowed.
import type { CommandRequest, EventRecord, ScalarValue } from '@nexus/contracts';
import { isUnsupported, type UiCapability } from '../../api/tolerant';
import { errorCode } from './sentence';

/** Failures that asking again can get past. A refusal or a bad value would only repeat. */
const TRANSIENT = new Set([
  'ADAPTER_TIMEOUT',
  'TIMEOUT',
  'DEVICE_OFFLINE',
  'ADAPTER_UNAVAILABLE',
  'ADAPTER_ERROR',
  'INTERNAL',
  'RATE_LIMITED',
]);

export interface Retry {
  request: CommandRequest;
  /** It may open a lock: ask first. */
  confirm: boolean;
}

function valueFits(cap: UiCapability, value: unknown): value is ScalarValue {
  switch (cap.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
    case 'number':
      return typeof value === 'number' && value >= cap.min && value <= cap.max;
    case 'enum':
      return typeof value === 'string' && cap.values.includes(value);
    case 'string':
      return typeof value === 'string';
    default:
      return false;
  }
}

/** Anything on a lock that is not plainly locking it counts as unlocking. */
function mayUnlock(capability: string, value: ScalarValue): boolean {
  if (!/lock/i.test(capability)) return false;
  return !(value === true || value === 'locked' || value === 'lock');
}

/** `capabilities` are the device's now; none means the person cannot control it. */
export function retryFor(
  e: EventRecord,
  capabilities: readonly UiCapability[] | undefined,
): Retry | undefined {
  if (e.type !== 'command.failed' || !e.deviceId) return undefined;
  const p = e.payload;
  const code = errorCode(p) ?? (p.status === 'timed_out' ? 'TIMEOUT' : undefined);
  if (!code || !TRANSIENT.has(code)) return undefined;
  const cap = capabilities?.find((c) => c.name === p.capability);
  if (!cap || isUnsupported(cap) || !cap.writable) return undefined;
  if (p.commandType === 'toggle') {
    // Toggling a lock again could open it, whatever the person meant the first time.
    if (cap.type !== 'boolean' || /lock/i.test(cap.name)) return undefined;
    return { request: { type: 'toggle', capability: cap.name }, confirm: false };
  }
  if (p.commandType !== 'set' || !valueFits(cap, p.value)) return undefined;
  return {
    request: { type: 'set', capability: cap.name, value: p.value },
    confirm: mayUnlock(cap.name, p.value),
  };
}
