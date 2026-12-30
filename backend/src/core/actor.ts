/**
 * Who is acting right now (ADR-0020, D8). The bus is synchronous, so an event published inside
 * `actingAs` is logged while the name is still here. Nothing asynchronous keeps it: timers and
 * device reports that start later belong to no one.
 */
let current: string | undefined;

export function actingAs<T>(actorId: string | undefined, fn: () => T): T {
  const previous = current;
  current = actorId;
  try {
    return fn();
  } finally {
    current = previous;
  }
}

export const actingNow = (): string | undefined => current;
