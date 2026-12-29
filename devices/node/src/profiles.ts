import {
  encodeMessage,
  isStateMap,
  parseCapability,
  type Capability,
  type Scalar,
  type StateMap,
} from '@nexus/udp-protocol';

/** How a read-only number wanders over time. */
export interface Drift {
  /** Largest change per tick. */
  step: number;
  min: number;
  max: number;
  /** Name of a boolean capability; while it is false the value reads 0. */
  whileOn?: string;
}

export interface Profile {
  capabilities: Capability[];
  state: StateMap;
  fw?: string;
  drift?: Record<string, Drift>;
}

export type ProfileName = 'light' | 'plug' | 'sensor';

const power: Capability = { name: 'power', type: 'boolean', writable: true, label: 'Power' };

const reading = (name: string, min: number, max: number, unit: string): Capability => ({
  name,
  type: 'number',
  writable: false,
  min,
  max,
  unit,
});

export const PROFILES: Record<ProfileName, Profile> = {
  light: {
    capabilities: [
      power,
      { name: 'brightness', type: 'integer', writable: true, min: 0, max: 100, unit: '%' },
      { name: 'color_temp', type: 'integer', writable: true, min: 2700, max: 6500, unit: 'K' },
    ],
    state: { power: false, brightness: 80, color_temp: 3500 },
  },
  plug: {
    capabilities: [power, reading('power_draw', 0, 2300, 'W')],
    state: { power: false, power_draw: 0 },
    drift: { power_draw: { step: 3, min: 35, max: 60, whileOn: 'power' } },
  },
  sensor: {
    capabilities: [reading('temperature', -40, 85, '°C'), reading('humidity', 0, 100, '%')],
    state: { temperature: 21.5, humidity: 45 },
    drift: {
      temperature: { step: 0.2, min: 18, max: 26 },
      humidity: { step: 1, min: 35, max: 60 },
    },
  },
};

export const DEFAULT_FIRMWARE = 'node-ref-0.1.0';

const isDrift = (d: unknown): d is Drift => {
  const v = d as Partial<Drift> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    [v.step, v.min, v.max].every((n) => Number.isFinite(n)) &&
    (v.whileOn === undefined || typeof v.whileOn === 'string')
  );
};

/** Checks a profile (e.g. read from a JSON file) and returns a private copy. Throws if invalid. */
export function parseProfile(input: unknown): Profile {
  const raw = input as Partial<Profile> | null;
  if (typeof raw !== 'object' || raw === null || !Array.isArray(raw.capabilities)) {
    throw new Error('profile needs a "capabilities" array');
  }
  const capabilities = raw.capabilities.map((c) => {
    const parsed = parseCapability(c);
    if (parsed.kind !== 'ok') throw new Error(`invalid capability: ${JSON.stringify(c)}`);
    return parsed.capability;
  });
  if (!isStateMap(raw.state)) throw new Error('profile needs a "state" object');
  const state = { ...raw.state };
  const drift = raw.drift ?? {};
  for (const [name, d] of Object.entries(drift)) {
    if (!isDrift(d) || typeof state[name] !== 'number') throw new Error(`invalid drift: ${name}`);
  }
  const fw = raw.fw ?? DEFAULT_FIRMWARE;
  if (!encodeMessage({ t: 'hello', caps: capabilities, fw, state }).ok) {
    throw new Error('profile does not fit in a hello message (names, fw or size)');
  }
  return { capabilities, state, fw, drift };
}

/** Why `value` cannot be applied to the capability `name`, or null when it can. */
export function rejectCommand(profile: Profile, name: string, value: Scalar): string | null {
  const cap = profile.capabilities.find((c) => c.name === name);
  if (!cap) return 'unknown capability';
  if (!cap.writable) return 'capability is read-only';
  switch (cap.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : 'expected a boolean';
    case 'enum':
      return typeof value === 'string' && cap.values.includes(value)
        ? null
        : 'not an allowed value';
    case 'string':
      return typeof value === 'string' && value.length <= cap.maxLength ? null : 'invalid string';
    default: {
      if (typeof value !== 'number') return 'expected a number';
      if (cap.type === 'integer' && !Number.isInteger(value)) return 'expected an integer';
      return value >= cap.min && value <= cap.max ? null : 'out of range';
    }
  }
}

/** Advances drifting values by one tick; returns true if anything changed. */
export function driftState(profile: Profile, state: StateMap, random: () => number): boolean {
  let changed = false;
  for (const [name, d] of Object.entries(profile.drift ?? {})) {
    let next = 0;
    if (d.whileOn === undefined || state[d.whileOn] === true) {
      const moved = (state[name] as number) + (random() * 2 - 1) * d.step;
      next = Math.round(Math.min(d.max, Math.max(d.min, moved)) * 10) / 10;
    }
    if (next !== state[name]) {
      state[name] = next;
      changed = true;
    }
  }
  return changed;
}
