/**
 * The network switcher's choice, remembered per account in this browser. A network id is not a
 * secret; nothing else is stored.
 */
export const ALL_NETWORKS = 'all';

const key = (userId: string) => `nexus.network.${userId}`;

export class NetworkScopeStore {
  private choices = new Map<string, string>();
  private listeners = new Set<() => void>();

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  get(userId: string): string {
    let choice = this.choices.get(userId);
    if (choice === undefined) {
      choice = ALL_NETWORKS;
      try {
        choice = localStorage.getItem(key(userId)) ?? ALL_NETWORKS;
      } catch {
        // Storage can be refused (private mode); the choice then lasts until reload.
      }
      this.choices.set(userId, choice);
    }
    return choice;
  }

  set(userId: string, choice: string): void {
    this.choices.set(userId, choice);
    try {
      localStorage.setItem(key(userId), choice);
    } catch {
      // As above.
    }
    for (const l of this.listeners) l();
  }
}
