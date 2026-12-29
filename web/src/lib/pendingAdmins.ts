/**
 * Who a pending request is waiting for. A membership only names the network, so the admins'
 * usernames from the join preview are kept for the "Waiting for …" line. Never the code.
 */
const key = (userId: string) => `nexus.waiting.${userId}`;

function read(userId: string): Record<string, string[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(userId)) ?? '{}');
    return value && typeof value === 'object' ? (value as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

export function rememberAdmins(userId: string, networkId: string, admins: readonly string[]): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify({ ...read(userId), [networkId]: admins }));
  } catch {
    // The line then says "an admin".
  }
}

export function adminsFor(userId: string, networkId: string): string {
  const names = read(userId)[networkId];
  if (!Array.isArray(names) || names.length === 0) return 'an admin';
  return names.slice(0, 3).join(' or ');
}
