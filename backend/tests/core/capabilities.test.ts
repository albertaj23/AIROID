import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Capability } from '@nexus/contracts';
import { checkCapabilityValue, findCapability } from '../../src/core/capabilities.js';

const int: Capability = {
  name: 'brightness',
  type: 'integer',
  min: 0,
  max: 100,
  step: 5,
  writable: true,
};
const num: Capability = {
  name: 'target_c',
  type: 'number',
  min: 5,
  max: 30,
  step: 0.5,
  writable: true,
};
const en: Capability = { name: 'mode', type: 'enum', values: ['eco', 'boost'], writable: true };
const str: Capability = { name: 'text', type: 'string', maxLength: 3, writable: true };
const bool: Capability = { name: 'power', type: 'boolean', writable: true };

describe('checkCapabilityValue', () => {
  it('[FR-CMD-02] accepts valid values for every capability type', () => {
    for (const [c, v] of [
      [bool, true],
      [int, 35],
      [num, 21.5],
      [en, 'eco'],
      [str, 'abc'],
    ] as const) {
      expect(checkCapabilityValue(c, v)).toEqual({ ok: true });
    }
  });
  it('[FR-CMD-03] rejects wrong types, out-of-range values, off-step values and unknown enum values', () => {
    for (const [c, v] of [
      [bool, 1],
      [int, 101],
      [int, 7],
      [int, 2.5],
      [num, 21.3],
      [num, Number.NaN],
      [en, 'turbo'],
      [str, 'abcd'],
      [str, 3],
    ] as const) {
      const r = checkCapabilityValue(c, v);
      expect(r.ok, `${c.name}=${String(v)}`).toBe(false);
      if (!r.ok) expect(r.code).toBe('VALUE_OUT_OF_RANGE');
    }
  });
  it('[FR-CMD-02] integer: accepted exactly when in range and on step (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -50, max: 150 }), (v) => {
        const expected = v >= 0 && v <= 100 && v % 5 === 0;
        expect(checkCapabilityValue(int, v).ok).toBe(expected);
      }),
    );
  });
  it('finds capabilities by name', () => {
    expect(findCapability([bool, int], 'brightness')).toBe(int);
    expect(findCapability([bool], 'nope')).toBeUndefined();
  });
});
