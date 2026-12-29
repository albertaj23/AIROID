/**
 * Playwright globalSetup (HAR-001 scaffolding for G8/WEB-006): starts the production build with
 * the same settings as the smoke test (startHub: free loopback port, temp data dir, bootstrap
 * admin with a generated password, seeded simulator) and hands the details to the specs through
 * the environment, which Playwright passes on to its workers:
 *   NEXUS_E2E_URL, NEXUS_E2E_USER, NEXUS_E2E_PASSWORD, NEXUS_E2E_DATA_DIR.
 * The returned function is the teardown: it stops the hub and removes the data dir.
 *
 * TST-001 restart hook: a loopback control server (src/chaos/hub-control.ts) lets a spec stop,
 * kill, start or restart this hub on the same port and data dir, through `controlHub(...)`:
 *   NEXUS_E2E_CONTROL_URL, NEXUS_E2E_CONTROL_TOKEN.
 */
import { randomBytes } from 'node:crypto';
import { startHub } from './server.js';
import { CONTROL_TOKEN_ENV, CONTROL_URL_ENV, startHubControl } from './chaos/hub-control.js';

export default async function globalSetup(): Promise<() => Promise<void>> {
  const username = process.env.NEXUS_E2E_USER ?? 'e2e-admin';
  // Generated per run: never a real secret.
  const password = process.env.NEXUS_E2E_PASSWORD ?? `e2e-${randomBytes(12).toString('base64url')}`;
  const hub = await startHub({
    bootstrap: { username, password },
    seed: Number(process.env.NEXUS_SIM_SEED ?? 7),
  });
  process.env.NEXUS_E2E_URL = hub.url;
  process.env.NEXUS_E2E_USER = username;
  process.env.NEXUS_E2E_PASSWORD = password;
  process.env.NEXUS_E2E_DATA_DIR = hub.dataDir;
  const control = await startHubControl(hub);
  process.env[CONTROL_URL_ENV] = control.url;
  process.env[CONTROL_TOKEN_ENV] = control.token;
  return async () => {
    await control.close();
    if (process.env.NEXUS_E2E_KEEP_LOGS === '1') console.log(hub.logTail(200));
    await hub.dispose();
  };
}
