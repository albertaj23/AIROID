/**
 * G10 load run (TST-002; NFR-PERF-01/02/03).
 *
 *   pnpm --filter @nexus/harness load [-- --duration 30 --rate 50 --clients 20 ...]
 *
 * 1. Starts the production hub (temp data dir, free port, generated admin, network guard and
 *    the in-hub probe preloaded), seeds simulated devices across every simulator profile.
 * 2. Opens 20 WS clients (half cookie + Origin, half Bearer), all subscribed to "all", and
 *    publishes a start marker every client must see.
 * 3. For a fixed duration, in parallel:
 *    - autocannon at about 50 rps on the REST mix (rest-mix.ts);
 *    - a probe that toggles dedicated probe lights at a fixed pace and records, per client, the
 *      time from just before the POST to the `device:updated` carrying the command's
 *      resultVersion.
 * 4. Publishes an end marker, waits (with a timeout) until every client has it, then measures:
 *    REST latency and errors, propagation, loss and seq gaps between the markers, hub memory,
 *    CPU and event-loop lag.
 * 5. Writes reports/load-<timestamp>.json, prints one summary line, exits 1 when a budget fails
 *    (2 when the run itself broke).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import autocannon from 'autocannon';
import {
  CommandRecord,
  CreateDeviceRequest,
  Device,
  DeviceListResponse,
  SESSION_COOKIE,
  SimulatorProfileList,
  User,
  type SimulatorProfile,
} from '@nexus/contracts';
import { HubClient, HubError, type Credentials } from '../client.js';
import { installNetGuard } from '../net-guard.js';
import {
  analyzeStreams,
  classifyWsErrors,
  propagationSamples,
  resultKey,
  updatedKey,
  windowKeys,
  type Keyed,
  type Probe,
} from './analysis.js';
import { closeFleet, openFleet, waitForAll, type FleetClient } from './fleet.js';
import { startLoadHub, type LoadHub } from './hub.js';
import { parseOptions } from './options.js';
import {
  buildReport,
  reportPath,
  summaryLine,
  type LoadConfig,
  type Measurements,
} from './report.js';
import {
  buildRequest,
  MIX,
  newCollector,
  recordLatency,
  recordResponse,
  writable,
  type MixDevice,
  type Route,
} from './rest-mix.js';
import { lagSummary, seededRng, summarize } from './stats.js';

const PROFILE_ORDER = ['light', 'plug', 'thermostat', 'sensor', 'speaker'];
/**
 * Sessions per style; logins are limited to 10/min per IP, so sockets share them. Each is another
 * account, with one web and one android session: an account may hold 10 live connections (F-2).
 */
const SESSIONS_PER_STYLE = 4;
/** Event-loop delay sampling resolution (ms), same as hub-probe.ts. */
const LAG_RESOLUTION_MS = 10;

const netGuard = installNetGuard();
const options = parseOptions(process.argv.slice(2));
const runId = randomBytes(4).toString('hex');
const startedAt = new Date();

const creds: Credentials = {
  username: 'load-admin',
  password: `load-${randomBytes(12).toString('base64url')}`,
};

