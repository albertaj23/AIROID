/** ADR-0004 reconnect backoff: 0.5 s doubling up to 30 s, with ±20% jitter. */
export const BACKOFF_BASE_MS = 500;
export const BACKOFF_MAX_MS = 30_000;
export const BACKOFF_JITTER = 0.2;

/**
 * Delay before reconnect attempt `attempt` (0-based).
 * @param random a source in [0, 1); 0.5 gives the exact nominal delay.
 */
export function backoffDelay(attempt: number, random: () => number): number {
  const nominal = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  const factor = 1 + (random() * 2 - 1) * BACKOFF_JITTER;
  return Math.round(nominal * factor);
}
