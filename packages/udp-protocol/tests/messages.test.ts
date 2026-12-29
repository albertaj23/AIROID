import { Buffer } from 'node:buffer';
import { Capability as ContractCapability, type Capability as Contract } from '@nexus/contracts';
import * as fc from 'fast-check';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  decodeMessage,
  encodeMessage,
  MAX_PLAINTEXT_BYTES,
  parseCapability,
  parseMessage,
  RecentCommands,
  type Capability,
  type Message,
} from '../src/index.js';

const CMD = 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0T1A';
const power: Capability = { name: 'power', type: 'boolean', writable: true };
const hello = (over: object = {}) => ({
  t: 'hello',
  caps: [power],
  fw: '1.2.0',
  state: { power: true },
  ...over,
});
const error = (input: unknown) => {
  const result = parseMessage(input);
  return result.ok ? 'ok' : result.error;
};

describe('messages', () => {
  it('round-trips every message', () => {
    const messages: Message[] = [
      hello() as Message,
      { t: 'state', s: { brightness: 3, mode: 'eco' } },
      { t: 'cmd', id: CMD, cap: 'power', val: false },
      { t: 'ack', id: CMD, ok: true, s: {} },
      { t: 'ack', id: CMD, ok: false, err: 'no' },
      { t: 'hb' },
    ];
    for (const message of messages) {
      const encoded = encodeMessage(message);
      if (!encoded.ok) throw new Error(encoded.error);
      expect(decodeMessage(encoded.value)).toEqual({
        ok: true,
        value: { message, ignoredCapabilities: [] },
      });
    }
  });

  it('tolerates unknown capability types and unknown keys', () => {
    const result = parseMessage(
      hello({ caps: [power, { name: 'tint', type: 'color' }], extra: 1 }),
    );
    expect(result).toMatchObject({
      value: { message: { caps: [power] }, ignoredCapabilities: ['tint'] },
    });
    expect(result.ok && 'extra' in result.value.message).toBe(false);
  });

  it('rejects malformed messages', () => {
    for (const input of [
      null,
      [],
      {},
      hello({ caps: {} }),
      hello({ caps: Array(33).fill(power) }),
      hello({ caps: [power, power] }),
      hello({ caps: [{ name: 'x' }] }),
      hello({ fw: 1 }),
      hello({ fw: '' }),
      hello({ fw: 'x'.repeat(65) }),
      hello({ state: { Bad: 1 } }),
      hello({ state: [] }),
      { t: 'state', s: { power: null } },
      { t: 'state', s: { power: Infinity } },
      { t: 'state', s: { power: 'x'.repeat(1025) } },
      { t: 'state', s: JSON.parse('{"__proto__": 1}') as unknown },
      { t: 'cmd', id: 'nope', cap: 'power', val: 1 },
      { t: 'cmd', id: CMD, cap: 'Power', val: 1 },
      { t: 'cmd', id: CMD, cap: 'power' },
      { t: 'ack', id: 1, ok: true, s: {} },
      { t: 'ack', id: CMD, ok: true },
      { t: 'ack', id: CMD, ok: false, err: 1 },
      { t: 'ack', id: CMD, ok: false, err: 'x'.repeat(257) },
      { t: 'ack', id: CMD, ok: 'yes' },
    ]) {
      expect(error(input), JSON.stringify(input)).toBe('invalid');
    }
    expect(error({ t: 'reboot' })).toBe('unknown_type');
  });

  it('decodes hostile bytes into typed errors', () => {
    const decode = (bytes: Uint8Array) => {
      const result = decodeMessage(bytes);
      return result.ok ? 'ok' : result.error;
    };
    expect(decode(Buffer.alloc(MAX_PLAINTEXT_BYTES + 1))).toBe('too_large');
    expect(decode(Buffer.from([0xff]))).toBe('bad_encoding');
    expect(decode(Buffer.from('{'))).toBe('bad_json');
    expect(decode(Buffer.from('1'))).toBe('invalid');
    fc.assert(
      fc.property(
        fc.oneof(
          fc.uint8Array(),
          fc.json().map((s) => Buffer.from(s)),
        ),
        (input) => {
          expect(() => decodeMessage(input)).not.toThrow();
        },
      ),
    );
  });

  it('refuses to encode invalid or oversized messages', () => {
    expect(encodeMessage({ t: 'cmd', id: 'x', cap: 'a', val: 1 })).toEqual({
      ok: false,
      error: 'invalid',
    });
    const state = { a: 'x'.repeat(1000), b: 'x'.repeat(200) };
    expect(encodeMessage({ t: 'state', s: state })).toEqual({ ok: false, error: 'too_large' });
  });

  it('remembers the last 32 command ids', () => {
    const recent = new RecentCommands();
    const ack = (i: number) => ({ t: 'ack', id: `cmd_${i}`, ok: true, s: {} }) as const;
    for (let i = 0; i < 32; i++) recent.remember(ack(i));
    recent.remember(ack(0)); // refreshed, so cmd_1 is now the oldest
    recent.remember(ack(32));
    expect(recent.get('cmd_0')).toEqual(ack(0));
    expect(recent.get('cmd_1')).toBeUndefined();
    expect(recent.get('cmd_32')).toEqual(ack(32));
  });
});

