/** Typed one-time codes: the first-run setup code, hub codes and join codes. */
import { randomBytes } from 'node:crypto';

/** Crockford base32 (no I, L, O, U). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A 10-character one-time code (50 random bits), shown as XXXXX-XXXXX. */
export function generateOneTimeCode(): string {
  const bytes = randomBytes(10);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 32];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** Normalises what a person typed: case, dashes, and the Crockford look-alikes I/L→1, O→0. */
export function normaliseCode(code: string): string {
  return code.trim().toUpperCase().replace(/-/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
}
