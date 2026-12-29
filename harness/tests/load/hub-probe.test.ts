import '../../src/net-guard.setup.js';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HUB_PROBE_MODULE, type HubSample } from '../../src/load/hub.js';

/** A stand-in process with the probe preloaded exactly as the hub gets it (no hub build needed). */
function startProbed(script: string) {
  return spawn(
    process.execPath,
    ['--expose-gc', '--import', pathToFileURL(HUB_PROBE_MODULE).href, '-e', script],
    { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] },
  );
}

function ask(
  child: ReturnType<typeof startProbed>,
  req: { id: number; gc?: boolean; resetLag?: boolean },
) {
  return new Promise<HubSample>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('probe did not answer within 5 s')), 5000);
    const onMsg = (m: { type?: string; id?: number; sample?: HubSample }) => {
      if (m.type !== 'nexus-load-probe' || m.id !== req.id || !m.sample) return;
      clearTimeout(timer);
      child.off('message', onMsg);
      resolve(m.sample);
    };
    child.on('message', onMsg);
    child.send({ type: 'nexus-load-probe', ...req });
  });
}

describe('in-hub probe', () => {
  it('[NFR-PERF-03] answers memory, CPU and event-loop lag over IPC; GC on request', async () => {
    const child = startProbed('setInterval(() => {}, 1000)');
    try {
      const a = await ask(child, { id: 1, resetLag: true });
      expect(a.rssBytes).toBeGreaterThan(0);
      expect(a.heapUsedBytes).toBeGreaterThan(0);
      expect(a.cpuUserUs).toBeGreaterThan(0);
      expect(a.gcRan).toBe(false);
      expect(Object.keys(a.eventLoopLagMs).sort()).toEqual(
        ['count', 'max', 'mean', 'min', 'p50', 'p95', 'p99'].sort(),
      );
      const b = await ask(child, { id: 2, gc: true });
      expect(b.gcRan).toBe(true);
      // Unknown messages are ignored; the next request still gets its own answer.
      child.send({ type: 'something-else', id: 3 });
      const c = await ask(child, { id: 4 });
      expect(c.uptimeS).toBeGreaterThanOrEqual(b.uptimeS);
    } finally {
      child.kill('SIGTERM');
    }
  });

  it('[NFR-REL-02] the IPC channel does not keep the process alive', async () => {
    const child = startProbed('setTimeout(() => {}, 50)');
    const code = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('process did not exit on its own within 5 s'));
      }, 5000);
      child.once('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    expect(code).toBe(0);
  });
});
