/**
 * The pairing link shown as a QR code (WEB-006, same format as the hub's terminal QR in BE-010):
 *   nexus://connect?url=<encodeURIComponent(hub URL)>
 * URL only: never a token, user name or any other secret. The phone signs in by itself.
 */
export function connectLink(hubUrl: string): string {
  return `nexus://connect?url=${encodeURIComponent(hubUrl)}`;
}

/**
 * True for URLs a phone can never use: loopback hosts (127.0.0.0/8, ::1, localhost). Used only
 * to decide what to show; which URLs exist is the hub's decision (GET /server/info).
 */
export function isLoopbackUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '[::1]' || host === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}
