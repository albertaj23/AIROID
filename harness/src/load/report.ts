/**
 * The load report (TST-002): one JSON file per run (`reports/load-<timestamp>.json`, git-ignored)
 * and a one-line human summary. Shape is checked by harness/tests/load/report.test.ts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allPass, checkBudgets, type BudgetInput, type Check } from './budgets.js';
import type { HubSample } from './hub.js';
import { rounded, type Summary } from './stats.js';

export const REPORT_VERSION = 1;

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
);

export interface LoadConfig {
  durationS: number;
  targetRps: number;
  connections: number;
  wsClients: number;
  devices: number;
  probeDevices: number;
  probeIntervalMs: number;
  seed: number;
}

export type RoundedSummary = { [K in keyof Summary]: number | null };

export interface LoadReport {
  tool: 'nexus-load';
  version: typeof REPORT_VERSION;
  result: 'PASS' | 'FAIL';
  startedAt: string;
  finishedAt: string;
  config: LoadConfig;
  machine: {
    platform: string;
    arch: string;
    node: string;
    cpus: number;
    cpuModel: string;
    totalMemMB: number;
    loadavgStart: number[];
    loadavgEnd: number[];
  };
  hub: {
    pid: number;
    bootId: string;
    /** After seeding and a full GC, before the load. */
    start: HubSample;
    /** Right after the load. */
    end: HubSample;
    /** After the load and a full GC: what the hub retains. */
    endAfterGc: HubSample;
    rssDeltaMB: number;
    heapUsedDeltaMB: number;
    /** Hub event-loop lag over the load window (monitorEventLoopDelay, beyond its 10 ms resolution). */
    eventLoopLagMs: RoundedSummary;
    /** Hub CPU over the load window, % of one core. */
    cpuPercent: number;
    netViolations: number;
  };
  harness: {
    /** Event-loop delay of the load generator itself (high values inflate client-side timings). */
    eventLoopLagMs: RoundedSummary;
  };
  rest: {
    requests: number;
    achievedRps: number;
    targetRps: number;
    errors: number;
    non2xx: number;
    transportErrors: number;
    timeouts: number;
    commandFailures: number;
    latencyMs: RoundedSummary;
    byRoute: Record<
      string,
      { count: number; statuses: Record<string, number>; latencyMs: RoundedSummary }
    >;
    errorSamples: string[];
  };
  propagation: {
    probes: number;
    clients: number;
    expected: number;
    missing: number;
    latencyMs: RoundedSummary;
  };
  ws: {
    clients: number;
    web: number;
    android: number;
    connectedAtEnd: number;
    messagesReceived: number;
    windowMessages: number;
    referenceKeys: number;
    expectedFromRest: number;
    lost: number;
    duplicates: number;
    orderMismatches: number;
    seqGaps: number;
    protocolErrors: number;
    sampleErrors: string[];
    sampleMissing: string[];
  };
  checks: Check[];
}

/** What run.ts measured; the report adds the checks, the verdict and rounding. */
export interface Measurements extends BudgetInput {
  rest: BudgetInput['rest'] & {
    non2xx: number;
    transportErrors: number;
    timeouts: number;
    commandFailures: number;
    byRoute: Record<
      string,
      { count: number; statuses: Record<string, number>; latencyMs: Summary }
    >;
    errorSamples: string[];
  };
  propagation: BudgetInput['propagation'] & { probes: number; clients: number; missing: number };
  ws: BudgetInput['ws'] & {
    web: number;
    android: number;
    messagesReceived: number;
    windowMessages: number;
    referenceKeys: number;
    expectedFromRest: number;
    duplicates: number;
    orderMismatches: number;
    sampleErrors: string[];
    sampleMissing: string[];
  };
}

