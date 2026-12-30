import {
  Capability,
  DeviceType,
  EventType,
  type Device,
  type DiscoveryCandidate,
  type ScalarValue,
  type SimulatorProfile,
} from '@nexus/contracts';

/**
 * Forward compatibility at the parser level (ADR-0007 "tolerant responses", WEB-006).
 *
 * A newer hub may send a capability whose `type` this client does not know. The strict contract
 * schema would reject the whole response (one unknown control would empty the device list), so
 * before validating we swap each such capability for a neutral stand-in, validate everything
 * else strictly, and then put a client-side `unsupported` capability back in its place. The UI
 * renders it as "unsupported"; the device's known capabilities keep working.
 *
 * The same applies to a device `type` this client does not know (the forward fixture's "door"):
 * it is held as `generic` (listed under "Other devices") with the hub's value in `unknownType`.
 */
export interface UnsupportedCapability {
  type: 'unsupported';
  name: string;
  label?: string;
  writable: boolean;
  /** The `type` the hub sent, e.g. "action". */
  originalType: string;
}

/** A capability as the web client holds it: a contract capability, or one it cannot render. */
export type UiCapability = Capability | UnsupportedCapability;

type WithUiCaps<T extends { capabilities: Capability[] }> = Omit<T, 'capabilities'> & {
  capabilities: UiCapability[];
  /** The device type the hub sent when this client does not know it (`type` is then generic). */
  unknownType?: string;
};
export type UiDevice = WithUiCaps<Device>;
export type UiCandidate = WithUiCaps<DiscoveryCandidate>;
export type UiProfile = WithUiCaps<SimulatorProfile>;

export function isUnsupported(c: UiCapability): c is UnsupportedCapability {
  return c.type === 'unsupported';
}

/** Capability types this contract version defines, read from the schema itself. */
const KNOWN_TYPES: ReadonlySet<string> = new Set(
  Capability.options.map((o) => o.shape.type.value as string),
);
/** Device types this contract version defines. */
const KNOWN_DEVICE_TYPES: ReadonlySet<string> = new Set(DeviceType.options);

const KNOWN_EVENT_TYPES: ReadonlySet<string> = new Set(EventType.options);

type Path = (string | number)[];
/** A value to put at `path` in the parsed result. */
interface Swap {
  path: Path;
  value: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isScalar(v: unknown): v is ScalarValue {
  return typeof v === 'boolean' || typeof v === 'string' || Number.isFinite(v);
}

/** An entry of a `capabilities` array whose `type` is a string this client does not know. */
function unknownCapability(v: unknown): UnsupportedCapability | null {
  if (!isRecord(v) || typeof v.type !== 'string' || KNOWN_TYPES.has(v.type)) return null;
  if (typeof v.name !== 'string') return null; // malformed: let strict validation reject it
  const cap: UnsupportedCapability = {
    type: 'unsupported',
    name: v.name,
    writable: v.writable === true,
    originalType: v.type,
  };
  if (typeof v.label === 'string') cap.label = v.label;
  return cap;
}

/**
 * Values of an unsupported capability may have a shape this client does not know either; a
 * non-scalar value is dropped from `state.reported`/`desired` so the rest of the state parses.
 */
function dropUnknownValues(owner: Record<string, unknown>, names: Set<string>): void {
  const state = owner.state;
  if (!isRecord(state)) return;
  for (const key of ['reported', 'desired'] as const) {
    const map = state[key];
    if (!isRecord(map)) continue;
    for (const name of names) if (name in map && !isScalar(map[name])) delete map[name];
  }
}

/** Walks a JSON body (already a private copy), replacing unknown capabilities in place. */
function prepare(node: unknown, path: Path, swaps: Swap[]): void {
  if (Array.isArray(node)) {
    node.forEach((child, i) => prepare(child, [...path, i], swaps));
    return;
  }
  if (!isRecord(node)) return;
  // An event of a newer kind is shown in general words rather than emptying the whole page.
  if (
    typeof node.id === 'string' &&
    node.id.startsWith('evt_') &&
    typeof node.type === 'string' &&
    typeof node.timestamp === 'string' &&
    isRecord(node.payload) &&
    !KNOWN_EVENT_TYPES.has(node.type)
  ) {
    swaps.push({ path: [...path, 'type'], value: node.type });
    node.type = 'server.started';
    return;
  }
  const caps = node.capabilities;
  if (Array.isArray(caps)) {
    const names = new Set<string>();
    caps.forEach((c, i) => {
      const cap = unknownCapability(c);
      if (!cap) return;
      names.add(cap.name);
      swaps.push({ path: [...path, 'capabilities', i], value: cap });
      // A stand-in that passes strict validation (name/label rules still apply to it).
      caps[i] = { name: cap.name, type: 'boolean', writable: false, label: cap.label };
      if (cap.label === undefined) delete (caps[i] as { label?: string }).label;
    });
    if (names.size) dropUnknownValues(node, names);
    // Objects with capabilities (device, candidate, profile) also carry a DeviceType.
    if (typeof node.type === 'string' && !KNOWN_DEVICE_TYPES.has(node.type)) {
      swaps.push({ path: [...path, 'unknownType'], value: node.type });
      node.type = 'generic';
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (k !== 'capabilities' && typeof v === 'object' && v !== null)
      prepare(v, [...path, k], swaps);
  }
}

function setAt(root: unknown, path: Path, value: unknown): void {
  let node = root as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  node[path[path.length - 1]!] = value;
}

/** The subset of a zod schema used here (zod is not a direct web dependency). */
export interface SafeParser {
  safeParse(
    v: unknown,
  ):
    | { success: true; data: unknown }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

/**
 * `schema.safeParse(body)`, except that capabilities of an unknown type become
 * `UnsupportedCapability` entries instead of failing the whole payload.
 */
export function tolerantParse(
  schema: SafeParser,
  body: unknown,
): ReturnType<SafeParser['safeParse']> {
  if (typeof body !== 'object' || body === null) return schema.safeParse(body);
  const copy: unknown = structuredClone(body);
  const swaps: Swap[] = [];
  prepare(copy, [], swaps);
  const parsed = schema.safeParse(copy);
  if (!parsed.success || swaps.length === 0) return parsed;
  for (const s of swaps) setAt(parsed.data, s.path, s.value);
  return parsed;
}
