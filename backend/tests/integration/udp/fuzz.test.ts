/**
 * BE-012: random and mutated datagrams at the hub's UDP port never crash it and never get a reply
 * larger than the datagram that caused it.
 */
import type { Socket } from 'node:dgram';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeviceHandshake, encodeHello, encodeHello2 } from '@nexus/udp-protocol';
import { bound, closed, sleep, TestDevice, until } from '../../helpers/udp.js';
import { startUdpHub, type UdpHub } from '../../helpers/udp-hub.js';

const SEED = Number(process.env.FUZZ_SEED ?? 1013);

describe('UDP fuzz', () => {
  let hub: UdpHub;
  let port: number;
  let id: string;
  let key: string;

  beforeAll(async () => {
    hub = await startUdpHub({ NEXUS_UDP_PORT: '0' });
    port = (await hub.info()).udp!.direct!.port;
    const creds = await hub.provision('direct');
    id = creds.device.id;
    key = creds.key;
  });
  afterAll(() => hub.dispose());

  /** Sends from a socket of its own; returns the sizes of whatever comes back. */
  const probe = async (datagram: Uint8Array, waitMs: number) => {
    const socket: Socket = await bound();
    const replies: Buffer[] = [];
    socket.on('message', (m) => replies.push(m));
    await new Promise((r) => socket.send(datagram, port, '127.0.0.1', r));
    await sleep(waitMs);
    await closed(socket);
    return replies;
  };

  it('[NFR-SEC-03] an unknown device id gets no reply at all', async () => {
    const hello = encodeHello('dev_01JF8Z3W5Q9V2K7M4N6P8R0001', Buffer.alloc(32, 1));
    expect(await probe(hello, 150)).toEqual([]);
  });

  it('[NFR-SEC-03] random and mutated datagrams: no crash, no amplification', async () => {
    const valid = () => {
      const device = new DeviceHandshake({ deviceId: id, psk: Buffer.from(key, 'base64url') });
      return [
        device.start(),
        encodeHello2(id, Buffer.alloc(32, 2), Buffer.alloc(16, 3)),
        Buffer.concat([Buffer.from([0x15]), Buffer.alloc(40, 4)]),
        Buffer.concat([Buffer.from([0x16]), Buffer.alloc(32, 5)]),
      ];
    };
    const mutated = fc
      .tuple(
        fc.nat(3),
        fc.array(fc.tuple(fc.nat(1199), fc.nat(255)), { maxLength: 6 }),
        fc.option(fc.nat(1300), { nil: undefined }),
      )
      .map(([which, flips, length]) => {
        let packet = Buffer.from(valid()[which]!);
        if (length !== undefined) {
          const sized = Buffer.alloc(length);
          packet.copy(sized);
          packet = sized;
        }
        for (const [at, byte] of flips) if (packet.length > 0) packet[at % packet.length] = byte;
        return packet;
      });
    const random = fc.uint8Array({ maxLength: 1400 }).map((a) => Buffer.from(a));
    const datagrams = await fc.sample(fc.oneof(random, mutated), {
      numRuns: 800,
      seed: SEED,
    });

    for (let i = 0; i < datagrams.length; i += 40) {
      await Promise.all(
        datagrams.slice(i, i + 40).map(async (datagram) => {
          for (const reply of await probe(datagram, 100))
            expect(reply.length, datagram.toString('hex')).toBeLessThanOrEqual(datagram.length);
        }),
      );
    }

    // Still standing: HTTP answers and a real device gets in.
    expect((await hub.api({ method: 'GET', url: '/server/info' })).status).toBe(200);
    const device = new TestDevice({ deviceId: id, key, port });
    try {
      expect(await device.connect(10_000)).toBe(true);
      await until('online', async () => (await hub.device(id)).status === 'online');
    } finally {
      await device.close();
    }
  }, 60_000);
});