const MB = 1024 * 1024;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildReport(input: {
  startedAt: string;
  finishedAt: string;
  config: LoadConfig;
  machine: LoadReport['machine'];
  hub: {
    pid: number;
    bootId: string;
    start: HubSample;
    end: HubSample;
    endAfterGc: HubSample;
    loadWindowS: number;
    netViolations: number;
  };
  harnessLagMs: Summary;
  m: Measurements;
}): LoadReport {
  const { m, hub } = input;
  const checks = checkBudgets(m);
  const cpuUs =
    hub.end.cpuUserUs + hub.end.cpuSystemUs - (hub.start.cpuUserUs + hub.start.cpuSystemUs);
  return {
    tool: 'nexus-load',
    version: REPORT_VERSION,
    result: allPass(checks) ? 'PASS' : 'FAIL',
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    config: input.config,
    machine: input.machine,
    hub: {
      pid: hub.pid,
      bootId: hub.bootId,
      start: hub.start,
      end: hub.end,
      endAfterGc: hub.endAfterGc,
      rssDeltaMB: r2((hub.endAfterGc.rssBytes - hub.start.rssBytes) / MB),
      heapUsedDeltaMB: r2((hub.endAfterGc.heapUsedBytes - hub.start.heapUsedBytes) / MB),
      eventLoopLagMs: rounded(hub.end.eventLoopLagMs),
      cpuPercent: hub.loadWindowS > 0 ? r2(cpuUs / 1e4 / hub.loadWindowS) : 0,
      netViolations: hub.netViolations,
    },
    harness: { eventLoopLagMs: rounded(input.harnessLagMs) },
    rest: {
      requests: m.rest.requests,
      achievedRps: r2(m.rest.achievedRps),
      targetRps: m.rest.targetRps,
      errors: m.rest.errors,
      non2xx: m.rest.non2xx,
      transportErrors: m.rest.transportErrors,
      timeouts: m.rest.timeouts,
      commandFailures: m.rest.commandFailures,
      latencyMs: rounded(m.rest.latencyMs),
      byRoute: Object.fromEntries(
        Object.entries(m.rest.byRoute).map(([k, v]) => [
          k,
          { ...v, latencyMs: rounded(v.latencyMs) },
        ]),
      ),
      errorSamples: m.rest.errorSamples,
    },
    propagation: {
      probes: m.propagation.probes,
      clients: m.propagation.clients,
      expected: m.propagation.expected,
      missing: m.propagation.missing,
      latencyMs: rounded(m.propagation.latencyMs),
    },
    ws: {
      clients: m.ws.clients,
      web: m.ws.web,
      android: m.ws.android,
      connectedAtEnd: m.ws.connectedAtEnd,
      messagesReceived: m.ws.messagesReceived,
      windowMessages: m.ws.windowMessages,
      referenceKeys: m.ws.referenceKeys,
      expectedFromRest: m.ws.expectedFromRest,
      lost: m.ws.lost,
      duplicates: m.ws.duplicates,
      orderMismatches: m.ws.orderMismatches,
      seqGaps: m.ws.seqGaps,
      protocolErrors: m.ws.protocolErrors,
      sampleErrors: m.ws.sampleErrors,
      sampleMissing: m.ws.sampleMissing,
    },
    checks,
  };
}

const fmt = (v: number | null, digits = 0) => (v === null ? 'n/a' : v.toFixed(digits));
const mb = (b: number) => (b / MB).toFixed(0);

/** One line for a human (and for the ledger note). */
export function summaryLine(r: LoadReport, file?: string): string {
  const failed = r.checks.filter((c) => !c.pass).map((c) => c.id);
  const parts = [
    `load: ${r.result}`,
    `${r.ws.clients} WS (${r.ws.web} cookie/${r.ws.android} bearer) + ${r.rest.achievedRps.toFixed(1)} rps x ${r.config.durationS} s`,
    `REST p50/p95/p99 ${fmt(r.rest.latencyMs.p50, 1)}/${fmt(r.rest.latencyMs.p95, 1)}/${fmt(r.rest.latencyMs.p99, 1)} ms (max ${fmt(r.rest.latencyMs.max)}, budget p99<=500), ${r.rest.errors} errors of ${r.rest.requests}`,
    `cmd->WS p50/p95/max ${fmt(r.propagation.latencyMs.p50, 1)}/${fmt(r.propagation.latencyMs.p95, 1)}/${fmt(r.propagation.latencyMs.max, 1)} ms (n=${r.propagation.latencyMs.count ?? 0}, budget p95<=1000)`,
    `lost ${r.ws.lost}, seq gaps ${r.ws.seqGaps}, connected ${r.ws.connectedAtEnd}/${r.ws.clients}`,
    `hub RSS ${mb(r.hub.start.rssBytes)}->${mb(r.hub.end.rssBytes)} MB, heap ${mb(r.hub.start.heapUsedBytes)}->${mb(r.hub.end.heapUsedBytes)} MB (${mb(r.hub.endAfterGc.heapUsedBytes)} after GC), loop lag p99 ${fmt(r.hub.eventLoopLagMs.p99, 1)} ms max ${fmt(r.hub.eventLoopLagMs.max, 0)} ms, CPU ${r.hub.cpuPercent.toFixed(0)}%`,
    `loadavg ${r.machine.loadavgStart.map((x) => x.toFixed(2)).join(' ')}`,
  ];
  if (failed.length) parts.push(`FAILED: ${failed.join(', ')}`);
  if (file) parts.push(file);
  return parts.join(' | ');
}

/** `load-20261223T091430Z.json` (UTC, like verify reports). */
export function reportFileName(d: Date): string {
  return `load-${d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')}.json`;
}

export function reportPath(d: Date, root = REPO_ROOT): string {
  return path.join(root, 'reports', reportFileName(d));
}
