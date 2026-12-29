/**
 * The load target of WAVE8_PLAN §9 on a hosted hub (QA-004): 20 people, 100 simulated devices and
 * 40 live connections for a minute, then 60 sign-ins at once while they stay connected.
 *
 *   pnpm --filter @nexus/harness exec tsx --conditions=source src/load/hosted.ts [seconds]
 *
 * The hub is the built one, spoken to as the host's proxy would (Host, Origin, X-Real-IP).
 * Memory is the hub process's RSS on this machine, sampled twice a second; Linux will differ.
 */
import http from 'node:http';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { startLoadHub } from './hub.js';
import { summarize } from './stats.js';

const HOST = 'hub.example.test';
const ORIGIN = `https://${HOST}`;
const PEOPLE = 20;
const DEVICES = 100;
const SECONDS = Number(process.argv[2] ?? 60);
const LIMIT_MB = 512;
const secret = () => `pw-${randomBytes(12).toString('base64url')}`;
const code = randomBytes(5).toString('hex');

const hub = await startLoadHub({
  bootstrap: { username: '', password: '' },
  seed: 4242,
  urlHost: 'localhost',
  env: {
    NEXUS_HOSTED: '1',
    NEXUS_PUBLIC_URL: ORIGIN,
    NEXUS_SETUP_CODE: code,
    NEXUS_SECRET_KEY: randomBytes(32).toString('base64url'),
    NEXUS_MAIL_TRANSPORT: 'none',
  },
});
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
let ip = 0;
const latencies: number[] = [];
let errors = 0;
const errorSamples: string[] = [];

function call(
  method: string,
  path: string,
  token?: string,
  body?: object,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ status: number; body: any; ms: number }> {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: hub.port,
        agent,
        method,
        path: `/api/v1${path}`,
        headers: {
          host: HOST,
          'x-real-ip': `10.9.${(++ip >> 8) & 255}.${ip & 255}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += String(d)));
        res.on('end', () =>
          resolve({
            status: res.statusCode!,
            body: text ? JSON.parse(text) : undefined,
            ms: performance.now() - started,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
async function must(method: string, path: string, token?: string, body?: object) {
  const res = await call(method, path, token, body);
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res)}`);
  return res.body;
}

let peak = 0;
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
let sampling = true;
const sampler = (async () => {
  while (sampling) {
    peak = Math.max(peak, (await hub.sample()).rssBytes);
    await new Promise((r) => setTimeout(r, 500));
  }
})();

const sockets: WebSocket[] = [];
let closed = 0;
let messages = 0;
try {
  const ownerPassword = secret();
  const owner = (
    await must('POST', '/auth/setup', undefined, {
      username: 'owner',
      password: ownerPassword,
      clientType: 'android',
      setupCode: code,
    })
  ).token as string;
  const home = (await must('GET', '/networks', owner)).items[0].id as string;
  const people = [{ username: 'owner', password: ownerPassword, token: owner }];
  for (let i = 1; i < PEOPLE; i++) {
    const username = `person${i}`;
    const password = secret();
    await must('POST', '/users', owner, {
      username,
      password,
      role: 'member',
      email: `${username}@example.test`,
      networkId: home,
    });
    const login = await must('POST', '/auth/login', undefined, {
      username,
      password,
      clientType: 'android',
    });
    people.push({ username, password, token: login.token });
  }
  const light = (await must('GET', '/simulator/profiles', owner)).items.find(
    (p: { profile: string }) => p.profile === 'light',
  );
  const devices: string[] = [];
  for (let i = 0; i < DEVICES; i++)
    devices.push(
      (
        await must('POST', '/devices', owner, {
          name: `Load light ${i + 1}`,
          type: light.type,
          connection: 'simulator',
          capabilities: light.capabilities,
          adapterConfig: light.defaultConfig,
          initialState: light.defaultState,
        })
      ).id,
    );
  // Members see devices through device groups, which "Everyone" is granted as they are made.
  for (let g = 0; g < 5; g++)
    await must('POST', '/groups', owner, {
      name: `Room ${g + 1}`,
      deviceIds: devices.slice(g * 20, g * 20 + 20),
    });
  const seen = (await must('GET', '/devices', people[1]!.token)).items.length;

  const openSocket = (token: string) =>
    new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/api/v1/ws`, {
        headers: { host: HOST, authorization: `Bearer ${token}` },
      });
      ws.once('error', reject);
      ws.once('message', () => {
        ws.send(JSON.stringify({ type: 'client:subscribe', data: { scope: 'all' } }));
        ws.on('message', () => messages++);
        ws.on('close', () => closed++);
        resolve(ws);
      });
    });
  for (const p of people) sockets.push(await openSocket(p.token), await openSocket(p.token));

  latencies.length = 0;
  const end = performance.now() + SECONDS * 1000;
  let n = 0;
  await Promise.all(
    people.map(async (p) => {
      while (performance.now() < end) {
        const turn = n++;
        const device = devices[turn % devices.length]!;
        const res =
          turn % 4 === 0
            ? await call('POST', `/devices/${device}/commands`, owner, {
                type: 'toggle',
                capability: 'power',
                idempotencyKey: `load-turn-${turn}`,
              })
            : await call('GET', ['/devices', '/auth/me', '/events?limit=50'][turn % 3]!, p.token);
        latencies.push(res.ms);
        if (res.status >= 300) {
          errors++;
          if (errorSamples.length < 5) errorSamples.push(`${res.status} ${res.body?.error?.code}`);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }),
  );
  const steadyPeak = peak;
  const burst = await Promise.all(
    Array.from({ length: 60 }, (_, i) => {
      const p = people[i % people.length]!;
      return call('POST', '/auth/login', undefined, {
        username: p.username,
        password: p.password,
        clientType: 'android',
      });
    }),
  );
  const rest = summarize(latencies);
  console.log(
    JSON.stringify(
      {
        machine: `${os.platform()} ${os.arch()}, node ${process.version}`,
        seconds: SECONDS,
        people: people.length,
        devices: devices.length,
        devicesSeenByAMember: seen,
        liveConnections: sockets.length,
        closedDuringRun: closed,
        messagesReceived: messages,
        requests: latencies.length,
        errors,
        errorSamples,
        restMs: rest,
        peakRssMB: mb(steadyPeak),
        burst: {
          signIns: burst.length,
          ok: burst.filter((r) => r.status === 200).length,
          slowestMs: Math.round(Math.max(...burst.map((r) => r.ms))),
          peakRssMB: mb(peak),
        },
        netViolations: hub.netViolations().length,
      },
      null,
      2,
    ),
  );
  process.exitCode = errors === 0 && mb(peak) < LIMIT_MB ? 0 : 1;
} finally {
  sampling = false;
  await sampler;
  for (const s of sockets) s.terminate();
  agent.destroy();
  await hub.dispose();
}
