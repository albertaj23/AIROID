/**
 * Budget checks for the load suite (TST-002), taken from docs/SRS.md §5.1:
 *
 *   NFR-PERF-01  Local API requests should complete within 500 ms under normal development
 *                conditions.
 *   NFR-PERF-02  Device status updates should normally propagate to connected clients within one
 *                second on a stable local network.
 *   NFR-PERF-03  The backend should support multiple simultaneously connected clients.
 *
 * How "should" is read (stated in the ledger note, so it can be challenged):
 *  - NFR-PERF-01: REST p99 <= 500 ms over the whole run, and no request fails (non-2xx, transport
 *    error or timeout). The max is reported, not budgeted: one GC pause on a busy Mac is not a
 *    breach of "should".
 *  - NFR-PERF-02: command-sent -> `device:updated` received, per client per event, p95 <= 1000 ms
 *    ("normally"); and no expected realtime message is lost.
 *  - NFR-PERF-03: every WS client stays connected for the whole run, with no seq gap and no
 *    contract/protocol error.
 * Memory and event-loop lag have no SRS number: they are reported, never budgeted.
 *
 * "validity" checks are not SRS budgets: they fail the run when the load did not really happen
 * (rate far below target, no propagation samples), so a broken generator cannot pass.
 */
import type { Summary } from './stats.js';

export const SRS_BUDGETS = {
  /** NFR-PERF-01, ms. */
  restMs: 500,
  /** NFR-PERF-02, ms. */
  propagationMs: 1000,
} as const;

/** The run must reach this fraction of the target REST rate to count. */
export const MIN_RATE_FRACTION = 0.9;

export interface BudgetInput {
  rest: {
    requests: number;
    errors: number;
    achievedRps: number;
    targetRps: number;
    latencyMs: Summary;
  };
  propagation: {
    /** Expected samples: probe commands x clients. */
    expected: number;
    latencyMs: Summary;
  };
  ws: {
    clients: number;
    connectedAtEnd: number;
    lost: number;
    seqGaps: number;
    protocolErrors: number;
  };
}

export type CheckOp = '<=' | '>=' | '==';

export interface Check {
  /** Stable id, e.g. "rest.p99". */
  id: string;
  /** SRS requirement ID, or "validity" for run-validity checks. */
  requirement: string;
  kind: 'budget' | 'validity';
  description: string;
  /** null when the metric could not be measured (always a failure). */
  actual: number | null;
  op: CheckOp;
  limit: number;
  pass: boolean;
}

function check(
  id: string,
  requirement: string,
  kind: Check['kind'],
  description: string,
  actual: number,
  op: CheckOp,
  limit: number,
): Check {
  const measured = Number.isFinite(actual);
  const pass =
    measured && (op === '<=' ? actual <= limit : op === '>=' ? actual >= limit : actual === limit);
  return { id, requirement, kind, description, actual: measured ? actual : null, op, limit, pass };
}

/** Every budget and validity check for one run, in a fixed order. */
export function checkBudgets(m: BudgetInput): Check[] {
  return [
    check(
      'rest.p99',
      'NFR-PERF-01',
      'budget',
      'REST latency p99 (ms)',
      m.rest.latencyMs.p99,
      '<=',
      SRS_BUDGETS.restMs,
    ),
    check('rest.errors', 'NFR-PERF-01', 'budget', 'failed REST requests', m.rest.errors, '==', 0),
    check(
      'propagation.p95',
      'NFR-PERF-02',
      'budget',
      'command -> device:updated p95 (ms)',
      m.propagation.latencyMs.p95,
      '<=',
      SRS_BUDGETS.propagationMs,
    ),
    check('ws.lost', 'NFR-PERF-02', 'budget', 'lost WS messages', m.ws.lost, '==', 0),
    check('ws.seqGaps', 'NFR-PERF-03', 'budget', 'WS seq gaps', m.ws.seqGaps, '==', 0),
    check(
      'ws.protocolErrors',
      'NFR-PERF-03',
      'budget',
      'WS contract/protocol errors',
      m.ws.protocolErrors,
      '==',
      0,
    ),
    check(
      'ws.connectedAtEnd',
      'NFR-PERF-03',
      'budget',
      'WS clients still connected at the end',
      m.ws.connectedAtEnd,
      '==',
      m.ws.clients,
    ),
    check(
      'rest.rate',
      'validity',
      'validity',
      `achieved REST rate (rps, >= ${MIN_RATE_FRACTION} x target)`,
      m.rest.achievedRps,
      '>=',
      m.rest.targetRps * MIN_RATE_FRACTION,
    ),
    check(
      'propagation.samples',
      'validity',
      'validity',
      'propagation samples (= probes x clients)',
      m.propagation.latencyMs.count,
      '==',
      m.propagation.expected > 0 ? m.propagation.expected : Number.NaN,
    ),
  ];
}

export function allPass(checks: readonly Check[]): boolean {
  return checks.length > 0 && checks.every((c) => c.pass);
}