let hub: LoadHub | undefined;
let fleet: FleetClient[] = [];
let exitCode: number;
try {
  exitCode = await main(options);
} catch (e) {
  console.error(
    `load: run FAILED to complete: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
  );
  if (hub) console.error(`--- hub output (tail) ---\n${hub.logTail(30)}`);
  exitCode = 2;
} finally {
  closeFleet(fleet);
  if (hub) await hub.dispose();
}
process.exit(exitCode);

async function main(cfg: LoadConfig): Promise<number> {
  const loadavgStart = os.loadavg();
  hub = await startLoadHub({ bootstrap: creds, seed: cfg.seed });
  const h = hub;

  // ---- sessions (web: cookie; android: Bearer) ----
  const web: HubClient[] = [];
  const android: HubClient[] = [];
  for (let i = 0; i < SESSIONS_PER_STYLE; i++) {
    const who = i === 0 ? creds : { ...creds, username: `${creds.username}-${i + 1}` };
    // Admins of the same network, so that every client sees every device.
    if (i > 0) await (android[0] as HubClient).post('/users', { ...who, role: 'admin' }, User);
    const w = new HubClient(h.url);
    await w.login(who, 'web');
    web.push(w);
    const a = new HubClient(h.url);
    await a.login(who, 'android');
    android.push(a);
  }
  const admin = android[0] as HubClient;
  const restWeb = web[0] as HubClient;

  // ---- seed devices across the simulator profiles ----
  const profiles = (await admin.get('/simulator/profiles', SimulatorProfileList)).items;
  const byName = new Map(profiles.map((p) => [p.profile, p]));
  const order = PROFILE_ORDER.filter((p) => byName.has(p));
  const create = async (name: string, p: SimulatorProfile, config: Record<string, number> = {}) => {
    const body = CreateDeviceRequest.parse({
      name,
      type: p.type,
      connection: 'simulator',
      capabilities: p.capabilities,
      metadata: { room: 'load-lab' },
      adapterConfig: { ...p.defaultConfig, ...config },
      initialState: p.defaultState,
    });
    return admin.post('/devices', body, Device);
  };
  const loadDevices: Device[] = [];
  for (let i = 0; i < cfg.devices; i++) {
    const p = byName.get(order[i % order.length] as string) as SimulatorProfile;
    loadDevices.push(await create(`Load ${p.profile} ${Math.floor(i / order.length) + 1}`, p));
  }
  const light = byName.get('light');
  const sensor = byName.get('sensor');
  if (!light || !sensor) throw new Error('simulator profiles "light" and "sensor" are required');
  const probeDevices: Device[] = [];
  for (let i = 0; i < cfg.probeDevices; i++)
    probeDevices.push(await create(`Load Probe ${i + 1}`, light));
  // The marker device never drifts (tickMs 0); only its name changes, at the two markers.
  const marker = await create('Load Marker', sensor, { tickMs: 0 });
  const allIds = [...loadDevices, ...probeDevices, marker].map((d) => d.id);
  await waitUntil(
    async () => {
      const list = await admin.get('/devices', DeviceListResponse);
      return allIds.every((id) => list.items.find((d) => d.id === id)?.status === 'online');
    },
    'every seeded device online',
    10_000,
  );

  // ---- baseline sample, then the realtime fleet ----
  // GC first, so start and endAfterGc both show retained memory and their delta is meaningful.
  const startSample = await h.sample({ gc: true, resetLag: true });
  const sampleT0 = performance.now();
  fleet = await openFleet(h.url, { web, android }, cfg.wsClients);
  const bootIds = new Set(fleet.map((c) => c.conn.received[0]?.bootId));
  if (bootIds.size !== 1)
    throw new Error(`clients saw different bootIds: ${[...bootIds].join(', ')}`);
  const bootId = [...bootIds][0] as string;

  const renameMarker = async (name: string) => {
    const d = await admin.patch(`/devices/${marker.id}`, { name }, Device);
    const isIt = (m: { type: string; data: unknown }) => {
      const dev = (m.data as { device?: { id?: string; rev?: number } }).device;
      return m.type === 'device:changed' && dev?.id === d.id && dev.rev === d.rev;
    };
    await waitForAll(fleet, isIt, `marker "${name}" (rev ${d.rev})`, 10_000);
    return isIt;
  };
  const isStart = await renameMarker('Load Marker start');

  // ---- load window ----
  const harnessLag = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  harnessLag.enable();
  const rng = seededRng(cfg.seed);
  const mixDevices: MixDevice[] = loadDevices.map((d) => ({
    id: d.id,
    capabilities: d.capabilities,
  }));
  const commandable = mixDevices.filter((d) => writable(d).length > 0);
  const cookie = restWeb.sessionCookie;
  if (!cookie || !admin.token) throw new Error('REST sessions missing');
  const ctx = {
    devices: mixDevices,
    commandable,
    auth: {
      bearer: admin.token,
      cookie: `${SESSION_COOKIE}=${cookie.value}`,
      origin: restWeb.origin,
    },
    rng,
    runId,
  };
  const collector = newCollector();
  let counter = 0;
  let transportErrors = 0;
  const requests: autocannon.Request[] = MIX.map((route) => ({
    setupRequest: (req: autocannon.Request) => {
      const r = buildRequest(route, counter++, ctx);
      const next: autocannon.Request = {
        ...req,
        method: r.method,
        path: r.path,
        headers: r.headers,
      };
      if (r.body !== undefined) next.body = r.body;
      else delete next.body;
      return next;
    },
    onResponse: (status: number, body: string, context: object) => {
      (context as { route?: Route }).route = route;
      recordResponse(collector, route, status, body);
    },
  }));

  let probesDone = false;
  const probes: Probe[] = [];
  const probeCommandIds: string[] = [];
  const probeLatencies: number[] = [];
  let probeErrors = 0;
  const probeErrorSamples: string[] = [];
  const probeLoop = (async () => {
    for (let i = 0; !probesDone; i++) {
      const started = performance.now();
      const dev = probeDevices[i % probeDevices.length] as Device;
      const sentAt = performance.now();
      try {
        const res = await admin.request('POST', `/devices/${dev.id}/commands`, {
          body: { type: 'toggle', capability: 'power', idempotencyKey: `probe-${runId}-${i}` },
          schema: CommandRecord,
        });
        probeLatencies.push(performance.now() - sentAt);
        const rec = res.data;
        if (res.status !== 200 || rec.status !== 'succeeded' || rec.resultVersion === undefined) {
          probeErrors++;
          if (probeErrorSamples.length < 5)
            probeErrorSamples.push(`probe ${res.status} status=${rec.status}`);
        } else {
          probes.push({ key: updatedKey(dev.id, rec.resultVersion), sentAt });
          probeCommandIds.push(rec.id);
        }
      } catch (e) {
        probeLatencies.push(performance.now() - sentAt);
        probeErrors++;
        if (probeErrorSamples.length < 5)
          probeErrorSamples.push(e instanceof HubError ? e.message : String(e));
      }
      // Pace: one probe per interval (a load generator's pace, not a synchronisation wait).
      const rest = cfg.probeIntervalMs - (performance.now() - started);
      if (rest > 0 && !probesDone) await new Promise((r) => setTimeout(r, rest));
    }
  })();

  const loadT0 = performance.now();
  const result = await new Promise<autocannon.Result>((resolve, reject) => {
    const inst = autocannon(
      {
        url: h.url,
        connections: cfg.connections,
        overallRate: cfg.targetRps,
        duration: cfg.durationS,
        timeout: 10,
        requests,
      },
      (err: unknown, res: autocannon.Result) => (err ? reject(err as Error) : resolve(res)),
    );
    inst.on('response', (client, statusCode, _bytes, responseTime) => {
      const iter = (client as unknown as { requestIterator?: { context?: { route?: Route } } })
        .requestIterator;
      const route = iter?.context?.route;
      if (route) recordLatency(collector, route, statusCode, responseTime);
    });
    inst.on('reqError', () => transportErrors++);
  });
  const loadS = (performance.now() - loadT0) / 1000;
  probesDone = true;
  await probeLoop;
  harnessLag.disable();

  // ---- end marker: every client has everything published before it ----
  const isEnd = await renameMarker('Load Marker end');
  const endSample = await h.sample();
  const loadWindowS = (performance.now() - sampleT0) / 1000;
  const endAfterGc = await h.sample({ gc: true });
  const loadavgEnd = os.loadavg();

  // ---- analysis ----
  const byRoute: Measurements['rest']['byRoute'] = {};
  const allLatencies: number[] = [];
  let non2xx = 0;
  let answered = 0;
  for (const [route, s] of collector.byRoute) {
    const statuses: Record<string, number> = {};
    for (const [code, n] of s.statuses) {
      statuses[String(code)] = n;
      if (code < 200 || code >= 300) non2xx += n;
    }
    answered += s.latencies.length;
    allLatencies.push(...s.latencies);
    byRoute[route] = { count: s.latencies.length, statuses, latencyMs: summarize(s.latencies) };
  }
  byRoute.probeCommand = {
    count: probeLatencies.length,
    statuses: {},
    latencyMs: summarize(probeLatencies),
  };
  allLatencies.push(...probeLatencies);

  const expectedKeys = [
    ...collector.commands.map((c) => resultKey(c.id)),
    ...probeCommandIds.map(resultKey),
    ...probes.map((p) => p.key),
  ];
  const windows = fleet.map((c) => windowKeys(c.conn.received as readonly Keyed[], isStart, isEnd));
  const missingWindow = windows.filter((w) => w === undefined).length;
  if (missingWindow) throw new Error(`${missingWindow} clients lack a marker window`);
  const streams = windows as string[][];
  const stream = analyzeStreams(streams, expectedKeys);
  const prop = propagationSamples(
    probes,
    fleet.map((c) => c.arrivals),
  );
  const wsErrors = fleet.flatMap((c) => c.conn.errors.map((e) => `${c.name}: ${e}`));
  const { seqGaps, protocolErrors } = classifyWsErrors(fleet.flatMap((c) => c.conn.errors));

  const m: Measurements = {
    rest: {
      requests: answered + probeLatencies.length,
      errors: non2xx + transportErrors + collector.commandFailures + probeErrors,
      achievedRps: answered / Math.max(result.duration || loadS, 0.001),
      targetRps: cfg.targetRps,
      latencyMs: summarize(allLatencies),
      non2xx,
      transportErrors,
      timeouts: result.timeouts,
      commandFailures: collector.commandFailures + probeErrors,
      byRoute,
      errorSamples: [...collector.errorSamples, ...probeErrorSamples],
    },
    propagation: {
      probes: probes.length,
      clients: fleet.length,
      expected: probes.length * fleet.length,
      missing: prop.missing,
      latencyMs: summarize(prop.samples),
    },
    ws: {
      clients: fleet.length,
      web: fleet.filter((c) => c.kind === 'web').length,
      android: fleet.filter((c) => c.kind === 'android').length,
      connectedAtEnd: fleet.filter((c) => c.conn.open).length,
      messagesReceived: fleet.reduce((n, c) => n + c.conn.received.length, 0),
      windowMessages: streams.reduce((n, s) => n + s.length, 0),
      referenceKeys: stream.reference,
      expectedFromRest: new Set(expectedKeys).size,
      lost: stream.lost,
      duplicates: stream.duplicates,
      orderMismatches: stream.orderMismatches,
      seqGaps,
      protocolErrors: protocolErrors + stream.duplicates,
      sampleErrors: wsErrors.slice(0, 10),
      sampleMissing: stream.sampleMissing,
    },
  };

  const hubViolations = h.netViolations().length;
  const ownViolations = netGuard.violations.length;
  const report = buildReport({
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    config: cfg,
    machine: {
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      node: process.version,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model ?? 'unknown',
      totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
      loadavgStart,
      loadavgEnd,
    },
    hub: {
      pid: h.pid,
      bootId,
      start: startSample,
      end: endSample,
      endAfterGc,
      loadWindowS,
      netViolations: hubViolations + ownViolations,
    },
    harnessLagMs: lagSummary(harnessLag, LAG_RESOLUTION_MS),
    m,
  });
  if (hubViolations + ownViolations > 0) {
    report.result = 'FAIL';
    report.checks.push({
      id: 'net.violations',
      requirement: 'NFR-REL-01',
      kind: 'validity',
      description: 'non-loopback network access (hub + load runner)',
      actual: hubViolations + ownViolations,
      op: '==',
      limit: 0,
      pass: false,
    });
  }

  const file = reportPath(startedAt);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  for (const c of report.checks)
    console.log(
      `${c.pass ? 'PASS' : 'FAIL'}  [${c.requirement}] ${c.description}: ${c.actual ?? 'n/a'} ${c.op} ${c.limit}`,
    );
  console.log(summaryLine(report, file));
  if (report.result === 'FAIL') console.error(`--- hub output (tail) ---\n${h.logTail(20)}`);
  return report.result === 'PASS' ? 0 : 1;
}

/** Re-checks `cond` until it holds, with a timeout (seeding only; the hub attaches async). */
async function waitUntil(cond: () => Promise<boolean>, what: string, timeoutMs: number) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}: not reached within ${timeoutMs} ms`);
}
