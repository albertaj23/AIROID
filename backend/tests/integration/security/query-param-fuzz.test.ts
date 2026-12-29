/**
 * TST-003 query-string and path-parameter fuzzing (NFR-SEC-03), fixed seed:
 *  - every route with a query schema: the schema's own keys with hostile values, repeated keys
 *    (arrays), unknown and prototype keys → 400 VALIDATION_FAILED envelope when the schema rejects
 *    the parsed query, 200 matching the contract when it accepts it; never 500;
 *  - every route with path parameters: ids of the wrong kind, hostile and malformed encodings,
 *    traversal → a contract status (400/404 for the probes), envelope on errors, never 500, and
 *    nothing changes.
 */
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ROUTER_REFUSED_PARAMS,
  envelopeProblems,
  fuzzParams,
  paramValues,
  queryCases,
  queryString,
  validBodies,
} from '../../../../harness/src/security/fuzz.js';
import {
  allowedStatuses,
  concretePath,
  describeRoute,
  paramRoutes,
  pathParamNames,
  queryRoutes,
} from '../../../../harness/src/security/routes.js';
import {
  createFixtures,
  fingerprint,
  freshIp,
  startSecurityHub,
  type Fixtures,
  type SecurityHub,
} from './setup.js';

const RUNS = 150;
const TIMEOUT_MS = 120_000;

let hub: SecurityHub;
let token: string;
let fx: Fixtures;

beforeAll(async () => {
  hub = await startSecurityHub();
  token = await hub.login('android');
  fx = await createFixtures(hub, token);
});
afterAll(() => hub.close());

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

describe('query string fuzzing (NFR-SEC-03)', () => {
  for (const r of queryRoutes()) {
    it(
      `[NFR-SEC-03] ${describeRoute(r)}: fuzzed queries → 400 envelope or 200 contract body, never 500`,
      async () => {
        const seen = new Set<number>();
        const ok = r.redirect ? 302 : 200;
        await fc.assert(
          fc.asyncProperty(queryCases(r), async (q) => {
            const qs = queryString(q);
            const res = await hub.inject({
              method: 'GET',
              url: `${concretePath(r, fx.byKind)}?${qs}`,
              headers: { authorization: `Bearer ${token}` },
              remoteAddress: freshIp(), // the Google routes are rate limited per IP
            });
            seen.add(res.statusCode);
            const body = parseJson(res.body);
            const valid = r.query!.safeParse(q).success;
            const problems: string[] = [];
            if (valid) {
              if (res.statusCode !== ok) problems.push(`valid query got ${res.statusCode}`);
              else if (!r.redirect && !r.responses[ok]!.safeParse(body).success)
                problems.push('200 body violates the contract');
            } else if (res.statusCode !== 400) {
              problems.push(`invalid query got ${res.statusCode}`);
            } else problems.push(...envelopeProblems(400, body, 'VALIDATION_FAILED'));
            if (problems.length)
              throw new Error(
                `?${qs.slice(0, 300)}\n${problems.join('\n')}\n${res.body.slice(0, 300)}`,
              );
          }),
          fuzzParams(RUNS),
        );
        expect([...seen].sort()).toEqual([ok, 400]);
      },
      TIMEOUT_MS,
    );
  }
});

describe('path parameter fuzzing (NFR-SEC-03)', () => {
  for (const r of paramRoutes()) {
    it(
      `[NFR-SEC-03] ${describeRoute(r)}: fuzzed path params → 400/404 envelope, never 500, nothing changes`,
      async () => {
        const body = r.body ? JSON.stringify(validBodies(r, fx.byPrefix)[0]) : undefined;
        const before = await fingerprint(hub, token);
        await fc.assert(
          fc.asyncProperty(paramValues, async (value) => {
            const ids = Object.fromEntries(pathParamNames(r).map((n) => [n, value]));
            const url = concretePath(r, ids);
            const res = await hub.inject({
              method: r.method,
              url,
              headers: {
                authorization: `Bearer ${token}`,
                ...(body ? { 'content-type': 'application/json' } : {}),
              },
              ...(body ? { payload: body } : {}),
            });
            const problems: string[] = [];
            if (!allowedStatuses(r).has(res.statusCode) || res.statusCode < 400)
              problems.push(`status ${res.statusCode}`);
            else problems.push(...envelopeProblems(res.statusCode, parseJson(res.body)));
            if (problems.length)
              throw new Error(
                `${r.method} ${url.slice(0, 300)}\n${problems.join('\n')}\n${res.body.slice(0, 300)}`,
              );
          }),
          fuzzParams(RUNS),
        );
        expect(await fingerprint(hub, token)).toBe(before);
      },
      TIMEOUT_MS,
    );
  }
});

describe('router-level refusals (NFR-SEC-03)', () => {
  it('[NFR-SEC-03] malformed percent-encoding and over-long params are refused (4xx), never 500', async () => {
    for (const r of paramRoutes())
      for (const value of ROUTER_REFUSED_PARAMS) {
        const url = concretePath(r, Object.fromEntries(pathParamNames(r).map((n) => [n, value])));
        const res = await hub.inject({
          method: r.method,
          url,
          headers: { authorization: `Bearer ${token}` },
        });
        expect([400, 414], `${r.method} ${url}`).toContain(res.statusCode);
      }
  });

  // FINDING TST-003-F3 (low): Fastify's router answers these before any hook runs, with its own
  // body ({"error":"Bad Request","code":"FST_ERR_BAD_URL",…}, 400; FST_ERR_MAX_PARAM_LENGTH, 414),
  // not the contract ErrorResponse, and even without a session. Clients that switch on
  // error.code break. Fix: Fastify `frameworkErrors` option in createHttpServer mapping both to
  // { error: { code: 'VALIDATION_FAILED', … } } (keep 414 or use 400).
  it('[NFR-SEC-03][TST-003-F3] router refusals carry the contract ErrorResponse envelope', async () => {
    const problems: string[] = [];
    for (const r of paramRoutes())
      for (const value of ROUTER_REFUSED_PARAMS) {
        const url = concretePath(r, Object.fromEntries(pathParamNames(r).map((n) => [n, value])));
        const res = await hub.inject({
          method: r.method,
          url,
          headers: { authorization: `Bearer ${token}` },
        });
        problems.push(
          ...envelopeProblems(res.statusCode, parseJson(res.body), 'VALIDATION_FAILED'),
        );
      }
    expect(problems).toEqual([]);
  });
});