describe('parity with the contract Capability schema', () => {
  it('has the same type', () => {
    expectTypeOf<Capability>().toExtend<Contract>();
    expectTypeOf<Contract>().toExtend<Capability>();
  });

  const odd = fc.oneof(
    fc.constantFrom(
      undefined,
      null,
      true,
      -1,
      0,
      1,
      1.5,
      1025,
      2 ** 60,
      NaN,
      Infinity,
      '',
      ' ',
      'a',
    ),
    fc.constantFrom('x'.repeat(17), 'x'.repeat(65), 'Power', [], ['a'], ['a', 'a'], ['']),
    fc.constant(Array.from({ length: 33 }, (_, i) => `v${i}`)),
  );
  const field = <T>(...good: T[]) => fc.oneof(fc.constantFrom(...good), odd);
  const candidate = fc.record(
    {
      name: field('power', 'a_1'),
      type: fc.constantFrom('boolean', 'integer', 'number', 'enum', 'string'),
      writable: field(true, false),
      label: field('Power', ' x '),
      min: field(0, 5, -2.5),
      max: field(10, 1, 100.5),
      step: field(1, 0.5),
      unit: field('%', ''),
      values: field(['on', 'off']),
      maxLength: field(1, 1024),
      junk: odd,
    },
    { requiredKeys: ['name', 'type'] },
  );

  it('accepts and rejects the same input, with the same result', () => {
    fc.assert(
      fc.property(candidate, (input) => {
        const contract = ContractCapability.safeParse(input);
        const ours = parseCapability(input);
        expect(ours.kind === 'ok').toBe(contract.success);
        if (ours.kind === 'ok') expect(ours.capability).toEqual(contract.data);
      }),
      { numRuns: 5000 },
    );
  });

  it('covers each field rule', () => {
    const kind = (over: object) => parseCapability({ name: 'a', writable: true, ...over }).kind;
    expect(parseCapability(1).kind).toBe('invalid');
    expect(kind({ type: 1 })).toBe('invalid');
    expect(kind({ type: 'boolean', writable: 1 })).toBe('invalid');
    expect(kind({ type: 'boolean', label: 1 })).toBe('invalid');
    expect(kind({ type: 'boolean', label: ' ' })).toBe('invalid');
    expect(kind({ type: 'enum', values: 'a' })).toBe('invalid');
    expect(kind({ type: 'enum', values: [] })).toBe('invalid');
    expect(kind({ type: 'enum', values: [1] })).toBe('invalid');
    expect(kind({ type: 'enum', values: ['a', 'a'] })).toBe('invalid');
    expect(kind({ type: 'enum', values: ['a'] })).toBe('ok');
    expect(kind({ type: 'string', maxLength: 1.5 })).toBe('invalid');
    expect(kind({ type: 'string', maxLength: 0 })).toBe('invalid');
    expect(kind({ type: 'string', maxLength: 5 })).toBe('ok');
    expect(kind({ type: 'integer', min: 0, max: 1.5 })).toBe('invalid');
    expect(kind({ type: 'number', min: 2, max: 1 })).toBe('invalid');
    expect(kind({ type: 'number', min: 0, max: 1, step: 0 })).toBe('invalid');
    expect(kind({ type: 'number', min: 0, max: 1, unit: 4 })).toBe('invalid');
    expect(kind({ type: 'integer', min: 0, max: 1, step: 1, unit: '%' })).toBe('ok');
  });
});
