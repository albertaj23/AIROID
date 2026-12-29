/** "Dismiss" on the unconfirmed-email note lasts for the browser session. Holds only an id. */
const KEY = 'airoid.emailNote.dismissed';

export function emailNoteDismissed(userId: string): boolean {
  try {
    return sessionStorage.getItem(KEY) === userId;
  } catch {
    return false;
  }
}

export function dismissEmailNote(userId: string): void {
  try {
    sessionStorage.setItem(KEY, userId);
  } catch {
    // Storage switched off: the note comes back on the next page.
  }
}

/** A new address is news again. */
export function restoreEmailNote(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}

export const emailSent = (to: string) => `We sent a link to ${to}. It counts once you open it.`;
