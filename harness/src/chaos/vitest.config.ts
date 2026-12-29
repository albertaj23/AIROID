/**
 * Vitest config for the TST-001 chaos suite (G10): real production hubs (`backend/dist`), so it
 * is not part of the G4 unit run. Run from harness/:
 *   pnpm exec vitest run --config src/chaos/vitest.config.ts
 * Files run one at a time (each starts its own hubs; timing assertions want a quiet machine).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const harnessDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export default defineConfig({
  root: harnessDir,
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'], externalConditions: ['source'] } },
  test: {
    include: ['tests/chaos/**/*.chaos.ts'],
    retry: 0,
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    globalSetup: ['src/chaos/global-setup.ts'],
    setupFiles: ['src/net-guard.setup.ts'],
  },
});
