/**
 * Helpers for the sign-up and access-code suites (contract 2.3.0): the real composition root on a
 * temp SQLite file with a FakeClock, so limits and expiry are driven by the test.
 */
import { randomBytes } from 'node:crypto';
import {
  API_PREFIX,
  CreateNetworkResponse,
  IssuedHubCode,
  IssuedJoinCode,
  LoginResponse,
} from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import type { NexusConfig } from '../../../src/server/config.js';
import { freshIp, startSecurityHub, type SecurityHub } from './setup.js';

export const START = '2026-12-28T10:00:00.000Z';
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Res {
  status: number;
  // Responses of many shapes; each test asserts the fields it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
  headers: Record<string, unknown>;
}

export interface CodesHub {
  hub: SecurityHub;
  clock: FakeClock;
  owner: string;
  call(
    token: string | undefined,
    method: string,
    url: string,
    body?: unknown,
    opts?: { ip?: string; headers?: Record<string, string> },
  ): Promise<Res>;
  /** A new account through POST /auth/signup: its token and user id. */
  signUp(name: string): Promise<{ token: string; id: string; password: string }>;
  hubCode(): Promise<string>;
  /** A network made by the hub owner, with its first join code. */
  network(name: string): Promise<{ id: string; code: string }>;
  joinCode(networkId: string, body?: { maxUses?: number; expiresInDays?: number }): Promise<string>;
  usesLeft(networkId: string): Promise<number | undefined>;
  close(): Promise<void>;
}

export async function startCodesHub(config: Partial<NexusConfig> = {}): Promise<CodesHub> {
  const clock = new FakeClock(START);
  const hub = await startSecurityHub({ clock, config });
  const owner = await hub.login('android');
  const call: CodesHub['call'] = async (token, method, url, body, opts = {}) => {
    const res = await hub.inject({
      method: method as 'GET',
      url: `${API_PREFIX}${url}`,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...opts.headers },
      remoteAddress: opts.ip ?? freshIp(),
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    let parsed: unknown;
    try {
      parsed = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      parsed = undefined;
    }
    return { status: res.statusCode, body: parsed, text: res.body, headers: res.headers };
  };
  const ok = async (token: string, method: string, url: string, body: unknown, status: number) => {
    const res = await call(token, method, url, body);
    if (res.status !== status) throw new Error(`${method} ${url} -> ${res.status} ${res.text}`);
    return res.body as unknown;
  };
  const joinCode: CodesHub['joinCode'] = async (networkId, body = {}) =>
    IssuedJoinCode.parse(await ok(owner, 'POST', `/networks/${networkId}/join-code`, body, 201))
      .code;
  return {
    hub,
    clock,
    owner,
    call,
    signUp: async (name) => {
      const password = randomBytes(12).toString('base64url');
      const res = await call(undefined, 'POST', '/auth/signup', {
        username: name,
        password,
        clientType: 'android',
      });
      if (res.status !== 200) throw new Error(`signup ${name} -> ${res.status} ${res.text}`);
      const login = LoginResponse.parse(res.body);
      return { token: login.token!, id: login.user.id, password };
    },
    hubCode: async () =>
      IssuedHubCode.parse(await ok(owner, 'POST', '/hub/codes', undefined, 201)).code,
    network: async (name) => {
      const made = CreateNetworkResponse.parse(await ok(owner, 'POST', '/networks', { name }, 201));
      return { id: made.network.id, code: made.joinCode!.code };
    },
    joinCode,
    usesLeft: async (networkId) => {
      const body = (await ok(owner, 'GET', `/networks/${networkId}/join-code`, undefined, 200)) as {
        joinCode?: { usesLeft: number };
      };
      return body.joinCode?.usesLeft;
    },
    close: () => hub.close(),
  };
}
