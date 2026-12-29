/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backend = process.env.NEXUS_DEV_BACKEND ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  resolve: { conditions: ['source'] },
  server: {
    port: 5173,
    proxy: { '/api': { target: backend, changeOrigin: false, ws: true } },
  },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: true },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['tests/setup.ts', '../harness/src/net-guard.setup.ts'],
    retry: 0,
    // UI tests wait up to 5 s for elements (tests/setup.ts); under the gate's parallel, coverage-
    // instrumented run the heavier UI-002 screens need headroom above that ceiling.
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      exclude: ['src/main.tsx'],
      reporter: ['text-summary', 'json-summary'],
      // EXECUTION_PLAN §7.1 G4: web coverage floor.
      thresholds: { lines: 60, statements: 60, functions: 60, branches: 50 },
    },
  },
});
