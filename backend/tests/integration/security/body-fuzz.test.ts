/**
 * TST-003 request-body fuzzing (NFR-SEC-03, ADR-0007 strict bodies), one property per contract
 * route with a body, fixed seed (FUZZ_SEED):
 *  - bodies the contract schema rejects (wrong types, extra keys incl. __proto__/constructor,
 *    missing keys, deep nesting, NaN/Infinity/-0 spellings, garbage JSON) → 400 VALIDATION_FAILED
 *    with the ErrorResponse envelope, and the hub's state is unchanged;
 *  - bodies it accepts (unicode, max lengths, huge-but-legal values) → a status the contract lists
 *    for the route, never 500; 4xx answers carry the envelope, 2xx answers match the schema.
 */
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorResponse, type RouteDef } from '@nexus/contracts';
import {
  bodyAnswerProblems,
  bodyCases,
  bodyIsValid,
  envelopeProblems,
  fuzzParams,
  invalidFixtureBodies,
  validBodies,
} from '../../../../harness/src/security/fuzz.js';
import {
  bodyRoutes,
  concretePath,
  describeRoute,
} from '../../../../harness/src/security/routes.js';
import {
  createFixtures,
  fingerprint,
  freshIp,
  quiet,
  startSecurityHub,
  type Fixtures,
  type SecurityHub,
} from './setup.js';

const RUNS = 200;
const TIMEOUT_MS = 120_000;

let hub: SecurityHub;
let token: string;
let fx: Fixtures;
const outcomes = new Map<string, Map<string, number>>();

beforeAll(async () => {
  hub = await startSecurityHub();
  token = await hub.login('android');
  fx = await createFixtures(hub, token);
});
afterAll(async () => {
  await hub.close();
  // NEXUS_FUZZ_STATS=1 prints how the cases split across the oracle (to tune the generators).
  if (process.env.NEXUS_FUZZ_STATS === '1')
    for (const [op, seen] of outcomes) console.warn(op, JSON.stringify([...seen].sort()));
});

const send = (r: RouteDef, text: string, contentType = 'application/json') =>
  hub.inject({
    method: r.method,
    url: concretePath(r, fx.byKind),
    headers: { authorization: `Bearer ${token}`, 'content-type': contentType },
    payload: text,
    remoteAddress: freshIp(), // login is rate limited per IP
  });

describe('request body fuzzing (NFR-SEC-03)', () => {
  for (const r of bodyRoutes()) {
    it(
      `[NFR-SEC-03] ${describeRoute(r)}: fuzzed bodies → 400 envelope and no state change, never 500`,
      async () => {
        const bases = validBodies(r, fx.byPrefix);
        const seen = new Map<string, number>();
        outcomes.set(r.operationId, seen);
        await fc.assert(
          fc.asyncProperty(bodyCases(bases, invalidFixtureBodies(r)), async (c) => {
            const valid = bodyIsValid(r, c.text);
            // A command a previous valid case submitted may still be finishing (1 ms simulator);
            // compare quiet states only.
            if (!valid) await quiet(hub, token);
            const before = valid ? undefined : await fingerprint(hub, token);
            const res = await send(r, c.text);
            const key = `${valid ? 'valid' : 'invalid'} ${res.statusCode}`;
            seen.set(key, (seen.get(key) ?? 0) + 1);
            const problems = bodyAnswerProblems(r, valid, res.statusCode, res.body);
            if (!valid) {
              const after = await fingerprint(hub, token);
              if (after !== before) problems.push('state changed after a rejected body');
            }
            if (problems.length)
              throw new Error(`${c.how}\nbody: ${c.text.slice(0, 300)}\n${problems.join('\n')}`);
          }),
          fuzzParams(RUNS),
        );
        // The generators must reach both sides of the oracle, or the property proves little.
        const keys = [...seen.keys()];
        expect(
          keys.some((k) => k.startsWith('invalid')),
          JSON.stringify([...seen]),
        ).toBe(true);
        expect(
          keys.some((k) => k.startsWith('valid')),
          JSON.stringify([...seen]),
        ).toBe(true);
      },
      TIMEOUT_MS,
    );
  }

  it('[NFR-SEC-03] non-JSON content types are refused on every body route (no form CSRF, no state change)', async () => {
    const before = await fingerprint(hub, token);
    for (const r of bodyRoutes()) {
      const text = JSON.stringify(validBodies(r, fx.byPrefix)[0]);
      for (const ct of [
        'text/plain',
        'text/plain; charset=utf-8',
        'application/x-www-form-urlencoded',
        'multipart/form-data; boundary=x',
        'application/xml',
        'application/octet-stream',
      ]) {
        const res = await send(r, text, ct);
        expect(res.statusCode, `${describeRoute(r)} ${ct}: ${res.body}`).toBe(400);
        expect(envelopeProblems(400, res.json(), 'VALIDATION_FAILED')).toEqual([]);
      }
    }
    expect(await fingerprint(hub, token)).toBe(before);
  });

  it('[NFR-SEC-03] a missing body on a body route → 400 envelope', async () => {
    for (const r of bodyRoutes()) {
      const res = await hub.inject({
        method: r.method,
        url: concretePath(r, fx.byKind),
        headers: { authorization: `Bearer ${token}` },
        remoteAddress: freshIp(),
      });
      expect(res.statusCode, `${describeRoute(r)}: ${res.body}`).toBe(400);
      expect(ErrorResponse.safeParse(res.json()).success).toBe(true);
    }
  });

  it('[NFR-SEC-03] no prototype pollution reached the server process', () => {
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
  });
});
