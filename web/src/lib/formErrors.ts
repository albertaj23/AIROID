import { isApiError } from '../api/errors';

export const TOO_MANY_ATTEMPTS = 'Too many attempts. Please wait a minute before trying again.';

const FIELD_LABELS: Record<string, string> = {
  username: 'Username',
  email: 'Email',
  password: 'Password',
  newPassword: 'New password',
  currentPassword: 'Current password',
  setupCode: 'Setup code',
  role: 'Role',
  name: 'Name',
  code: 'Code',
  hubCode: 'Hub code',
};

function fieldLabel(path: string): string {
  const last = path.split('.').filter(Boolean).pop() ?? path;
  return FIELD_LABELS[last] ?? last;
}

function waitText(seconds: number): string {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

/**
 * The text a form shows for a failed request: always the hub's own message (clients never
 * re-implement server rules), plus the field issues of a 400, and a plain rate-limit hint on 429.
 */
export function formErrorText(e: unknown): string {
  if (!isApiError(e)) return e instanceof Error && e.message ? e.message : 'Something went wrong';
  if (e.code === 'RATE_LIMITED')
    return e.retryAfter === undefined
      ? `${TOO_MANY_ATTEMPTS} (${e.message})`
      : `Too many attempts. Try again in ${waitText(e.retryAfter)}.`;
  const issues = e.details?.issues;
  if (e.code === 'VALIDATION_FAILED' && Array.isArray(issues) && issues.length > 0) {
    const parts = issues.map((i: unknown) => {
      const it = i as { path?: unknown; message?: unknown };
      const msg = typeof it.message === 'string' ? it.message : 'invalid';
      return typeof it.path === 'string' && it.path ? `${fieldLabel(it.path)}: ${msg}` : msg;
    });
    return `${e.message}. ${parts.join('; ')}`;
  }
  return e.message;
}

/** True for a 403 FORBIDDEN (a member on an admin page, a wrong code). */
export function isForbidden(e: unknown): boolean {
  return isApiError(e) && e.code === 'FORBIDDEN';
}
