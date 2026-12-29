/**
 * Retention (BE-009, review constraint on the card): keeps the event log, command history and
 * session table bounded.
 *
 *  - Runs once when started and then every `config.retentionIntervalMs` on the injected Clock.
 *    It never runs inline on a write path: appends and command writes do not trigger it.
 *  - Deletes events older than `eventRetentionDays` or beyond the newest `eventRetentionMaxRows`,
 *    finished (never `pending`) commands older than `eventRetentionDays`, and expired or revoked
 *    sessions.
 *  - Deletes in bounded batches (`batchSize` rows per repository call) and yields to the event loop
 *    between batches, so a large backlog never blocks request handling for long.
 *  - One pass at a time: a timer that fires while a pass is still running is skipped.
 */
import type { Clock, TimerHandle } from '../../core/clock.js';
import type { Logger } from '../../core/logger.js';
import type { Repositories } from '../../core/repositories.js';
import type { NexusConfig } from '../../server/config.js';

export const RETENTION_BATCH_SIZE = 500;
const DAY_MS = 86_400_000;

export interface RetentionResult {
  events: number;
  commands: number;
  sessions: number;
}

export interface RetentionOptions {
  repos: Pick<Repositories, 'events' | 'commands' | 'sessions'>;
  clock: Clock;
  log: Logger;
  config: Pick<NexusConfig, 'eventRetentionDays' | 'eventRetentionMaxRows' | 'retentionIntervalMs'>;
  /** Rows per repository call (default 500). */
  batchSize?: number;
  /** Gives the event loop a turn between batches (default: setImmediate). */
  yieldTurn?: () => Promise<void>;
}

export interface Retention {
  /** Runs the first pass (not awaited) and arms the interval timer. Idempotent. */
  start(): void;
  /** Clears the timer, stops a running pass after its current batch, and waits for it. */
  stop(): Promise<void>;
  /** Runs a pass now (or joins the running one). */
  runNow(): Promise<RetentionResult>;
  /** Resolves when no pass is running. */
  idle(): Promise<void>;
}

const setImmediateTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export function createRetention(opts: RetentionOptions): Retention {
  const { repos, clock, log, config } = opts;
  const batchSize = Math.max(1, opts.batchSize ?? RETENTION_BATCH_SIZE);
  const yieldTurn = opts.yieldTurn ?? setImmediateTurn;

  let timer: TimerHandle | undefined;
  let running: Promise<RetentionResult> | undefined;
  let started = false;
  let stopped = false;

  /** Calls `step` until it deletes fewer than a full batch (or the pass is stopped). */
  const drain = async (what: string, step: () => number): Promise<number> => {
    let total = 0;
    for (;;) {
      if (stopped) return total;
      let n: number;
      try {
        n = step();
      } catch (err) {
        log.error({ err, what }, 'retention batch failed');
        return total;
      }
      total += n;
      if (n < batchSize) return total;
      await yieldTurn();
    }
  };

  const pass = async (): Promise<RetentionResult> => {
    const now = clock.now();
    const before = new Date(now.getTime() - config.eventRetentionDays * DAY_MS).toISOString();
    const events = await drain('events', () =>
      repos.events.prune({ before, keepNewest: config.eventRetentionMaxRows, limit: batchSize }),
    );
    const commands = await drain('commands', () => repos.commands.pruneFinished(before, batchSize));
    let sessions = 0;
    if (!stopped) {
      try {
        // Not batched: the port has no limit, and live sessions number in the tens.
        sessions = repos.sessions.deleteExpired(clock.nowIso());
      } catch (err) {
        log.error({ err, what: 'sessions' }, 'retention batch failed');
      }
    }
    const result = { events, commands, sessions };
    if (events + commands + sessions > 0)
      log.info({ ...result, olderThan: before }, 'retention pruned old records');
    return result;
  };

  const runNow = (): Promise<RetentionResult> => {
    if (running) return running;
    const p = pass().finally(() => {
      if (running === p) running = undefined;
    });
    running = p;
    return p;
  };

  const arm = () => {
    timer = clock.setTimeout(() => {
      timer = undefined;
      if (stopped) return;
      arm();
      if (!running) void runNow();
    }, config.retentionIntervalMs);
  };

  return {
    start() {
      if (started || stopped) return;
      started = true;
      arm();
      void runNow();
    },
    async stop() {
      stopped = true;
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
      await running;
    },
    runNow,
    async idle() {
      while (running) await running;
    },
  };
}
