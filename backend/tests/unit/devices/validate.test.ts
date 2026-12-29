import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Capability } from '@nexus/contracts';
import { NexusError } from '../../../src/core/errors.js';
import { createMemoryRepositories } from '../../../src/core/memory/index.js';
import {
  checkInitialState,
  listForMessage,
  requireAdapter,
  requireKnownGroups,
} from '../../../src/modules/devices/validate.js';

const level: Capability = { name: 'level', type: 'integer', min: -10, max: 10, writable: true };
const on: Capability = { name: 'on', type: 'boolean', writable: false };

const codeOf = (fn: () => void): string | undefined => {
  try {
    fn();
    return undefined;
  } catch (e) {
    expect(e).toBeInstanceOf(NexusError);
    return (e as NexusError).code;
  }
};

describe('device registration rules (FR-DEV-03, FR-CMD-02)', () => {
  it('[FR-CMD-02] any in-range integer and any boolean is accepted as initial state', () => {
    fc.assert(
      fc.property(fc.integer({ min: -10, max: 10 }), fc.boolean(), (n, b) => {
        expect(codeOf(() => checkInitialState([level, on], { level: n, on: b }))).toBeUndefined();
      }),
    );
  });

  it('[FR-CMD-02] any out-of-range integer is rejected with VALUE_OUT_OF_RANGE', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ max: -11 }), fc.integer({ min: 11 })),
        (n) => codeOf(() => checkInitialState([level], { level: n })) === 'VALUE_OUT_OF_RANGE',
      ),
    );
  });

  it('[FR-CMD-02] any name that is not a capability is rejected with VALIDATION_FAILED', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z][a-z0-9_]{0,31}$/).filter((n) => n !== 'level' && n !== 'on'),
        (name) =>
          codeOf(() => checkInitialState([level, on], { [name]: 1 })) === 'VALIDATION_FAILED',
      ),
    );
  });

  it('[FR-DEV-03] adapter availability is delegated to the protocol module', () => {
    const req = { connection: 'bluetooth' } as Parameters<typeof requireAdapter>[1];
    expect(codeOf(() => requireAdapter({ isAvailable: () => false }, req))).toBe(
      'ADAPTER_UNAVAILABLE',
    );
    expect(codeOf(() => requireAdapter({ isAvailable: () => true }, req))).toBeUndefined();
  });

  it('[FR-DEV-07] unknown groups are listed once each in the details', () => {
    const repos = createMemoryRepositories();
    const missing = 'grp_00000000000000000000000ZZZ';
    try {
      requireKnownGroups(repos, [missing, missing]);
      throw new Error('expected a NexusError');
    } catch (e) {
      expect((e as NexusError).details).toEqual({ groupIds: [missing] });
    }
    expect(codeOf(() => requireKnownGroups(repos, []))).toBeUndefined();
  });

  it('error message lists are capped', () => {
    expect(listForMessage(['a', 'b'])).toBe('a, b');
    expect(listForMessage(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e and 2 more');
  });
});
