/** WAVE8_PLAN §5.1: the one password rule, the argon2 gate (§4.3) and the sign-in delay. */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type * as Argon2 from '@node-rs/argon2';
import { FakeClock } from '../../../src/core/clock.js';
import { createBackoffLimiter } from '../../../src/core/limiter.js';
import {
  MAX_HASHES_AT_ONCE,
  MAX_HASHES_WAITING,
  hashPassword,
  verifyPassword,
} from '../../../src/modules/auth/crypto.js';
import { isCommonPassword, passwordProblem } from '../../../src/modules/auth/passwords.js';

const argon = vi.hoisted(() => ({ running: 0, most: 0, release: [] as (() => void)[] }));
vi.mock('@node-rs/argon2', async (load) => {
  const real = await load<typeof Argon2>();
  const held = async () => {
    argon.most = Math.max(argon.most, ++argon.running);
    await new Promise<void>((r) => argon.release.push(r));
    argon.running--;
  };
  return {
    ...real,
    hash: async () => (await held(), '$argon2id$stub'),
    verify: async () => (await held(), true),
  };
});

const LIST = fs
  .readFileSync(new URL('../../../assets/common-passwords.txt', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean);

describe('common passwords', () => {
  it('[NFR-SEC-02] the list is sorted by bytes, which the search needs', () => {
    expect(LIST.length).toBeGreaterThan(100_000);
    const unsorted = LIST.findIndex(
      (w, i) => i > 0 && Buffer.compare(Buffer.from(LIST[i - 1]!), Buffer.from(w)) >= 0,
    );
    expect(unsorted).toBe(-1);
  });

  it('[NFR-SEC-02] finds the first, the last and entries in between, ignoring case', () => {
    const picks = [LIST[0]!, LIST.at(-1)!, ...LIST.filter((_, i) => i % 997 === 0)];
    for (const w of picks) {
      expect(isCommonPassword(w), w).toBe(true);
      expect(isCommonPassword(w.toUpperCase()), w).toBe(true);
    }
    for (let i = 0; i < 200; i++)
      expect(isCommonPassword(randomBytes(12).toString('hex'))).toBe(false);
    expect(isCommonPassword('')).toBe(false);
    expect(isCommonPassword(`${LIST[0]!}\n${LIST[1]!}`)).toBe(false);
  });
});

describe('password rule', () => {
  const ok = () => `Kf7-${randomBytes(9).toString('base64url')}`;

  it('[NFR-SEC-02] says why in plain words', () => {
    const common = LIST.find((w) => !/airoid|nexus/.test(w) && new Set(w).size > 4)!;
    expect(passwordProblem('short-one')).toMatch(/at least 10/);
    expect(passwordProblem(`${ok()}${'q'.repeat(260)}`)).toMatch(/at most 256/);
    expect(passwordProblem(common.toUpperCase())).toMatch(/common/i);
    expect(passwordProblem(`zz-${ok()}-AiRoId`)).toMatch(/airoid/i);
    expect(passwordProblem(`zz-${ok()}-nexus`)).toMatch(/nexus/i);
    expect(passwordProblem(ok())).toBeNull();
  });

  it('[NFR-SEC-02] refuses the username and the email name, from 4 characters on', () => {
    const tail = ok();
    expect(passwordProblem(`PRIYA-${tail}`, { username: 'priya' })).toMatch(/username/);
    expect(passwordProblem(`ravi.k-${tail}`, { email: 'Ravi.K@example.com' })).toMatch(/email/);
    expect(
      passwordProblem(`bob-${tail}`, { username: 'bob', email: 'bob@example.com' }),
    ).toBeNull();
  });

  it('[NFR-SEC-02] refuses one repeated or sequential run', () => {
    for (const p of [
      'qqqqqqqqqqqq',
      '7777777777',
      'abcdefghijkl',
      'ABCDEFGHIJKL',
      'zyxwvutsrqpo',
      '45678901234',
      '98765432109',
    ])
      expect(passwordProblem(p), p).not.toBeNull();
  });
});

describe('argon2 gate (§4.3)', () => {
  it('[NFR-SEC-01] at most 4 at once, a bounded queue, then 429', async () => {
    const work = Array.from({ length: MAX_HASHES_AT_ONCE + MAX_HASHES_WAITING }, (_, i) =>
      i % 2 ? hashPassword('x') : verifyPassword('h', 'x'),
    );
    await expect(hashPassword('x')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(verifyPassword('h', 'x')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    let done = false;
    const all = Promise.all(work).then(() => (done = true));
    while (!done) {
      argon.release.shift()?.();
      await new Promise((r) => setImmediate(r));
    }
    await all;
    expect(argon.most).toBe(MAX_HASHES_AT_ONCE);
    const after = hashPassword('x');
    argon.release.shift()!();
    await expect(after).resolves.toBeTruthy();
  });
});

describe('sign-in delay (§4.3)', () => {
  const make = (maxKeys?: number) => {
    const clock = new FakeClock('2026-12-29T10:00:00.000Z');
    return { clock, l: createBackoffLimiter({ clock, ...(maxKeys ? { maxKeys } : {}) }) };
  };

  it('[NFR-SEC-01] 10 free failures, then a delay that doubles up to 60 s, never a lockout', () => {
    const { clock, l } = make();
    for (let i = 0; i < 10; i++) expect(l.attempt('a').retryAfterMs).toBe(0);
    const waits: number[] = [];
    for (let i = 0; i < 10; i++) {
      const wait = l.attempt('a').retryAfterMs;
      expect(wait).toBeGreaterThan(0);
      waits.push(wait);
      clock.advance(wait);
      expect(l.attempt('a').retryAfterMs).toBe(0);
    }
    expect(waits.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(Math.max(...waits)).toBeLessThanOrEqual(60_000);
    clock.advance(15 * 60_000);
    expect(l.attempt('a').retryAfterMs).toBe(0);
  });

  it('[NFR-SEC-01] success clears; an undone attempt does not count', () => {
    const { l } = make();
    for (let i = 0; i < 10; i++) l.attempt('a');
    l.clear('a');
    for (let i = 0; i < 30; i++) {
      const a = l.attempt('a');
      expect(a.retryAfterMs).toBe(0);
      a.undo();
    }
  });

  it('[NFR-SEC-01] bounded memory: a flood of names does not forget a name being guessed', () => {
    const { l } = make(100);
    for (let i = 0; i < 10; i++) l.attempt('target');
    for (let i = 0; i < 1000; i++) l.attempt(`n${i}`);
    expect(l.size()).toBeLessThanOrEqual(100);
    expect(l.attempt('target').retryAfterMs).toBeGreaterThan(0);
  });
});
