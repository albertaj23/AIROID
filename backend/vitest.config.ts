import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'], externalConditions: ['source'] } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    retry: 0,
    // Parallel agents and full gates share this machine; real-socket/argon2 tests passed alone but hit
    // the 5 s default under load (STABILITY_LOG, Waves 5D–6). Same budget as web/vite.config.ts.
    testTimeout: 15_000,
    // HAR-002: any non-loopback connection fails the test (NFR-REL-01, offline operation).
    setupFiles: ['../harness/src/net-guard.setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      exclude: ['src/index.ts', 'src/cli/**', '**/*.md'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: { lines: 80, statements: 80 },
    },
  },
});
