import type { Timers } from '../realtime/RealtimeClient';

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastAction {
  /** Button text, e.g. "Undo". */
  label: string;
  run: () => void;
}

export interface ToastOptions {
  action?: ToastAction;
  /** Parts of the message to print in bold (names of devices and groups). */
  emphasis?: readonly string[];
}

export interface Toast extends ToastOptions {
  id: number;
  kind: ToastKind;
  message: string;
}

/** A toast with an action stays this long, so there is time to reach the button. */
export const ACTION_TTL_MS = 8000;

/** Small external store for transient notifications (failed commands, connection changes). */
export class ToastStore {
  private items: readonly Toast[] = [];
  private nextId = 1;
  private listeners = new Set<() => void>();
  /** Keys already shown, so the same event (e.g. one failed command) is announced once. */
  private seen = new Set<string>();

  constructor(
    private readonly timers: Timers,
    private readonly ttlMs = 6000,
  ) {}

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): readonly Toast[] => this.items;

  /** Show a toast. With `key`, repeated calls for the same key show it only once. */
  push(kind: ToastKind, message: string, key?: string, options: ToastOptions = {}): void {
    if (key !== undefined) {
      if (this.seen.has(key)) return;
      this.seen.add(key);
    }
    const id = this.nextId++;
    this.items = [...this.items.slice(-4), { ...options, id, kind, message }];
    this.emit();
    this.timers.setTimeout(() => this.dismiss(id), options.action ? ACTION_TTL_MS : this.ttlMs);
  }

  dismiss(id: number): void {
    if (!this.items.some((t) => t.id === id)) return;
    this.items = this.items.filter((t) => t.id !== id);
    this.emit();
  }

  clear(): void {
    this.items = [];
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
