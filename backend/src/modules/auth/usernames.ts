import type { UserRepository } from '../../core/repositories.js';

/**
 * True if an account has this name, ignoring capitals (F-3, docs/security/WAVE7_THREAT_MODEL.md):
 * "Priya" could pass for "priya" in a join request. Only new names are checked. Sign-in stays exact,
 * and accounts that already differ only in capitals keep working.
 */
export function usernameTaken(users: Pick<UserRepository, 'list'>, username: string): boolean {
  const wanted = username.toLowerCase();
  return users.list().some((u) => u.username.toLowerCase() === wanted);
}
