/**
 * Contract 2.4.0 routes and fields that are declared but not built yet: each answers CONFLICT
 * "not available" and changes nothing. A card that builds one removes it from this file.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, ROUTES } from '@nexus/contracts';
import { validBodies } from '../../../../harness/src/security/fuzz.js';
import { concretePath } from '../../../../harness/src/security/routes.js';
import { HOME_NETWORK_ID } from '../../../src/core/repositories.js';
import { fingerprint, freshIp, startSecurityHub, type SecurityHub } from './setup.js';

const PENDING = ['listBridges', 'createBridge', 'revokeBridge'];

let hub: SecurityHub;
let token: string;
beforeAll(async () => {
  hub = await startSecurityHub();
  token = await hub.login('android');
});
afterAll(() => hub.close());

const call = (method: string, url: string, payload?: object) =>
  hub.inject({
    method: method as 'POST',
    url,
    headers: { authorization: `Bearer ${token}` },
    remoteAddress: freshIp(),
    ...(payload ? { payload } : {}),
  });
const NOT_AVAILABLE = { code: 'CONFLICT', message: 'This is not available on this hub yet' };

describe('declared, not built (2.4.0)', () => {
  it('[NFR-SEC-01] every pending route answers 409 and changes nothing', async () => {
    const before = await fingerprint(hub, token);
    for (const op of PENDING) {
      const r = ROUTES.find((x) => x.operationId === op)!;
      const res = await call(
        r.method,
        concretePath(r, { network: HOME_NETWORK_ID }),
        r.body ? (validBodies(r)[0] as object) : undefined,
      );
      expect(res.statusCode, `${op}: ${res.body}`).toBe(409);
      expect(res.json().error, op).toMatchObject(NOT_AVAILABLE);
    }
    expect(await fingerprint(hub, token)).toBe(before);
  });

  it('[ADR-0020] the activity switches are refused, never silently ignored', async () => {
    const me = (await call('GET', `${API_PREFIX}/auth/me`)).json().user.id as string;
    const net = `${API_PREFIX}/networks/${HOME_NETWORK_ID}`;
    for (const [url, body] of [
      [net, { activityAccess: 'admins' }],
      [`${net}/members/${me}`, { canSeeActivity: false }],
    ] as const) {
      const res = await call('PATCH', url, body);
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error).toMatchObject(NOT_AVAILABLE);
    }
    const mine = (await call('GET', `${API_PREFIX}/networks`)).json().items[0];
    expect(mine).toMatchObject({ activityAccess: 'members', canSeeActivity: true });
  });
});
