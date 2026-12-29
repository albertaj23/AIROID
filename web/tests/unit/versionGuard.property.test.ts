import type { ConnectionStatus, Device, DeviceState } from '@nexus/contracts';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DeviceStore } from '../../src/store/deviceStore';
import { LIGHT_ID, lightDevice, stateAt } from '../mocks/factories';

/** One versioned change in a device's true history (ADR-0004: state and status share `version`). */
type Change =
  | { kind: 'state'; version: number; brightness: number }
  | { kind: 'status'; version: number; status: ConnectionStatus };

interface Truth {
  version: number;
  brightness: number;
  status: ConnectionStatus;
}

/** Replays history to get the true device at each version 0..N. */
function truthTable(changes: Change[]): Truth[] {
  const out: Truth[] = [{ version: 0, brightness: 0, status: 'online' }];
  for (const c of changes) {
    const prev = out.at(-1)!;
    out.push(
      c.kind === 'state'
        ? { ...prev, version: c.version, brightness: c.brightness }
        : { ...prev, version: c.version, status: c.status },
    );
  }
  return out;
}

function snapshotDevice(t: Truth): Device {
  return lightDevice({
    status: t.status,
    state: stateAt(LIGHT_ID, t.version, { power: true, brightness: t.brightness }),
  });
}

function stateOf(t: Truth): DeviceState {
  return stateAt(LIGHT_ID, t.version, { power: true, brightness: t.brightness });
}

type Delivery = { via: 'snapshot'; version: number } | { via: 'event'; version: number };

const historyArb = fc
  .array(
    fc.oneof(
      fc.record({
        kind: fc.constant('state' as const),
        brightness: fc.integer({ min: 0, max: 100 }),
      }),
      fc.record({
        kind: fc.constant('status' as const),
        status: fc.constantFrom<ConnectionStatus>('online', 'offline', 'unknown'),
      }),
    ),
    { minLength: 1, maxLength: 12 },
  )
  .map((xs) => xs.map((x, i) => ({ ...x, version: i + 1 }) as Change));

function apply(store: DeviceStore, d: Delivery, changes: Change[], truth: Truth[]): void {
  if (d.via === 'snapshot') {
    const token = store.beginSnapshot();
    store.applySnapshot(token, [snapshotDevice(truth[d.version]!)]);
    return;
  }
  const c = changes[d.version - 1]!;
  if (c.kind === 'state') store.applyState(stateOf(truth[d.version]!));
  else store.applyStatus(LIGHT_ID, c.status, c.version);
}

function seeded(): DeviceStore {
  const store = new DeviceStore();
  store.applySnapshot(store.beginSnapshot(), [snapshotDevice(truthTable([])[0]!)]);
  return store;
}

describe('version guard (FR-RT-05, ADR-0004)', () => {
  it('[FR-RT-05] any interleaving or duplication of state/status events and snapshots ends at the highest version', async () => {
    await fc.assert(
      fc.property(
        historyArb,
        fc.array(fc.tuple(fc.boolean(), fc.nat()), { minLength: 1, maxLength: 40 }),
        (changes, picks) => {
          const truth = truthTable(changes);
          const n = changes.length;
          const deliveries: Delivery[] = picks.map(([snap, k]) => ({
            via: snap ? 'snapshot' : 'event',
            version: (k % n) + 1,
          }));
          const store = seeded();
          let prev = store.versionOf(LIGHT_ID)!;
          for (const d of deliveries) {
            apply(store, d, changes, truth);
            const v = store.versionOf(LIGHT_ID)!;
            expect(v).toBeGreaterThanOrEqual(prev); // never goes backwards
            prev = v;
          }
          const max = Math.max(...deliveries.map((d) => d.version));
          expect(store.versionOf(LIGHT_ID)).toBe(max);
          // Each held value is the one from the newest delivery that carried it.
          const carries = (d: Delivery, what: 'state' | 'status') =>
            d.via === 'snapshot' || changes[d.version - 1]!.kind === what;
          const newestWith = (what: 'state' | 'status') =>
            Math.max(0, ...deliveries.filter((d) => carries(d, what)).map((d) => d.version));
          const dev = store.getSnapshot().byId[LIGHT_ID]!;
          expect(dev.state?.reported.brightness).toBe(truth[newestWith('state')]!.brightness);
          expect(dev.status).toBe(truth[newestWith('status')]!.status);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('[FR-RT-04] subscribe-then-snapshot: an ordered stream plus a snapshot anywhere (with duplicates) converges to the true latest state', async () => {
    await fc.assert(
      fc.property(
        historyArb,
        fc.nat(),
        fc.nat(),
        fc.nat(),
        fc.array(fc.nat(), { maxLength: 6 }),
        (changes, subRaw, snapRaw, posRaw, dupRaw) => {
          const truth = truthTable(changes);
          const n = changes.length;
          const subscribedAt = subRaw % (n + 1); // events after this version arrive over WS
          const snapshotAt = subscribedAt + (snapRaw % (n - subscribedAt + 1)); // taken after subscribing
          const stream: Delivery[] = [];
          for (let v = subscribedAt + 1; v <= n; v++) stream.push({ via: 'event', version: v });
          // Duplicates of already-sent events can show up again later (e.g. retransmit).
          for (const r of dupRaw) {
            if (stream.length === 0) break;
            const at = r % stream.length;
            stream.splice(at + 1, 0, stream[at]!);
          }
          stream.splice(posRaw % (stream.length + 1), 0, { via: 'snapshot', version: snapshotAt });

          const store = seeded();
          for (const d of stream) apply(store, d, changes, truth);
          const t = truth[n]!;
          const dev = store.getSnapshot().byId[LIGHT_ID]!;
          expect(store.versionOf(LIGHT_ID)).toBe(n);
          expect(dev.status).toBe(t.status);
          expect(dev.state?.reported.brightness).toBe(t.brightness);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('[FR-RT-05] metadata keeps the highest rev regardless of order or duplicates', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 1, maxLength: 30 }),
        (revs) => {
          const store = new DeviceStore();
          for (const rev of revs) store.upsertDevice(lightDevice({ rev, name: `Light r${rev}` }));
          const max = Math.max(...revs);
          const dev = store.getSnapshot().byId[LIGHT_ID]!;
          expect(dev.rev).toBe(max);
          expect(dev.name).toBe(`Light r${max}`);
        },
      ),
      { numRuns: 200 },
    );
  });
});
