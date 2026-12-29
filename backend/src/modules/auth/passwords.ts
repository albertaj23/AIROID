/**
 * The one password rule (WAVE8_PLAN §5.1). Every place that sets a password asks here: sign-up,
 * setup, change, admin create and reset, join, reset link, bootstrap and the CLI. Passwords set
 * before keep working.
 */
import fs from 'node:fs';
import type { Repositories } from '../../core/repositories.js';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './crypto.js';

/** `backend/assets/`, from `src/modules/auth` and from `dist/modules/auth` alike. */
const LIST_FILE = new URL('../../../assets/common-passwords.txt', import.meta.url);
const NEWLINE = 0x0a;
/** Names of the product, refused inside any password. */
const PRODUCT_NAMES = ['airoid', 'nexus'];
/** Shorter usernames and email names turn up in good passwords by chance. */
const MIN_PERSONAL_LENGTH = 4;

/** One Buffer, searched by halving: no large Set, so the hub stays small. */
let list: Buffer | undefined;

/** True if the password is in the list, ignoring case. */
export function isCommonPassword(password: string): boolean {
  if (!password || password.includes('\n')) return false;
  const data = (list ??= fs.readFileSync(LIST_FILE));
  const wanted = Buffer.from(password.toLowerCase());
  // `low` and `high` are always at the start of a line.
  let low = 0;
  let high = data.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const start = middle === 0 ? 0 : data.lastIndexOf(NEWLINE, middle - 1) + 1;
    const found = data.indexOf(NEWLINE, start);
    const end = found === -1 ? data.length : found;
    const order = Buffer.compare(wanted, data.subarray(start, end));
    if (order === 0) return true;
    if (order < 0) high = start;
    else low = end + 1;
  }
  return false;
}

/** One character repeated, or one run up or down (digits wrap: 7890, letters do not). */
function isOneRun(password: string): boolean {
  const codes = [...password.toLowerCase()].map((c) => c.codePointAt(0)!);
  const digits = /^\d+$/.test(password);
  const step = (i: number) => {
    const d = codes[i]! - codes[i - 1]!;
    return digits ? (d + 10) % 10 : d;
  };
  const first = step(1);
  const runs = digits ? [0, 1, 9] : [0, 1, -1];
  return runs.includes(first) && codes.every((_, i) => i === 0 || step(i) === first);
}

export interface PasswordOwner {
  username?: string | undefined;
  email?: string | undefined;
}

/** Null when the password is acceptable, otherwise the reason in plain words. */
export function passwordProblem(password: string, owner: PasswordOwner = {}): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (password.length > MAX_PASSWORD_LENGTH)
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
  const lower = password.toLowerCase();
  const holds = (part: string | undefined) =>
    part !== undefined && part.length >= MIN_PERSONAL_LENGTH && lower.includes(part.toLowerCase());
  if (holds(owner.username)) return 'Password must not contain your username';
  if (holds(owner.email?.split('@')[0]))
    return 'Password must not contain the first part of your email address';
  const product = PRODUCT_NAMES.find((n) => lower.includes(n));
  if (product) return `Password must not contain "${product}"`;
  if (isOneRun(password)) return 'Password must not be one repeated character or a simple sequence';
  if (isCommonPassword(password))
    return 'This password is too common, so it is easy to guess. Choose another';
  return null;
}

/**
 * Every change of password ends the account's links and the address waiting to be confirmed:
 * whoever knew the old password may have asked for either. Call it in a transaction.
 */
export function setPassword(
  repos: Pick<Repositories, 'users' | 'accountTokens'>,
  userId: string,
  passwordHash: string,
): void {
  repos.users.setPasswordHash(userId, passwordHash);
  repos.accountTokens.deleteForUser(userId);
  repos.users.setPendingEmail(userId, undefined);
}
