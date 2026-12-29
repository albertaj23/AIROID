/**
 * G9 cross-client helpers (HAR-002; AC7, EXECUTION_PLAN §7.1): runs the Android `:core`
 * integration test `CrossClientIT` (built by AND-003) against a hub the harness started.
 *
 * Protocol shared with AND-003 (`CrossClientIT`):
 *   ./gradlew :core:integrationTest --tests '*CrossClientIT*'
 *     -PnexusUrl=<hub url> -PnexusUser=<user> -PnexusPassword=<password> -PnexusCrossDevice=<id>
 *   The device is a simulated light with power false. The Java test logs in (Bearer), waits until
 *   its DeviceStore shows power true (set from the browser), then sets power false and exits 0.
 *
 * The command runs through bash with `scripts/env.sh` sourced (JDK 17, ANDROID_HOME) in its own
 * process group, so a timeout kills Gradle and its test JVM together.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface CrossParams {
  url: string;
  username: string;
  password: string;
  deviceId: string;
  /** Kill Gradle after this long. Default 240 s (a cold Gradle compile is slow). */
  timeoutMs?: number;
  /** Test filter; default '*CrossClientIT*'. */
  tests?: string;
}

export interface GradleRun {
  /** Settles when the process exits (never rejects). */
  done: Promise<{ code: number | null; signal: NodeJS.Signals | null; timedOut: boolean }>;
  /** stdout + stderr so far. */
  output(): string;
  /** True once the process exited. */
  exited(): boolean;
  kill(): void;
}

/** The Gradle arguments for the cross-client run (exported for the notes and unit test). */
export function crossGradleArgs(p: CrossParams): string[] {
  return [
    '--console=plain',
    ':core:integrationTest',
    '--tests',
    p.tests ?? '*CrossClientIT*',
    `-PnexusUrl=${p.url}`,
    `-PnexusUser=${p.username}`,
    `-PnexusPassword=${p.password}`,
    `-PnexusCrossDevice=${p.deviceId}`,
  ];
}

export function runCrossClientIT(p: CrossParams): GradleRun {
  return runGradle(crossGradleArgs(p), p.timeoutMs);
}

/** `./gradlew <args>` in android/, with scripts/env.sh sourced and `env` added. */
export function runGradle(
  args: string[],
  timeoutMs = 240_000,
  env: Record<string, string> = {},
): GradleRun {
  const gradlew = path.join(REPO_ROOT, 'android', 'gradlew');
  if (!fs.existsSync(gradlew)) throw new Error(`${gradlew} missing`);
  const script =
    'source "$NEXUS_ROOT_DIR/scripts/env.sh" && cd "$NEXUS_ROOT_DIR/android" && ' +
    'JAVA_HOME="${JAVA17_HOME:-$JAVA_HOME}" exec ./gradlew "$@"';
  const child = spawn('bash', ['-c', script, 'bash', ...args], {
    env: { ...process.env, ...env, NEXUS_ROOT_DIR: REPO_ROOT },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let out = '';
  let isDone = false;
  let timedOut = false;
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const killGroup = (sig: NodeJS.Signals) => {
    if (isDone || child.pid === undefined) return;
    try {
      process.kill(-child.pid, sig);
    } catch {
      // already gone
    }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup('SIGTERM');
    setTimeout(() => killGroup('SIGKILL'), 5_000).unref();
  }, timeoutMs);
  const onExit = () => killGroup('SIGKILL');
  process.once('exit', onExit);
  const done = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    timedOut: boolean;
  }>((resolve) => {
    child.on('error', (e) => {
      out += `\nspawn error: ${e.message}`;
    });
    child.on('close', (code, signal) => {
      isDone = true;
      clearTimeout(timer);
      process.removeListener('exit', onExit);
      resolve({ code, signal, timedOut });
    });
  });
  return {
    done,
    output: () => out,
    exited: () => isDone,
    kill: () => killGroup('SIGTERM'),
  };
}

/** The last `n` lines of Gradle output, for failure messages. */
export function gradleTail(text: string, n = 60): string {
  return text.trimEnd().split('\n').slice(-n).join('\n');
}
