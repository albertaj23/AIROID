import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'], externalConditions: ['source'] } },
  // testTimeout: same 15 s budget as backend/web; real-socket sweeps hit 5 s under parallel load.
  test: {
    include: ['tests/**/*.test.ts'],
    retry: 0,
    testTimeout: 15_000,
    setupFiles: ['src/net-guard.setup.ts'],
  },
});
