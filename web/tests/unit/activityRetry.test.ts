import type { EventRecord } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import type { UiCapability } from '../../src/api/tolerant';
import { retryFor } from '../../src/lib/activity/retry';

const caps: UiCapability[] = [
  { name: 'power', type: 'boolean', writable: true },
  { name: 'locked', type: 'boolean', writable: true },
  { name: 'brightness', type: 'integer', writable: true, min: 0, max: 100 },
  { name: 'temperature_c', type: 'number', writable: false, min: 0, max: 50 },
];
const failed = (payload: Record<string, unknown>): EventRecord => ({
  id: 'evt_1',
  type: 'command.failed',
  deviceId: 'dev_a',
  payload: { commandType: 'set', status: 'failed', error: { code: 'ADAPTER_TIMEOUT' }, ...payload },
  timestamp: '2026-12-30T12:00:00Z',
});

describe('[FR-CMD-05] Try again', () => {
  it('repeats a value the device still takes, without a key of the old command', () => {
    expect(retryFor(failed({ capability: 'brightness', value: 70 }), caps)).toEqual({
      request: { type: 'set', capability: 'brightness', value: 70 },
      confirm: false,
    });
  });

  it('asks first before anything that may unlock', () => {
    expect(retryFor(failed({ capability: 'locked', value: false }), caps)!.confirm).toBe(true);
    expect(retryFor(failed({ capability: 'locked', value: true }), caps)!.confirm).toBe(false);
  });

  it('never toggles a lock again', () => {
    expect(retryFor(failed({ capability: 'locked', commandType: 'toggle' }), caps)).toBeUndefined();
    expect(retryFor(failed({ capability: 'power', commandType: 'toggle' }), caps)).toBeDefined();
  });

  it('is not offered without control of the device, or when it could not work', () => {
    const value = { capability: 'brightness', value: 70 };
    expect(retryFor(failed(value), undefined)).toBeUndefined();
    expect(retryFor(failed({ capability: 'brightness' }), caps)).toBeUndefined();
    expect(retryFor(failed({ capability: 'brightness', value: 700 }), caps)).toBeUndefined();
    expect(retryFor(failed({ capability: 'temperature_c', value: 20 }), caps)).toBeUndefined();
    expect(retryFor(failed({ capability: 'gone', value: 1 }), caps)).toBeUndefined();
    for (const code of ['FORBIDDEN', 'VALUE_OUT_OF_RANGE', 'CAPABILITY_READ_ONLY', 'NEW_CODE'])
      expect(retryFor(failed({ ...value, error: { code } }), caps)).toBeUndefined();
    expect(retryFor({ ...failed(value), type: 'command.succeeded' }, caps)).toBeUndefined();
  });
});
