import type { UiCapability as Capability } from '../api/tolerant';
import type {
  CommandRecord,
  CommandRequest,
  DeviceType,
  EventRecord,
  ScalarValue,
} from '@nexus/contracts';

export const DEVICE_TYPES: readonly DeviceType[] = [
  'light',
  'switch',
  'plug',
  'sensor',
  'thermostat',
  'speaker',
  'generic',
];

/** The explorer's and the Add device picker's grouping of device types. */
export type Category = 'lights' | 'plugs' | 'sensors' | 'thermostats' | 'speakers' | 'unknown';

export const CATEGORIES: readonly { value: Category; label: string }[] = [
  { value: 'lights', label: 'Lights' },
  { value: 'plugs', label: 'Plugs and switches' },
  { value: 'sensors', label: 'Sensors' },
  { value: 'thermostats', label: 'Thermostats' },
  { value: 'speakers', label: 'Speakers' },
  { value: 'unknown', label: 'Unknown devices' },
];

const TYPE_CATEGORY: Record<DeviceType, Category> = {
  light: 'lights',
  switch: 'plugs',
  plug: 'plugs',
  sensor: 'sensors',
  thermostat: 'thermostats',
  speaker: 'speakers',
  generic: 'unknown',
};

/** `generic` devices, and types from a newer hub, are "unknown". */
export function categoryOf(d: { type: DeviceType; unknownType?: string }): Category {
  return d.unknownType ? 'unknown' : (TYPE_CATEGORY[d.type] ?? 'unknown');
}

export function typeLabel(t: DeviceType): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The device's type for display; a type from a newer hub shows as the hub sent it. */
export function deviceTypeLabel(d: { type: DeviceType; unknownType?: string }): string {
  return d.unknownType ? humanize(d.unknownType) : typeLabel(d.type);
}

/** "temperature_c" → "Temperature c" when the capability has no label. */
export function humanize(name: string): string {
  const s = name.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function capabilityLabel(c: Pick<Capability, 'name' | 'label'>): string {
  return c.label ?? humanize(c.name);
}

/** Display a state value using its capability definition (unit, on/off). */
export function formatValue(value: ScalarValue | undefined, cap?: Capability): string {
  if (value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number' && cap && (cap.type === 'integer' || cap.type === 'number')) {
    return cap.unit ? `${value} ${cap.unit}` : String(value);
  }
  return String(value);
}

export function describeCommand(req: CommandRequest, cap?: Capability): string {
  const label = cap ? capabilityLabel(cap) : humanize(req.capability);
  if (req.type === 'toggle') return `Toggle ${label.toLowerCase()}`;
  return `Set ${label.toLowerCase()} to ${formatValue(req.value, cap)}`;
}

const STATUS_TEXT: Record<CommandRecord['status'], string> = {
  pending: 'Pending',
  succeeded: 'Succeeded',
  failed: 'Failed',
  timed_out: 'Timed out',
  rejected: 'Rejected',
};

export function commandStatusText(s: CommandRecord['status']): string {
  return STATUS_TEXT[s];
}

const EVENT_TYPE_TEXT: Record<EventRecord['type'], string> = {
  'device.registered': 'Device registered',
  'device.updated': 'Device updated',
  'device.removed': 'Device removed',
  'device.state_changed': 'State changed',
  'device.status_changed': 'Status changed',
  'device.moved': 'Moved between groups',
  'command.succeeded': 'Command succeeded',
  'command.failed': 'Command failed',
  'connection.failure': 'Connection failure',
  'discovery.approved': 'Discovery approved',
  'server.started': 'Hub started',
};

export const EVENT_TYPES = Object.keys(EVENT_TYPE_TEXT) as EventRecord['type'][];

export function eventTypeText(t: EventRecord['type']): string {
  return EVENT_TYPE_TEXT[t];
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

function errorText(p: Record<string, unknown>): string | undefined {
  const err = p.error;
  if (err && typeof err === 'object' && 'message' in err) return str(err.message);
  return str(p.message) ?? str(p.reason);
}

/** A logged value: booleans read On/Off like the controls; others as sent. */
function eventValue(v: unknown): string | undefined {
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  return str(v);
}

/**
 * A readable sentence for an event-log entry (FR-LOG-04), from the payload keys documented in
 * backend/src/modules/events/README.md. Unknown or missing keys fall back to generic text.
 */
export function describeEvent(
  e: EventRecord,
  deviceName?: string,
  groupNames?: ReadonlyMap<string, string>,
): string {
  const p = e.payload;
  // A removed device is no longer in the store; registration/removal events carry its name.
  const who = deviceName ?? str(p.name) ?? (e.deviceId ? 'A removed device' : 'The hub');
  switch (e.type) {
    case 'device.registered':
      return `${who} was registered`;
    case 'device.updated':
      return `${who} was updated`;
    case 'device.removed':
      return `${who} was removed`;
    case 'device.moved': {
      // Group names are resolved by the caller when it has them (journey, timeline).
      const fromId = str(p.fromGroupId);
      const toId = str(p.toGroupId);
      const from = fromId ? groupNames?.get(fromId) : undefined;
      const to = toId ? groupNames?.get(toId) : undefined;
      if (from && to) return `${who} moved from ${from} to ${to}`;
      if (to) return `${who} moved to ${to}`;
      if (from && !toId) return `${who} left ${from}`;
      return toId ? `${who} moved to another group` : `${who} left its group`;
    }
    case 'device.state_changed': {
      const changed = Array.isArray(p.changed) ? p.changed.map(String) : [];
      if (!changed.length) return `${who}: state changed`;
      const values =
        p.values && typeof p.values === 'object' ? (p.values as Record<string, unknown>) : {};
      const parts = changed.map((c) => {
        const v = eventValue(values[c]);
        const name = humanize(c).toLowerCase();
        return v === undefined ? name : `${name} ${v}`;
      });
      return changed.every((c) => eventValue(values[c]) !== undefined)
        ? `${who}: ${parts.join(', ')}`
        : `${who}: ${parts.join(', ')} changed`;
    }
    case 'device.status_changed': {
      const s = str(p.status);
      return s ? `${who} is now ${s}` : `${who}: status changed`;
    }
    case 'command.succeeded': {
      const cap = str(p.capability);
      const val = eventValue(p.value);
      if (cap && val !== undefined) return `${who}: set ${humanize(cap).toLowerCase()} to ${val}`;
      return `${who}: command succeeded`;
    }
    case 'command.failed': {
      const reason = errorText(p);
      return reason ? `${who}: command failed (${reason})` : `${who}: command failed`;
    }
    case 'connection.failure': {
      const reason = errorText(p);
      return reason ? `${who}: connection failure (${reason})` : `${who}: connection failure`;
    }
    case 'discovery.approved':
      return `${who} was approved from discovery`;
    case 'server.started':
      return 'The hub started';
    default:
      return eventTypeText(e.type);
  }
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "just now", "5 minutes ago", "yesterday" … relative to `now` (ms). */
export function relativeTime(iso: string, now: number): string {
  const diffSec = Math.round((Date.parse(iso) - now) / 1000);
  const abs = Math.abs(diffSec);
  // Small clock skew between hub and browser must not read "in 5 seconds".
  if (abs < 10 || (diffSec > 0 && diffSec < 60)) return 'just now';
  if (abs < 60) return rtf.format(diffSec, 'second');
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  return rtf.format(Math.round(diffSec / 86400), 'day');
}

export function absoluteTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** A non-negative span of time in ms as "45 s", "12 min", "3 h 5 min", "2 d 4 h" (hub uptime). */
export function durationText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}
