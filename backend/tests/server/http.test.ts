import { describe, expect, it } from 'vitest';
import { ErrorResponse, type Device } from '@nexus/contracts';
import { NexusError } from '../../src/core/errors.js';
import { createAccess } from '../../src/modules/access/index.js';
import type { ModuleDeps, NexusModule } from '../../src/server/deps.js';
import { route } from '../../src/server/http.js';
import { buildTestApp } from '../helpers/test-app.js';

const DEV = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001';

/** A throwaway module exercising the shared HTTP foundation. */
const probe = ({ repos }: ModuleDeps): NexusModule => ({
  name: 'probe',
  routes: (scope) => {
    route(scope, 'getDevice', async (req) => {
      const { id } = req.params as { id: string };
      if (id === DEV) throw new NexusError('NOT_FOUND', 'Device not found', { deviceId: id });
      return { id } as unknown as Device; // violates the response contract on purpose
    });
    route(
      scope,
      'createGroup',
      async (_req, reply) => {
        reply.code(201);
        return {
          id: 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001',
          name: 'G',
          deviceIds: [],
          createdAt: '2026-12-23T10:00:00.000Z',
          updatedAt: '2026-12-23T10:00:00.000Z',
          extra: 'stripped',
        };
      },
      { access: createAccess(repos) },
    ); // a managed route needs it
    route(scope, 'login', async () => ({}), {
      config: { rateLimit: { max: 2, timeWindow: 60_000 } },
    });
  },
});

describe('shared HTTP foundation', async () => {
  const t = await buildTestApp(probe);

  it('[FR-CMD-07] NexusError → contract error body with status and request id', async () => {
    const res = await t.inject({ method: 'GET', url: `/api/v1/devices/${DEV}` });
    expect(res.statusCode).toBe(404);
    const body = ErrorResponse.parse(res.json());
    expect(body.error).toMatchObject({ code: 'NOT_FOUND', details: { deviceId: DEV } });
    expect(body.error.requestId).toMatch(/^req-/);
  });

  it('[NFR-SEC-03] invalid params → 400 VALIDATION_FAILED with issues', async () => {
    const res = await t.inject({ method: 'GET', url: '/api/v1/devices/not-an-id' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
    expect(res.json().error.details.issues[0].path).toContain('params');
  });

  it('[NFR-SEC-03] invalid body and unknown keys → 400', async () => {
    const bad = await t.inject({ method: 'POST', url: '/api/v1/groups', payload: { name: '' } });
    expect(bad.statusCode).toBe(400);
    const extra = await t.inject({
      method: 'POST',
      url: '/api/v1/groups',
      payload: { name: 'G', admin: true },
    });
    expect(extra.statusCode).toBe(400);
    const notJson = await t.inject({
      method: 'POST',
      url: '/api/v1/groups',
      payload: 'x',
      headers: { 'content-type': 'text/plain' },
    });
    expect(notJson.statusCode).toBe(400);
    expect(notJson.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('responses are checked against the contract: violations become 500, extra keys are stripped', async () => {
    const res = await t.inject({
      method: 'GET',
      url: '/api/v1/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0002',
    });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL');
    const ok = await t.inject({ method: 'POST', url: '/api/v1/groups', payload: { name: 'G' } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().extra).toBeUndefined();
  });

  it('unknown API routes → JSON 404', async () => {
    const res = await t.inject({ method: 'GET', url: '/api/v1/nope?x=1' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'No route GET /api/v1/nope',
    });
  });

  it('[FR-AUTH-01] opt-in rate limit → 429 RATE_LIMITED', async () => {
    const login = () =>
      t.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'a', password: 'b', clientType: 'web' },
      });
    await login();
    await login();
    const third = await login();
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('RATE_LIMITED');
  });
});
