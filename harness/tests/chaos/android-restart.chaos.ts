/**
 * TST-001: Android `:core` against a real hub restart (new bootId, 1001 shutdown). The harness
 * side of `HubRestartIT` (android/core/src/integrationTest/.../HubRestartIT.java), the same
 * pattern as the G9 cross runner: both sides talk only through the hub's state.
 *
 * Protocol:
 *   1. harness: hub (temp dir, free port, generated admin, guard on) + a simulated light; runs
 *      `./gradlew :core:integrationTest --tests '*HubRestartIT*' -PnexusUrl -PnexusUser
 *      -PnexusPassword -PnexusCrossDevice=<light>` with NEXUS_IT_RESTART_DRIVER=1;
 *   2. Java: ONLINE, light in its store, then `set brightness=11` (READY);
 *   3. harness: on brightness 11 (observer socket) → restart by SIGTERM (server:status
 *      shutting_down, close 1001) on the same port/data dir → `set brightness=77`;
 *   4. Java: back ONLINE on a new bootId, cache dropped, store at the hub's state (77); one more
 *      command arrives as an event; exits 0.
 * The harness then checks Gradle's exit code, that the test really ran (not skipped), and that
 * the hub restarted exactly once.
 */
import { DeviceState } from '@nexus/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gradleTail, runCrossClientIT, type GradleRun } from '../../src/cross.js';
import { command, createLight, startChaosHub, type ChaosHub } from '../../src/chaos/fixtures.js';
import { WsConnection, wsHeaders, type Received } from '../../src/ws.js';

const GRADLE_TIMEOUT_MS = Number(process.env.NEXUS_CROSS_TIMEOUT_MS ?? 240_000);
const READY = 11;
const AFTER_RESTART = 77;

let base: ChaosHub;
let gradle: GradleRun | undefined;
let observer: WsConnection | undefined;

beforeAll(async () => {
  base = await startChaosHub();
});

afterAll(async () => {
  observer?.close();
  gradle?.kill();
  await gradle?.done;
  expect(base?.hub.netViolations() ?? []).toEqual([]);
  await base?.hub.dispose();
});

const brightnessOf = (m: Received, id: string) => {
  if (m.type !== 'device:updated') return undefined;
  const s = (m.data as { state: DeviceState }).state;
  return s.deviceId === id ? s.reported.brightness : undefined;
};

describe('chaos: Android against a real hub restart (TST-001)', () => {
  it(
    '[FR-RT-03][FR-RT-04][NFR-REL-02] Android RealtimeClient reconnects after a 1001 shutdown and resyncs on the new bootId',
    { timeout: GRADLE_TIMEOUT_MS + 60_000 },
    async () => {
      const light = await createLight(base.api, 'Android Restart Light');
      observer = await WsConnection.open(base.hub.url, wsHeaders(base.api), 'observer');
      const bootBefore = (await observer.hello()).bootId;
      await observer.subscribe('all');

      // Only this spawn sees the flag (spawn copies the environment).
      process.env.NEXUS_IT_RESTART_DRIVER = '1';
      try {
        gradle = runCrossClientIT({
          url: base.hub.url,
          username: base.creds.username,
          password: base.creds.password,
          deviceId: light.id,
          tests: '*HubRestartIT*',
          timeoutMs: GRADLE_TIMEOUT_MS,
        });
      } finally {
        delete process.env.NEXUS_IT_RESTART_DRIVER;
      }
      const g = gradle;
      const gradleExit = g.done.then((r) => {
        if (r.code !== 0)
          throw new Error(
            `Gradle HubRestartIT exited ${r.code ?? r.signal}${r.timedOut ? ' (timed out)' : ''}\n${gradleTail(g.output())}`,
          );
        return r;
      });
      gradleExit.catch(() => undefined);

      // READY from Android, or an early Gradle failure.
      await Promise.race([
        observer.waitFor(
          (m) => brightnessOf(m, light.id) === READY,
          'READY (brightness 11)',
          GRADLE_TIMEOUT_MS,
        ),
        gradleExit.then(() => {
          throw new Error(`Gradle exited before READY\n${gradleTail(g.output())}`);
        }),
      ]);

      // Restart: SIGTERM → shutting_down + 1001, then the same port and data dir.
      await base.hub.restart();
      const closed = await observer.closed;
      expect(closed.code).toBe(1001);
      expect(observer.received.at(-1)).toMatchObject({ type: 'server:status' });
      expect((observer.received.at(-1)!.data as { status: string }).status).toBe('shutting_down');
      expect(base.hub.starts()).toBe(2);

      const after = await command(base.api, light.id, {
        type: 'set',
        capability: 'brightness',
        value: AFTER_RESTART,
      });
      expect(after.data.status).toBe('succeeded');

      const r = await gradleExit;
      expect(r.code).toBe(0);
      const out = g.output();
      expect(out, 'HubRestartIT ran (not skipped)').toMatch(/HubRestartIT > .* PASSED/);
      expect(out).not.toMatch(/SKIPPED/);

      // The hub side: a new bootId, and the Java client's last command (12) landed after 77.
      const observer2 = await WsConnection.open(base.hub.url, wsHeaders(base.api), 'observer#2');
      try {
        expect((await observer2.hello()).bootId).not.toBe(bootBefore);
      } finally {
        observer2.close();
      }
      const state = await base.api.get(`/devices/${light.id}/state`, DeviceState);
      expect(state.reported.brightness).toBe(12);
    },
  );
});
