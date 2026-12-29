/**
 * A structural copy of the contract's `Capability` (contracts/src/capability.ts), so that this
 * package has no runtime dependencies. tests/messages.test.ts keeps the two in step.
 */

interface Base {
  name: string;
  label?: string | undefined;
  writable: boolean;
}
export type Capability =
  | (Base & { type: 'boolean' })
  | (Base & {
      type: 'integer' | 'number';
      min: number;
      max: number;
      step?: number | undefined;
      unit?: string | undefined;
    })
  | (Base & { type: 'enum'; values: string[] })
  | (Base & { type: 'string'; maxLength: number });

export type Scalar = boolean | number | string;

export const MAX_CAPABILITIES = 32;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const isCapabilityName = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(v);

export const isScalar = (v: unknown): v is Scalar =>
  typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isFinite(v)) ||
  (typeof v === 'string' && v.length <= 1024);

const isText = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;

/**
 * `ok` with a clean copy (unknown keys dropped), `unknown` for a capability type this version does
 * not know (ADR-0013: tolerated), or `invalid`.
 */
export function parseCapability(
  input: unknown,
):
  { kind: 'ok'; capability: Capability } | { kind: 'unknown'; name: string } | { kind: 'invalid' } {
  const invalid = { kind: 'invalid' } as const;
  if (!isRecord(input)) return invalid;
  const { name, type, writable, label } = input;
  if (!isCapabilityName(name) || typeof type !== 'string') return invalid;
  if (!['boolean', 'integer', 'number', 'enum', 'string'].includes(type)) {
    return { kind: 'unknown', name };
  }
  if (typeof writable !== 'boolean') return invalid;
  const base: Base = { name, writable };
  if (label !== undefined) {
    if (typeof label !== 'string' || !isText(label.trim(), 1, 64)) return invalid;
    base.label = label.trim();
  }
  const done = (capability: Capability) => ({ kind: 'ok', capability }) as const;

  if (type === 'boolean') return done({ ...base, type });
  if (type === 'enum') {
    const { values } = input;
    if (!Array.isArray(values) || values.length < 1 || values.length > 32) return invalid;
    if (!values.every((v): v is string => isText(v, 1, 32))) return invalid;
    if (new Set(values).size !== values.length) return invalid;
    return done({ ...base, type, values: [...values] });
  }
  if (type === 'string') {
    const { maxLength } = input;
    if (!Number.isSafeInteger(maxLength)) return invalid;
    const length = maxLength as number;
    return length >= 1 && length <= 1024 ? done({ ...base, type, maxLength: length }) : invalid;
  }

  const numeric = type as 'integer' | 'number';
  const valid = numeric === 'integer' ? Number.isSafeInteger : Number.isFinite;
  const { min, max, step, unit } = input;
  if (!valid(min) || !valid(max) || (min as number) > (max as number)) return invalid;
  const out: Capability = { ...base, type: numeric, min: min as number, max: max as number };
  if (step !== undefined) {
    if (!valid(step) || (step as number) <= 0) return invalid;
    out.step = step as number;
  }
  if (unit !== undefined) {
    if (!isText(unit, 0, 16)) return invalid;
    out.unit = unit;
  }
  return done(out);
}
