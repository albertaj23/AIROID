import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { defaultHandlers, record, requests } from './handlers';

export const server = setupServer(...defaultHandlers());
server.events.on('request:start', ({ request }) => {
  void record(request);
});

/** Call at the top of a test file that talks to the mocked API. */
export function installMockApi(): void {
  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
  beforeEach(() => {
    requests.length = 0;
  });
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());
}

/** fetch for the app under test: resolves the app's relative /api URLs against jsdom's origin. */
export const testFetch: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? new URL(input, window.location.origin) : input;
  const { signal: _signal, ...rest } = init ?? {};
  return globalThis.fetch(url, rest);
};
