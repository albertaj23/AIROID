import { IdempotencyKey } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../src/api/client';
import { ApiError } from '../../src/api/errors';
import { connectLink, isLoopbackUrl } from '../../src/lib/connectLink';
import {
  IDEMPOTENCY_KEY_PATTERN,
  isRetryableCommandError,
  newIdempotencyKey,
} from '../../src/lib/idempotency';

describe('idempotency keys (CCR-REV-001)', () => {
  it('[FR-CMD-01] uses crypto.randomUUID when available; keys are valid and unique', () => {
    const keys = new Set(Array.from({ length: 200 }, () => newIdempotencyKey()));
    expect(keys.size).toBe(200);
    for (const k of keys) {
      expect(k).toMatch(IDEMPOTENCY_KEY_PATTERN);
      expect(IdempotencyKey.safeParse(k).success).toBe(true);
    }
    expect(newIdempotencyKey({ randomUUID: () => 'u-1', getRandomValues: (a) => a })).toBe(
      'web-u-1',
    );
  });

  it('[FR-CMD-01] falls back to getRandomValues outside a secure context (plain http on a LAN IP)', () => {
    let byte = 250;
    const key = newIdempotencyKey({
      getRandomValues: (a) => {
        a.forEach((_, i) => (a[i] = byte++ % 256));
        return a;
      },
    });
    expect(key).toMatch(/^web-[A-Za-z0-9_-]{22}$/);
    expect(IdempotencyKey.safeParse(key).success).toBe(true);
  });

  it('[NFR-REL-02] only "maybe delivered" failures are retried with the same key', () => {
    expect(isRetryableCommandError(new ApiError(0, 'NETWORK_ERROR', 'x'))).toBe(true);
    expect(isRetryableCommandError(new ApiError(0, 'TIMEOUT', 'x'))).toBe(true);
    expect(isRetryableCommandError(new ApiError(503, 'INTERNAL', 'x'))).toBe(true);
    expect(isRetryableCommandError(new ApiError(409, 'CONFLICT', 'x'))).toBe(false);
    expect(isRetryableCommandError(new ApiError(422, 'CAPABILITY_READ_ONLY', 'x'))).toBe(false);
    expect(isRetryableCommandError(new ApiError(500, 'INTERNAL', 'x'))).toBe(false);
    expect(isRetryableCommandError(new Error('x'))).toBe(false);
  });
});

describe('API client timeout (WEB-006)', () => {
  const never: typeof fetch = () => new Promise<Response>(() => {});

  it('[NFR-REL-02] executeCommand gives up with TIMEOUT after commandTimeoutMs', async () => {
    const api = createApiClient({ fetch: never, commandTimeoutMs: 20 });
    await expect(
      api.executeCommand('dev_01JF8Z3W5Q9V2K7M4N6P8R0001', {
        type: 'toggle',
        capability: 'power',
        idempotencyKey: 'web-abcdefgh',
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT', status: 0 });
  });

  it('[FR-UI-03] a caller abort is still an AbortError, not a timeout', async () => {
    const aborting: typeof fetch = (_u, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        ),
      );
    const api = createApiClient({ fetch: aborting });
    const ac = new AbortController();
    const p = api.call('getHealth', { signal: ac.signal, timeoutMs: 10_000 });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('connect link (WEB-006)', () => {
  it('[FR-UI-07] nexus://connect carries only the URL-encoded hub URL', () => {
    expect(connectLink('http://10.0.0.5:3000')).toBe(
      'nexus://connect?url=http%3A%2F%2F10.0.0.5%3A3000',
    );
    const url = new URL(connectLink('http://10.0.0.5:3000'));
    expect([...url.searchParams.keys()]).toEqual(['url']);
    expect(url.searchParams.get('url')).toBe('http://10.0.0.5:3000');
  });

  it('[FR-UI-07] recognises loopback URLs a phone cannot use', () => {
    for (const u of [
      'http://127.0.0.1:3000',
      'http://127.1.2.3',
      'http://localhost:3000',
      'http://hub.localhost',
      'http://[::1]:3000',
    ]) {
      expect(isLoopbackUrl(u)).toBe(true);
    }
    for (const u of ['http://192.168.1.20:3000', 'http://10.0.0.5', 'not a url']) {
      expect(isLoopbackUrl(u)).toBe(false);
    }
  });
});
