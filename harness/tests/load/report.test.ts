import '../../src/net-guard.setup.js';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HubSample } from '../../src/load/hub.js';
import { DEFAULTS } from '../../src/load/options.js';
import {
  buildReport,
  REPO_ROOT,
  reportFileName,
  reportPath,
  summaryLine,
  type Measurements,
} from '../../src/load/report.js';
import { summarize } from '../../src/load/stats.js';

const MB = 1024 * 1024;
const sample = (rssMB: number, heapMB: number, cpuS: number, gcRan = false): HubSample => ({
  uptimeS: 10,
  gcRan,
  rssBytes: rssMB * MB,
  heapUsedBytes: heapMB * MB,
  heapTotalBytes: 2 * heapMB * MB,
  externalBytes: MB,
  arrayBuffersBytes: MB,
  cpuUserUs: cpuS * 1e6,
  cpuSystemUs: 0,
  eventLoopLagMs: { count: 3000, min: 0, mean: 0.8, p50: 0.5, p95: 2, p99: 8, max: 40 },
});

function measurements(over: { restP99?: number; lost?: number } = {}): Measurements {
  const rest = Array.from({ length: 1500 }, (_, i) => (i % 100) + 1);
  if (over.restP99 !== undefined) rest.fill(over.restP99, 1400);
  return {
    rest: {
      requests: 1500,
      errors: 0,
      achievedRps: 49.97,
      targetRps: 50,
      latencyMs: summarize(rest),
      non2xx: 0,
      transportErrors: 0,
      timeouts: 0,
      commandFailures: 0,
      byRoute: {
        getDevice: { count: 600, statuses: { '200': 600 }, latencyMs: summarize([1, 2, 3]) },
      },
      errorSamples: [],
    },
    propagation: {
      probes: 120,
      clients: 20,
      expected: 2400,
      missing: 0,
      latencyMs: summarize(Array.from({ length: 2400 }, (_, i) => 50 + (i % 60))),
    },
    ws: {
      clients: 20,
      web: 10,
      android: 10,
      connectedAtEnd: 20,
      lost: over.lost ?? 0,
      seqGaps: 0,
      protocolErrors: 0,
      messagesReceived: 40000,
      windowMessages: 39000,
      referenceKeys: 1950,
      expectedFromRest: 900,
      duplicates: 0,
      orderMismatches: 0,
      sampleErrors: [],
      sampleMissing: [],
    },
  };
}

function report(m = measurements()) {
  return buildReport({
    startedAt: '2026-12-23T16:18:08.123Z',
    finishedAt: '2026-12-23T16:18:45.000Z',
    config: DEFAULTS,
    machine: {
      platform: 'darwin 25.2.0',
      arch: 'arm64',
      node: 'v26.13.0',
      cpus: 10,
      cpuModel: 'Apple M',
      totalMemMB: 32768,
      loadavgStart: [6.1, 6.5, 7.3],
      loadavgEnd: [6.4, 6.5, 7.2],
    },
    hub: {
      pid: 4242,
      bootId: 'boot_01TEST',
      start: sample(210, 30, 1),
      end: sample(220, 36, 5),
      endAfterGc: sample(218, 29, 5, true),
      loadWindowS: 40,
      netViolations: 0,
    },
    harnessLagMs: summarize([0.5, 1, 2]),
    m,
  });
}

describe('load report', () => {
  it('[NFR-PERF-01][NFR-PERF-02][NFR-PERF-03] has the documented shape and survives JSON', () => {
    const r = report();
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    expect(Object.keys(r).sort()).toEqual(
      [
        'checks',
        'config',
        'finishedAt',
        'harness',
        'hub',
        'machine',
        'propagation',
        'rest',
        'result',
        'startedAt',
        'tool',
        'version',
        'ws',
      ].sort(),
    );
    expect(r).toMatchObject({ tool: 'nexus-load', version: 1, result: 'PASS' });
    for (const s of [r.rest.latencyMs, r.propagation.latencyMs])
      expect(Object.keys(s).sort()).toEqual(['count', 'max', 'mean', 'min', 'p50', 'p95', 'p99']);
    expect(r.hub).toMatchObject({
      pid: 4242,
      rssDeltaMB: 8,
      heapUsedDeltaMB: -1,
      cpuPercent: 10, // 4 s of CPU over a 40 s window
    });
    expect(r.hub.endAfterGc.gcRan).toBe(true);
    expect(r.checks.length).toBeGreaterThanOrEqual(9);
    for (const c of r.checks)
      expect(Object.keys(c).sort()).toEqual(
        ['actual', 'description', 'id', 'kind', 'limit', 'op', 'pass', 'requirement'].sort(),
      );
  });

  it('[NFR-PERF-01] a failed budget makes the report FAIL and the summary names it', () => {
    const r = report(measurements({ restP99: 900 }));
    expect(r.result).toBe('FAIL');
    expect(r.checks.find((c) => c.id === 'rest.p99')).toMatchObject({ pass: false, actual: 900 });
    expect(summaryLine(r)).toMatch(/^load: FAIL .*FAILED: rest\.p99/);
    const lost = report(measurements({ lost: 2 }));
    expect(lost.result).toBe('FAIL');
    expect(summaryLine(lost)).toMatch(/lost 2/);
  });

  it('[NFR-PERF-02] the one-line summary carries every headline number', () => {
    const line = summaryLine(report(), '/x/reports/load-1.json');
    expect(line.split('\n')).toHaveLength(1);
    expect(line).toMatch(/^load: PASS \| 20 WS \(10 cookie\/10 bearer\) \+ 50\.0 rps x 30 s/);
    expect(line).toMatch(/REST p50\/p95\/p99 \d+\.\d\/\d+\.\d\/\d+\.\d ms/);
    expect(line).toMatch(/cmd->WS p50\/p95\/max \d+\.\d\/\d+\.\d\/\d+\.\d ms \(n=2400/);
    expect(line).toMatch(/lost 0, seq gaps 0, connected 20\/20/);
    expect(line).toMatch(/hub RSS 210->220 MB, heap 30->36 MB \(29 after GC\)/);
    expect(line).toMatch(/loadavg 6\.10 6\.50 7\.30/);
    expect(line.endsWith('/x/reports/load-1.json')).toBe(true);
  });

  it('writes to reports/load-<UTC timestamp>.json at the repo root (git-ignored)', () => {
    const d = new Date('2026-12-23T16:18:08.123Z');
    expect(reportFileName(d)).toBe('load-20261223T161808Z.json');
    expect(reportPath(d)).toBe(path.join(REPO_ROOT, 'reports', 'load-20261223T161808Z.json'));
    expect(path.basename(REPO_ROOT)).not.toBe('harness');
  });
});
