// Pure model of the "Add features" builder: a form row per capability, turned into a contract
// Capability and checked with the contract's own schema (never a copy of its rules).
import { Capability, type CreateDeviceRequest, type ScalarValue } from '@nexus/contracts';

export type FeatureKind = 'boolean' | 'number' | 'enum' | 'string';

export const FEATURE_KINDS: readonly { value: FeatureKind; label: string }[] = [
  { value: 'boolean', label: 'On/off' },
  { value: 'number', label: 'Number' },
  { value: 'enum', label: 'Choice' },
  { value: 'string', label: 'Text' },
];

/** The contract's limit on capabilities per device. */
export const MAX_FEATURES = 32;

export interface FeatureRow {
  key: number;
  name: string;
  kind: FeatureKind;
  writable: boolean;
  min: string;
  max: string;
  step: string;
  unit: string;
  /** Comma separated. */
  options: string;
  maxLength: string;
}

export type FeatureField = 'name' | 'min' | 'max' | 'step' | 'unit' | 'options' | 'maxLength';
export type FeatureErrors = Partial<Record<FeatureField, string>>;

export function newFeature(key: number): FeatureRow {
  return {
    key,
    name: '',
    kind: 'boolean',
    writable: true,
    min: '0',
    max: '100',
    step: '1',
    unit: '',
    options: '',
    maxLength: '64',
  };
}

/** "Fan speed (%)" → "fan_speed": the stable identifier; the typed text stays as the label. */
export function featureId(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 32)
    .replace(/_+$/, '');
}

const toNumber = (s: string): number => (s.trim() === '' ? Number.NaN : Number(s));

const FIELD_OF: Record<string, FeatureField> = {
  name: 'name',
  label: 'name',
  min: 'min',
  max: 'max',
  step: 'step',
  unit: 'unit',
  values: 'options',
  maxLength: 'maxLength',
};

const MESSAGES: Record<FeatureField, string> = {
  name: 'Use a name of 1 to 64 characters that starts with a letter.',
  min: 'Minimum must be a number no larger than the maximum.',
  max: 'Maximum must be a number.',
  step: 'Step must be a number above zero, or empty.',
  unit: 'Unit can be at most 16 characters.',
  options: 'Give 1 to 32 different options, each up to 32 characters, separated by commas.',
  maxLength: 'Maximum length must be a whole number from 1 to 1024.',
};

export function featureToCapability(
  row: FeatureRow,
): { ok: true; capability: Capability } | { ok: false; errors: FeatureErrors } {
  const label = row.name.trim();
  const base = { name: featureId(label), label, writable: row.writable };
  let draft: unknown;
  switch (row.kind) {
    case 'boolean':
      draft = { ...base, type: 'boolean' };
      break;
    case 'number': {
      const min = toNumber(row.min);
      const max = toNumber(row.max);
      const step = row.step.trim() === '' ? undefined : toNumber(row.step);
      const whole = step !== undefined && [min, max, step].every(Number.isInteger);
      draft = {
        ...base,
        type: whole ? 'integer' : 'number',
        min,
        max,
        ...(step === undefined ? {} : { step }),
        ...(row.unit.trim() ? { unit: row.unit.trim() } : {}),
      };
      break;
    }
    case 'enum':
      draft = {
        ...base,
        type: 'enum',
        values: row.options
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      };
      break;
    case 'string':
      draft = { ...base, type: 'string', maxLength: toNumber(row.maxLength) };
      break;
  }
  const parsed = Capability.safeParse(draft);
  if (parsed.success) return { ok: true, capability: parsed.data };
  const errors: FeatureErrors = {};
  for (const issue of parsed.error.issues) {
    const field = FIELD_OF[String(issue.path[0])] ?? 'name';
    errors[field] = MESSAGES[field];
  }
  return { ok: false, errors };
}

export interface FeatureSet {
  /** The rows that are valid, in row order. */
  capabilities: Capability[];
  errors: Map<number, FeatureErrors>;
  valid: boolean;
}

export function buildFeatures(rows: readonly FeatureRow[]): FeatureSet {
  const capabilities: Capability[] = [];
  const errors = new Map<number, FeatureErrors>();
  const seen = new Set<string>();
  for (const row of rows) {
    const result = featureToCapability(row);
    if (!result.ok) {
      errors.set(row.key, result.errors);
    } else if (seen.has(result.capability.name)) {
      errors.set(row.key, { name: 'Another feature already has this name.' });
    } else {
      seen.add(result.capability.name);
      capabilities.push(result.capability);
    }
  }
  return {
    capabilities,
    errors,
    valid: errors.size === 0 && rows.length > 0 && rows.length <= MAX_FEATURES,
  };
}

/** A starting value per capability type, so a new device has something to show and control. */
export function initialValue(cap: Capability): ScalarValue {
  switch (cap.type) {
    case 'boolean':
      return false;
    case 'integer':
    case 'number':
      // The minimum is always inside the range and on the step grid.
      return cap.min;
    case 'enum':
      return cap.values[0]!;
    case 'string':
      return '';
  }
}

export const UNKNOWN_DEVICE_NAME = 'Unknown device';

/** POST /devices for a device described feature by feature, run by the simulator. */
export function createRequestFromFeatures(
  capabilities: Capability[],
  name: string,
  groupIds: readonly string[] = [],
): CreateDeviceRequest {
  const req: CreateDeviceRequest = {
    name: name.trim() || UNKNOWN_DEVICE_NAME,
    type: 'generic',
    connection: 'simulator',
    capabilities,
    initialState: Object.fromEntries(capabilities.map((c) => [c.name, initialValue(c)])),
  };
  if (groupIds.length) req.groupIds = [...groupIds];
  return req;
}
