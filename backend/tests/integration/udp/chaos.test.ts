/** BE-012: 20 % loss and reordering both ways; every command still reaches a final state. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandRecord } from '@nexus/contracts';
import { seededRng } from '../../../src/core/rng.js';
import { LossyPath, TestDevice, until } from '../../helpers/udp.js';
import { startUdpHub, type UdpHub } from '../../helpers/udp-hub.js';

const COMMANDS = 40;

describe('UDP chaos', () => {
  let hub: UdpHub;
  let path: LossyPath;
  let device: TestDevice;
  let id: string;

  beforeAll(async () => {
    hub = await startUdpHub({ NEXUS_UDP_PORT: '0', NEXUS_COMMAND_TIMEOUT_MS: '4000' });
    const rng = seededRng(12);
    path = await LossyPath.start((await hub.info()).udp!.direct!.port, () => rng.next(), 0.2);
    const creds = await hub.provision('direct');
    id = creds.device.id;
    device = new TestDevice({ deviceId: id, key: creds.key, port: path.port });
    path.lossy = true;
  });
  afterAll(async () => {
    await device.close();
    await path.close();
    await hub.dispose();
  });

  it('[NFR-REL-02] connects, and 40 commands all end; most succeed, none applies twice', async () => {
    expect(await device.connect(15_000)).toBe(true);
    // A lost `hello` is simply sent again, as the reference device does.
    await until('capabilities', async () => {
      if ((await hub.device(id)).capabilities.length > 0) return true;
      device.hello();
      return false;
    });
    device.startHeartbeat(200);
    const records: CommandRecord[] = [];
    for (let i = 1; i <= COMMANDS; i++) records.push(await hub.command(id, 'brightness', i));
    await until('all final', () => records.every((r) => r.status !== 'pending'));
    for (const r of records) expect(['succeeded', 'timed_out', 'failed']).toContain(r.status);
    const succeeded = records.filter((r) => r.status === 'succeeded');
    expect(succeeded.length).toBeGreaterThanOrEqual(COMMANDS - 4);
    expect(new Set(device.applied).size).toBe(device.applied.length);
    for (const r of succeeded) expect(device.applied).toContain(r.id);
    expect(path.dropped).toBeGreaterThan(10);
    // Retransmits happened.
    expect(device.received).toBeGreaterThan(device.applied.length);
  }, 120_000);
});
