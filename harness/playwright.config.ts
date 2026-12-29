/**
 * Playwright for G8 (E2E web on the production build) and G9 (cross-client).
 *  - project `chromium` (G8): every spec except e2e/cross/** (WEB-006 owns e2e/web/**). The hub
 *    is started once per run by src/e2e-setup.ts with the smoke test's settings; specs read
 *    NEXUS_E2E_URL / _USER / _PASSWORD from the environment.
 *  - project `cross` (G9, HAR-002): e2e/cross/** only. Each spec starts its own hub and runs the
 *    Android `:core:integrationTest` (Gradle) next to the browser, so its timeout is long.
 *    Run: `playwright test --project=cross`.
 *
 * Browsers are never downloaded: the installed Google Chrome is used (see `projects`).
 */
import { defineConfig, devices } from '@playwright/test';

const browser = {
  ...devices['Desktop Chrome'],
  ...(process.env.PLAYWRIGHT_CHANNEL === ''
    ? {}
    : { channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' }),
};

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './src/e2e-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [['list'], ['html', { outputFolder: '../reports/playwright', open: 'never' }]],
  outputDir: '../reports/playwright-results',
  use: {
    // Set by globalSetup; workers inherit it.
    ...(process.env.NEXUS_E2E_URL ? { baseURL: process.env.NEXUS_E2E_URL } : {}),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Uses the installed Google Chrome (temporary profile), so no browser download is needed.
  // PLAYWRIGHT_CHANNEL='' falls back to Playwright's bundled Chromium if that is installed.
  projects: [
    {
      name: 'chromium',
      testIgnore: 'cross/**',
      use: browser,
    },
    {
      name: 'cross',
      testMatch: 'cross/**/*.spec.ts',
      // Gradle (cold compile + JVM start) plus the browser steps; the spec sets its own limit.
      timeout: 300_000,
      use: browser,
    },
  ],
});
