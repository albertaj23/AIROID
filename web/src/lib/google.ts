/**
 * Web Google sign-in helpers (ADR-0014): a top-level redirect, from a loopback origin, or from
 * any address of a hosted hub (ADR-0019).
 */
import type { SetupStatus } from '@nexus/contracts';

/** Where the page is served from. An object so tests can stand in another host or catch a redirect. */
export const pageOrigin = {
  hostname: (): string => window.location.hostname,
  port: (): string => window.location.port,
  assign: (url: string): void => window.location.assign(url),
};

/** Google only redirects back to localhost; the hub moves a 127.0.0.1 visitor there itself. */
export function canStartGoogle(): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(pageOrigin.hostname());
}

/** Linking needs the signed-in session cookie, which only http://localhost keeps across the trip. */
export function canLinkGoogle(): boolean {
  return pageOrigin.hostname() === 'localhost';
}

/** Whether "Continue with Google" leads anywhere from this address. */
export function offersGoogle(setup: SetupStatus | undefined): boolean {
  return setup?.google?.web === true && (setup.hosted === true || canStartGoogle());
}

export function localhostUrl(): string {
  const port = pageOrigin.port();
  return `http://localhost${port ? `:${port}` : ''}`;
}

export const GOOGLE_ELSEWHERE = 'Google sign-in works on the hub computer or in the Android app.';

const ERRORS: Record<string, string> = {
  not_configured: 'Google sign-in is not set up on this hub.',
  localhost_only: GOOGLE_ELSEWHERE,
  join_invalid: 'This invitation link has expired or was used. Ask your admin to resend it.',
  state: 'The Google sign-in took too long or was interrupted. Please try again.',
  cancelled: 'Google sign-in was cancelled.',
  not_invited: 'This Google account is not linked to an account here. Ask an admin to invite you.',
  disabled: 'This account is disabled. Ask your admin.',
  email_mismatch: 'That Google account’s email does not match the email of this account.',
  already_linked: 'That Google account is already linked to another account.',
  signed_out: 'Your session ended before Google could be linked. Sign in and try again.',
  failed: 'Google sign-in did not work. Please try again.',
  email_in_use:
    'That email already has an account here. Sign in, then link Google on your account page.',
  signup_closed: 'This hub is not taking new sign-ups. Ask its admin for an invitation.',
  expired: 'That took too long. Press “Continue with Google” to start again.',
};

/** The text for a `google_error` query value. Unknown values never show the raw value. */
export function googleErrorText(code: string): string {
  return ERRORS[code] ?? ERRORS.failed!;
}
