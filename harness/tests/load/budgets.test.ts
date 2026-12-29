import '../../src/net-guard.setup.js';
import { describe, expect, it } from 'vitest';
import {
  allPass,
  checkBudgets,
  MIN_RATE_FRACTION,
  SRS_BUDGETS,
  type BudgetInput,
} from '../../src/load/budgets.js';
import { summarize, type Summary } from '../../src/load/stats.js';

const lat = (p50: number, p95: number, p99: number, max = p99, count = 100): Summary => ({
  count,
  min: 0,
  mean: p50,
  p50,
  p95,
  p99,
  max,
});

function healthy(): BudgetInput {
  return {
    rest: { requests: 1500, errors: 0, achievedRps: 50, targetRps: 50, latencyMs: lat(5, 60, 200) },
    propagation: { expected: 2400, latencyMs: lat(55, 90, 110, 130, 2400) },
    ws: { clients: 20, connectedAtEnd: 20, lost: 0, seqGaps: 0, protocolErrors: 0 },
  };
}

const failing = (i: BudgetInput) =>
  checkBudgets(i)
    .filter((c) => !c.pass)
    .map((c) => c.id);

describe('load budgets (SRS §5.1)', () => {
  it('[NFR-PERF-01][NFR-PERF-02][NFR-PERF-03] uses the SRS numbers: 500 ms REST, 1 s propagation', () => {
    expect(SRS_BUDGETS).toEqual({ restMs: 500, propagationMs: 1000 });
    const checks = checkBudgets(healthy());
    expect(allPass(checks)).toBe(true);
    expect(checks.map((c) => c.requirement)).toEqual(
      expect.arrayContaining(['NFR-PERF-01', 'NFR-PERF-02', 'NFR-PERF-03', 'validity']),
    );
    for (const c of checks)
      expect(c.kind).toBe(c.requirement === 'validity' ? 'validity' : 'budget');
  });

  it('[NFR-PERF-01] REST p99 at exactly 500 ms passes, above fails; the max alone never fails', () => {
    const i = healthy();
    i.rest.latencyMs = lat(5, 60, 500, 2000);
    expect(failing(i)).toEqual([]);
    i.rest.latencyMs = lat(5, 60, 500.01);
    expect(failing(i)).toEqual(['rest.p99']);
  });

  it('[NFR-PERF-01] any failed request fails the run', () => {
    const i = healthy();
    i.rest.errors = 1;
    expect(failing(i)).toEqual(['rest.errors']);
  });

  it('[NFR-PERF-02] propagation p95 at 1000 ms passes, above fails; lost messages fail', () => {
    const i = healthy();
    i.propagation.latencyMs = lat(100, 1000, 3000, 4000, 2400);
    expect(failing(i)).toEqual([]);
    i.propagation.latencyMs = lat(100, 1000.5, 3000, 4000, 2400);
    expect(failing(i)).toEqual(['propagation.p95']);
    const j = healthy();
    j.ws.lost = 3;
    expect(failing(j)).toEqual(['ws.lost']);
  });

  it('[NFR-PERF-03] seq gaps, protocol errors and dropped clients each fail', () => {
    const a = healthy();
    a.ws.seqGaps = 1;
    expect(failing(a)).toEqual(['ws.seqGaps']);
    const b = healthy();
    b.ws.protocolErrors = 2;
    expect(failing(b)).toEqual(['ws.protocolErrors']);
    const c = healthy();
    c.ws.connectedAtEnd = 19;
    expect(failing(c)).toEqual(['ws.connectedAtEnd']);
  });

  it('[NFR-PERF-01][NFR-PERF-02] an unmeasured metric (no samples) fails with actual null', () => {
    const i = healthy();
    i.rest.latencyMs = summarize([]);
    i.propagation.latencyMs = summarize([]);
    const checks = checkBudgets(i);
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId['rest.p99']).toMatchObject({ pass: false, actual: null });
    expect(byId['propagation.p95']).toMatchObject({ pass: false, actual: null });
    expect(byId['propagation.samples']?.pass).toBe(false);
  });

  it('validity: a rate below 90% of the target, or missing samples, fails the run', () => {
    const i = healthy();
    i.rest.achievedRps = 50 * MIN_RATE_FRACTION;
    expect(failing(i)).toEqual([]);
    i.rest.achievedRps = 50 * MIN_RATE_FRACTION - 0.1;
    expect(failing(i)).toEqual(['rest.rate']);
    const j = healthy();
    j.propagation.latencyMs = lat(55, 90, 110, 130, 2399);
    expect(failing(j)).toEqual(['propagation.samples']);
    const k = healthy();
    k.propagation.expected = 0;
    k.propagation.latencyMs = lat(55, 90, 110, 130, 0);
    expect(failing(k)).toEqual(['propagation.samples']);
    expect(allPass([])).toBe(false);
  });
});
