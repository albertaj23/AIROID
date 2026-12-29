/**
 * Password and token primitives (ADR-0003, NFR-SEC-02).
 *  - Passwords: argon2id (the @node-rs/argon2 default; a test pins the `$argon2id$` prefix).
 *  - Session tokens: 32 random bytes from node:crypto, base64url. Only their sha256 is stored.
 * Security randomness comes from node:crypto on purpose; the injected Rng is for simulation only.
 */
import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { NexusError } from '../../core/errors.js';

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 256;

/**
 * Each argon2 operation holds about 19 MiB, so only a few run at once (WAVE8_PLAN §4.3). Others
 * wait in line; when the line is full the caller gets 429.
 */
export const MAX_HASHES_AT_ONCE = 4;
export const MAX_HASHES_WAITING = 64;
let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < MAX_HASHES_AT_ONCE) running++;
  else if (waiting.length < MAX_HASHES_WAITING)
    await new Promise<void>((resolve) => waiting.push(resolve)); // the place is handed over
  else throw new NexusError('RATE_LIMITED', 'The hub is busy; try again in a moment');
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export function hashPassword(password: string): Promise<string> {
  return inTurn(() => hash(password));
}

/** False for a wrong password or a malformed hash; never throws for those. */
export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return inTurn(async () => {
    try {
      return await verify(passwordHash, password);
    } catch {
      return false;
    }
  });
}

/** 32 random bytes, base64url (43 characters). */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** sha256 of the token, hex. This is what sessions.token_hash stores. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
