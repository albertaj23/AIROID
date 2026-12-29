/**
 * In-hub probe for the load suite (TST-002). Preloaded into the production hub with
 * `node --import harness/src/load/hub-probe.ts backend/dist/index.js` (type stripping; no
 * relative imports, so it loads without a TS loader). It changes nothing in the hub: it only
 * answers IPC requests from the harness with memory, CPU and event-loop delay figures.
 *
 * Request:  { type: 'nexus-load-probe', id, gc?, resetLag? }
 * Reply:    { type: 'nexus-load-probe', id, sample }
 *
 * Without an IPC channel (a normal start) it does nothing.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

const PROBE = 'nexus-load-probe';

interface ProbeRequest {
  type: typeof PROBE;
  id: number;
  /** Run a full GC first (needs --expose-gc) so heap figures show what is retained. */
  gc?: boolean;
  /** Reset the event-loop delay histogram after reading it. */
  resetLag?: boolean;
}

/** Sampling resolution (ms). The histogram records whole timer intervals, so it is subtracted. */
const RESOLUTION_MS = 10;

if (typeof process.send === 'function') {
  const lag = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  lag.enable();
  /** Histogram value (ns, interval incl. the resolution) -> lag in ms beyond the resolution. */
  const ms = (ns: number) => Math.max(0, ns / 1e6 - RESOLUTION_MS);
  process.on('message', (raw: unknown) => {
    const req = raw as Partial<ProbeRequest> | null;
    if (!req || req.type !== PROBE || typeof req.id !== 'number') return;
    const gc = (globalThis as { gc?: () => void }).gc;
    let gcRan = false;
    if (req.gc === true && typeof gc === 'function') {
      gc();
      gcRan = true;
    }
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const sample = {
      uptimeS: process.uptime(),
      gcRan,
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external,
      arrayBuffersBytes: mem.arrayBuffers,
      cpuUserUs: cpu.user,
      cpuSystemUs: cpu.system,
      eventLoopLagMs: {
        count: lag.count,
        min: ms(lag.min),
        mean: ms(lag.mean),
        p50: ms(lag.percentile(50)),
        p95: ms(lag.percentile(95)),
        p99: ms(lag.percentile(99)),
        max: ms(lag.max),
      },
    };
    if (req.resetLag) lag.reset();
    process.send?.({ type: PROBE, id: req.id, sample });
  });
  // The IPC channel must never keep the hub alive (a SIGTERM shutdown still exits).
  process.channel?.unref();
}
