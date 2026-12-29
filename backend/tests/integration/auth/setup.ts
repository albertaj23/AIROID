/** Shared setup for auth integration tests: the auth module plus a protected probe scope. */
import { randomBytes } from 'node:crypto';
import type { FastifyRequest, LightMyRequestResponse } from 'fastify';
import type { Repositories } from '../../../src/core/repositories.js';
import { createAuthModule, type AuthModule } from '../../../src/modules/auth/index.js';
import { buildTestApp } from '../../helpers/test-app.js';

export const USERNAME = 'admin';
export const LOGIN = '/api/v1/auth/login';
export const ME = '/api/v1/auth/me';
export const LOGOUT = '/api/v1/auth/logout';
export const PROBE = '/api/v1/test/probe';

/** A fresh password per test run (AGENT_GUIDELINES §2: no credentials in code). */
export const newPassword = () => randomBytes(12).toString('base64url');

export async function setupAuth(opts: { repos?: Repositories; password?: string } = {}) {
  const password = opts.password ?? newPassword();
  let auth!: AuthModule;
  const t = await buildTestApp(
    (deps) => {
      auth = createAuthModule(deps, {
        env: { NEXUS_BOOTSTRAP_USER: USERNAME, NEXUS_BOOTSTRAP_PASSWORD: password },
      });
      return {
        ...auth,
        // What the composition root does: a protected scope with requireAuth + module routes.
        routes: async (app) => {
          await app.register(async (scope) => {
            scope.addHook('onRequest', auth.requireAuth);
            await auth.routes!(scope);
            const probe = async (req: FastifyRequest) => ({
              via: req.auth?.via,
              username: req.auth?.user.username,
              sessionId: req.auth?.session.id,
            });
            scope.get(PROBE, probe);
            scope.post(PROBE, probe);
            scope.delete(PROBE, probe);
          });
        },
      };
    },
    opts.repos ? { repos: opts.repos } : {},
  );
  const login = (clientType: 'web' | 'android', pw = password, username = USERNAME) =>
    t.inject({ method: 'POST', url: LOGIN, payload: { username, password: pw, clientType } });
  const webToken = async () => cookieValue(await login('web'));
  const androidToken = async () => (await login('android')).json().token as string;
  return { t, auth, password, login, webToken, androidToken };
}

export function cookieValue(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'nexus_session');
  if (!c) throw new Error(`no session cookie (status ${res.statusCode})`);
  return c.value;
}
