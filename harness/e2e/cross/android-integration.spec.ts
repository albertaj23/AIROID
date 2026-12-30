/**
 * QA-002, G9: the whole Android `:core:integrationTest` suite, one hub per class. The suite can't
 * share a hub (10 logins a minute per address, and some classes need a fresh or specially
 * configured one), so each class gets its own, with production rate limits untouched.
 *
 * A new `*IT.java` class is picked up by itself and gets the default hub (bootstrap admin); give
 * it an entry in `SETUPS` if it needs more. CrossClientIT (driven by the other cross specs) and
 * HubRestartIT (driven by tests/chaos/android-restart.chaos.ts, G10) are not run here.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { gradleTail, REPO_ROOT, runGradle } from '../../src/cross.js';
import { freePort } from '../../src/ports.js';
import { startHub, type HubProcess } from '../../src/server.js';

const DRIVEN_ELSEWHERE = new Set(['CrossClientIT', 'HubRestartIT']);
const SUITE = path.join(REPO_ROOT, 'android/core/src/integrationTest/java/com/nexus/core/it');
const classes = fs
  .readdirSync(SUITE)
  .filter((f) => f.endsWith('IT.java'))
  .map((f) => f.slice(0, -'.java'.length))
  .filter((c) => !DRIVEN_ELSEWHERE.has(c))
  .sort();

interface Prepared {
  hub: HubProcess;
  /** `-P` properties besides nexusUrl. */
  props: Record<string, string>;
}

const admin = () => ({ username: 'it-admin', password: `it-${randomBytes(12).toString('hex')}` });

async function withAdmin(env: Record<string, string> = {}): Promise<Prepared> {
  const who = admin();
  const hub = await startHub({ bootstrap: who, seed: 9, env });
  return { hub, props: { nexusUser: who.username, nexusPassword: who.password } };
}

const SETUPS: Record<string, () => Promise<Prepared>> = {
  /** A fresh hub: the test does first-run setup with the code the hub printed. */
  AccountsIT: async () => {
    const hub = await startHub({ seed: 9 });
    await expect.poll(() => setupCode(hub.logs()), { message: 'setup code' }).toBeTruthy();
    return { hub, props: { nexusSetupCode: setupCode(hub.logs())! } };
  },
  InvitationsIT: async () => {
    const oidcPort = String(await freePort());
    const prepared = await withAdmin({
      NEXUS_ENV: 'test',
      NEXUS_MAIL_TRANSPORT: 'file',
      NEXUS_OIDC_TEST_ISSUER: `http://127.0.0.1:${oidcPort}`,
      NEXUS_GOOGLE_CLIENT_ID: 'test-client.apps.example',
    });
    Object.assign(prepared.props, {
      nexusDataDir: prepared.hub.dataDir,
      nexusOidcPort: oidcPort,
    });
    return prepared;
  },
  AccessIT: () => withAdmin({ NEXUS_UDP_PORT: '0' }),
  /** Sends its mail to files, so sign-up asks for an address and links can be read. */
  AccountPagesIT: async () => {
    const prepared = await withAdmin({ NEXUS_ENV: 'test', NEXUS_MAIL_TRANSPORT: 'file' });
    prepared.props.nexusDataDir = prepared.hub.dataDir;
    return prepared;
  },
};

const setupCode = (logs: string) => /^\s+([0-9A-Z]{5}-[0-9A-Z]{5})$/m.exec(logs)?.[1];

test('[AC-7] the Android integration suite was found', () => {
  expect(classes).toContain('NexusIT');
});

for (const name of classes) {
  // eslint-disable-next-line no-empty-pattern -- Playwright needs a destructured first argument
  test(`[AC-7] Android ${name} passes against its own hub`, async ({}, testInfo) => {
    test.setTimeout(300_000);
    const { hub, props } = await (SETUPS[name] ?? (() => withAdmin()))();
    try {
      const gradle = runGradle([
        '--console=plain',
        ':core:integrationTest',
        '--tests',
        `com.nexus.core.it.${name}`,
        `-PnexusUrl=${hub.url}`,
        ...Object.entries(props).map(([k, v]) => `-P${k}=${v}`),
      ]);
      const result = await gradle.done;
      await testInfo.attach('gradle-output.txt', {
        body: gradle.output(),
        contentType: 'text/plain',
      });
      await testInfo.attach('hub-log.txt', { body: hub.logTail(300), contentType: 'text/plain' });
      expect(result.code, gradleTail(gradle.output())).toBe(0);
      // Without a URL or a property every test is skipped and Gradle still exits 0.
      expect(gradle.output(), 'tests ran').toMatch(new RegExp(`${name} > .* PASSED`));
      expect(gradle.output(), 'nothing skipped').not.toMatch(new RegExp(`${name} > .* SKIPPED`));
    } finally {
      await hub.dispose();
    }
  });
}
