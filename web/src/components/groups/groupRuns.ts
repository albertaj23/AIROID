// One group action at a time per group, kept outside React so every component that shows the
// group (the panel's actions, its results, a cluster header, a Focus sheet) sees the same run.
// Each submitted member then follows its own command to a final status through the same source
// single commands use: the device store's command records (POST response, then `command:result`).
import type { CommandRecord, GroupCommandResponse, ScalarValue } from '@nexus/contracts';
import { isRetryableCommandError } from '../../lib/idempotency';
import type { AppServices } from '../../app/services';
import { irisBus } from '../brand/irisBus';
import { pulseBus } from '../ambient/pulseBus';

export interface GroupRun {
  /** Counts attempts; a new action replaces the previous run. */
  attempt: number;
  capability: string;
  value: ScalarValue;
  /** One fresh key per attempt; reused only by automatic retries of the same attempt. */
  idempotencyKey: string;
  phase: 'sending' | 'sent' | 'error';
  response?: GroupCommandResponse;
  error?: string;
}

const FINAL = new Set<CommandRecord['status']>(['succeeded', 'failed', 'timed_out', 'rejected']);
export const PULSE_STAGGER_MS = 40;

type Listener = () => void;

export class GroupRunStore {
  private runs = new Map<string, GroupRun>();
  private listeners = new Set<Listener>();
  private attempts = 0;
  /** Stops the watcher of a run that was replaced or dismissed. */
  private watchers = new Map<string, () => void>();

  constructor(private readonly services: AppServices) {}

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  get = (groupId: string): GroupRun | undefined => this.runs.get(groupId);

  private set(groupId: string, run: GroupRun | undefined) {
    const next = new Map(this.runs);
    if (run) next.set(groupId, run);
    else next.delete(groupId);
    this.runs = next;
    this.listeners.forEach((l) => l());
  }

  clear(groupId: string): void {
    this.watchers.get(groupId)?.();
    this.watchers.delete(groupId);
    if (this.runs.has(groupId)) this.set(groupId, undefined);
  }

  /** One user action: one POST, one fresh key. Resolves when the POST finished (not the members). */
  async run(groupId: string, capability: string, value: ScalarValue): Promise<void> {
    const { api, store, newIdempotencyKey, commandRetry, notifyCommand } = this.services;
    this.watchers.get(groupId)?.();
    this.watchers.delete(groupId);
    const attempt = ++this.attempts;
    const idempotencyKey = newIdempotencyKey();
    const base = { attempt, capability, value, idempotencyKey };
    this.set(groupId, { ...base, phase: 'sending' });
    const current = () => this.runs.get(groupId)?.attempt === attempt;
    let failures = 0;
    for (;;) {
      try {
        const response = await api.executeGroupCommand(groupId, {
          capability,
          value,
          idempotencyKey,
        });
        for (const item of response.items) {
          if (item.command) {
            store.applyCommand(item.command);
            // Rejected members never get a command:result; announce them like single commands do.
            if (item.command.status === 'rejected') notifyCommand(item.command);
          }
        }
        if (!current()) return;
        this.set(groupId, { ...base, phase: 'sent', response });
        this.follow(groupId, attempt, response);
        return;
      } catch (err) {
        if (failures < commandRetry.retries && isRetryableCommandError(err)) {
          const wait = commandRetry.delayMs(failures);
          failures += 1;
          await new Promise((r) => setTimeout(r, wait));
          continue;
        }
        if (current()) {
          const message = err instanceof Error ? err.message : 'The group command failed.';
          this.set(groupId, { ...base, phase: 'error', error: message });
        }
        return;
      }
    }
  }

  /** One Pulse per submitted member (staggered), resolved by that member's real outcome. */
  private follow(groupId: string, attempt: number, response: GroupCommandResponse): void {
    const { store } = this.services;
    const submitted = response.items.filter((i) => i.outcome === 'submitted' && i.command);
    const timers: ReturnType<typeof setTimeout>[] = [];
    const sent = new Set<string>();
    const open = new Set(submitted.map((i) => i.command!.id));
    const outcomes: Record<string, 'ok' | 'fail'> = {};
    let anyFailed = false;

    const settle = () => {
      const commands = store.getSnapshot().commands;
      for (const id of [...open]) {
        const rec = commands[id];
        if (!rec || !FINAL.has(rec.status)) continue;
        open.delete(id);
        const result = rec.status === 'succeeded' ? 'ok' : 'fail';
        if (result === 'fail') anyFailed = true;
        outcomes[id] = result;
        if (sent.has(id)) pulseBus.resolve(id, result);
      }
      if (open.size === 0) {
        stop();
        irisBus.commandResult(anyFailed ? 'fail' : 'ok');
      }
    };
    const unsubscribe = store.subscribe(settle);
    const stop = () => {
      unsubscribe();
      this.watchers.delete(groupId);
    };
    this.watchers.set(groupId, () => {
      unsubscribe();
      timers.forEach(clearTimeout);
    });

    submitted.forEach((item, i) => {
      const id = item.command!.id;
      timers.push(
        setTimeout(() => {
          if (this.runs.get(groupId)?.attempt !== attempt) return;
          if (!pulseBus.sendToDevice(item.deviceId, id)) return;
          sent.add(id);
          // The member may have finished before its (staggered) Pulse left.
          const result = outcomes[id];
          if (result) pulseBus.resolve(id, result);
        }, i * PULSE_STAGGER_MS),
      );
    });
    settle();
  }
}

const registry = new WeakMap<object, GroupRunStore>();
/** The run store of this app instance (keyed by its device store, so tests never share runs). */
export function groupRunsFor(services: AppServices): GroupRunStore {
  let s = registry.get(services.store);
  if (!s) {
    s = new GroupRunStore(services);
    registry.set(services.store, s);
  }
  return s;
}
