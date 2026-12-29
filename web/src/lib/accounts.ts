import type { Role } from '@nexus/contracts';

export const ROLE_TEXT: Record<Role, string> = { admin: 'Admin', member: 'Member' };

/** Tidies a typed setup code: no spaces, upper case (the hub accepts it either way). */
export function tidyCode(code: string): string {
  return code.replace(/\s+/g, '').toUpperCase();
}
