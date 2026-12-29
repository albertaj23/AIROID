/**
 * The WebSocket client fleet for the load run (TST-002): N realtime clients, alternating web
 * style (session cookie + matching Origin) and android style (Bearer), every one subscribed to
 * "all". Each one is a harness WsConnection, so every frame is contract-checked and seq/bootId
 * continuity is checked per connection (HAR-002).
 *
 * Each client also records when every `device:updated` arrived (performance.now), keyed by
 * device and version, for the propagation samples.
 */
import type { HubClient } from '../client.js';
import { WsConnection, wsHeaders } from '../ws.js';
import { messageKey } from './analysis.js';

export interface FleetClient {
  name: string;
  kind: 'web' | 'android';
  conn: WsConnection;
  /** device:updated key -> arrival time (performance.now). */
  arrivals: Map<string, number>;
}

/**
 * Opens `count` clients. Client i uses a web session when i is even and an android session when
 * i is odd, picking sessions round-robin, then waits (with timeouts) for hello and an active
 * subscription on every one.
 */
export async function openFleet(
  baseUrl: string,
  sessions: { web: readonly HubClient[]; android: readonly HubClient[] },
  count: number,
  timeoutMs = 5000,
): Promise<FleetClient[]> {
  const clients = await Promise.all(
    Array.from({ length: count }, async (_, i): Promise<FleetClient> => {
      const kind = i % 2 === 0 ? 'web' : 'android';
      const pool = sessions[kind];
      const session = pool[Math.floor(i / 2) % pool.length];
      if (!session) throw new Error(`no ${kind} session for client ${i}`);
      const name = `${kind}-${String(i).padStart(2, '0')}`;
      const conn = await WsConnection.open(baseUrl, wsHeaders(session), name, timeoutMs);
      const arrivals = new Map<string, number>();
      conn.onMessage((m) => {
        if (m.type !== 'device:updated') return;
        const k = messageKey(m.type, m.data);
        if (k !== undefined && !arrivals.has(k)) arrivals.set(k, m.at);
      });
      return { name, kind, conn, arrivals };
    }),
  );
  await Promise.all(
    clients.map(async (c) => {
      await c.conn.hello(timeoutMs);
      await c.conn.subscribe('all', timeoutMs);
    }),
  );
  return clients;
}

/**
 * Waits until every client received the broadcast message matching `pred` (a marker), with a
 * timeout. Messages on one connection arrive in order, so everything the hub published before
 * the marker has then arrived too.
 */
export async function waitForAll(
  clients: readonly FleetClient[],
  pred: (m: { type: string; data: unknown }) => boolean,
  what: string,
  timeoutMs = 5000,
): Promise<void> {
  await Promise.all(clients.map((c) => c.conn.waitFor(pred, what, timeoutMs)));
}

export function closeFleet(clients: readonly FleetClient[]): void {
  for (const c of clients) c.conn.close(1000);
}
