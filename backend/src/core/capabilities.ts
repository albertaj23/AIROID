/**
 * The one implementation of "is this value valid for this capability" (FR-CMD-02, NFR-SEC-03).
 * Used by device registration (initialState) and the command manager. Clients never re-implement it.
 */
import type { Capability, ScalarValue } from '@nexus/contracts';

export type ValueCheck = { ok: true } | { ok: false; code: 'VALUE_OUT_OF_RANGE'; message: string };

const EPS = 1e-9;
const bad = (message: string): ValueCheck => ({ ok: false, code: 'VALUE_OUT_OF_RANGE', message });

export function checkCapabilityValue(cap: Capability, value: ScalarValue): ValueCheck {
  switch (cap.type) {
    case 'boolean':
      return typeof value === 'boolean' ? { ok: true } : bad(`${cap.name} expects true or false`);
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value))
        return bad(`${cap.name} expects a number`);
      if (cap.type === 'integer' && !Number.isInteger(value))
        return bad(`${cap.name} expects a whole number`);
      if (value < cap.min - EPS || value > cap.max + EPS)
        return bad(`${cap.name} must be between ${cap.min} and ${cap.max}`);
      if (cap.step !== undefined) {
        const k = (value - cap.min) / cap.step;
        if (Math.abs(k - Math.round(k)) > 1e-6)
          return bad(`${cap.name} must be ${cap.min} plus a multiple of ${cap.step}`);
      }
      return { ok: true };
    }
    case 'enum':
      return typeof value === 'string' && cap.values.includes(value)
        ? { ok: true }
        : bad(`${cap.name} must be one of: ${cap.values.join(', ')}`);
    case 'string':
      if (typeof value !== 'string') return bad(`${cap.name} expects text`);
      return value.length <= cap.maxLength
        ? { ok: true }
        : bad(`${cap.name} must be at most ${cap.maxLength} characters`);
  }
}

export function findCapability(
  capabilities: readonly Capability[],
  name: string,
): Capability | undefined {
  return capabilities.find((c) => c.name === name);
}
