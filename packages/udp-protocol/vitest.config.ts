import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'], externalConditions: ['source'] } },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    retry: 0,
    // Property tests share the machine with other gates.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text-summary', 'json-summary'],
      // Codec, crypto and handshake are security-critical: every branch is exercised.
      thresholds: { lines: 100, statements: 100, functions: 100, branches: 100 },
    },
  },
});
