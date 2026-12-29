import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@nexus/udp-protocol';
import { startDevice, type DeviceHandle, type DeviceOptions } from '../src/index.js';
import { DEVICE_ID, HUB_ID, KEY, testHub, testRelay, until, type TestHub } from './helpers.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const stop of cleanup.splice(0).reverse()) await stop();
});

async function hubUp(relay?: { port: number }): Promise<TestHub> {
  const hub = await testHub(relay);
  cleanup.push(() => hub.stop());
  return hub;
}

function deviceUp(options: Partial<DeviceOptions> & Pick<DeviceOptions, 'hub' | 'relay'>) {
  const device = startDevice({
    deviceId: DEVICE_ID,
    key: KEY.toString('base64url'),
    profile: 'light',
    bindAddress: '127.0.0.1',
    ...options,
  });
  cleanup.push(() => device.stop());
  return device;
}

const direct = (hub: TestHub) => ({ host: '127.0.0.1', port: hub.port });
const of = <T extends Message['t']>(hub: TestHub, t: T) =>
  hub.messages.filter((m): m is Extract<Message, { t: T }> => m.t === t);

async function connected(options?: Partial<DeviceOptions>) {
  const hub = await hubUp();
  const device = deviceUp({ hub: direct(hub), ...options });
  await until(() => of(hub, 'hello').length > 0);
  return { hub, device };
}

const cmd = (id: string, cap: string, val: boolean | number): Message => ({
  t: 'cmd',
  id: `cmd_${id}`,
  cap,
  val,
});

/** Sends a command and returns the ack it produced. */
async function command(hub: TestHub, message: Message) {
  const before = of(hub, 'ack').length;
  hub.send(message);
  await until(() => of(hub, 'ack').length > before);
  return of(hub, 'ack').at(-1)!;
}

describe('reference device', () => {
  it('handshakes and says hello first', async () => {
    const { hub, device } = await connected();
    expect(hub.messages[0]).toMatchObject({ t: 'hello', state: { power: false } });
    expect(of(hub, 'hello')[0]!.caps.map((c) => c.name)).toEqual([
      'power',
      'brightness',
      'color_temp',
    ]);
    expect(device.connected).toBe(true);
    expect(hub.sessions).toBe(1);
  });

  it('applies commands and acks with the new state', async () => {
    const { hub, device } = await connected();
    expect(await command(hub, cmd('a', 'power', true))).toMatchObject({
      ok: true,
      s: { power: true, brightness: 80 },
    });
    expect(device.state.power).toBe(true);
  });

  it('rejects bad commands without changing state', async () => {
    const { hub, device } = await connected();
    expect(await command(hub, cmd('a', 'brightness', 101))).toMatchObject({ ok: false });
    expect(await command(hub, cmd('b', 'power', 1))).toMatchObject({ ok: false });
    expect(await command(hub, cmd('c', 'volume', 1))).toMatchObject({ ok: false });
    expect(device.state).toEqual({ power: false, brightness: 80, color_temp: 3500 });
  });

  it('re-acks a duplicate command without applying it again', async () => {
    const { hub, device } = await connected();
    const seen: boolean[] = [];
    device.on('command', (c) => seen.push(c.duplicate));
    const first = await command(hub, cmd('a', 'brightness', 10));
    device.set({ brightness: 55 });
    expect(await command(hub, cmd('a', 'brightness', 10))).toEqual(first);
    expect(device.state.brightness).toBe(55);
    expect(seen).toEqual([false, true]);
  });

  it('sends heartbeats every 20 s, state every 60 s, and hello repeats', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const { hub } = await connected();
    expect(of(hub, 'hb')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(3000);
    await until(() => of(hub, 'hello').length === 3);
    for (let beat = 1; beat <= 3; beat += 1) {
      await vi.advanceTimersByTimeAsync(beat === 1 ? 17_000 : 20_000);
      await until(() => of(hub, 'hb').length === beat);
    }
    await until(() => of(hub, 'state').length === 1);
    expect(hub.sessions).toBe(1);
  });

  it('refreshes the session after the hub forgets it', async () => {
    const { hub, device } = await connected({
      timing: { heartbeatMs: 30, hubSilenceMs: 200, retryMs: 50 },
    });
    hub.protocol.forget(DEVICE_ID);
    await until(() => hub.sessions === 2 && hub.protocol.isConnected(DEVICE_ID));
    await until(() => of(hub, 'hello').length >= 2);
    expect(await command(hub, cmd('a', 'power', true))).toMatchObject({ ok: true });
    expect(device.connected).toBe(true);
  });

  it('reports disconnected when the hub is gone and recovers', async () => {
    const { hub, device } = await connected({
      timing: { heartbeatMs: 20, hubSilenceMs: 100, retryMs: 20, maxBackoffMs: 100 },
    });
    const events: string[] = [];
    device.on('disconnected', (reason) => events.push(reason));
    device.on('connected', () => events.push('connected'));
    const handle = hub.protocol.handle.bind(hub.protocol);
    const spy = vi
      .spyOn(hub.protocol, 'handle')
      .mockReturnValue({ kind: 'drop', reason: 'unexpected' });
    await until(() => events.includes('hub_silent'));
    spy.mockImplementation(handle);
    await until(() => events.includes('connected'));
  });

  it('reconnects after a CLOSE from the hub', async () => {
    const { hub, device } = await connected({ timing: { retryMs: 30 } });
    const reasons: string[] = [];
    device.on('disconnected', (reason) => reasons.push(reason));
    hub.sendClose();
    await until(() => hub.sessions === 2);
    expect(reasons).toEqual(['hub_close']);
  });

  it('retries the handshake until the hub answers', async () => {
    const hub = await hubUp();
    const spy = vi
      .spyOn(hub.protocol, 'handle')
      .mockReturnValue({ kind: 'drop', reason: 'unexpected' });
    deviceUp({ hub: direct(hub), timing: { retryMs: 20, maxBackoffMs: 80 } });
    await until(() => spy.mock.calls.length >= 4);
    spy.mockRestore();
    await until(() => hub.sessions === 1);
  });

  it('sends CLOSE on stop', async () => {
    const { hub, device } = await connected();
    await Promise.all([device.stop(), device.stop()]);
    await until(() => hub.closed === 1);
    expect(device.connected).toBe(false);
  });

  it('works through a relay', async () => {
    let hubPort = 0;
    const relay = await testRelay(() => hubPort);
    cleanup.push(() => relay.stop());
    const hub = await hubUp(relay);
    hubPort = hub.port;
    const device: DeviceHandle = deviceUp({
      relay: { host: '127.0.0.1', port: relay.port, hubId: HUB_ID.toString('hex') },
      profile: 'plug',
    });
    await until(() => of(hub, 'hello').length > 0);
    expect(await command(hub, cmd('a', 'power', true))).toMatchObject({ ok: true });
    expect(device.state.power_draw).toBeGreaterThan(0);
    expect(relay.forwarded.toHub).toBeGreaterThan(2);
    expect(relay.forwarded.toDevice).toBeGreaterThan(2);
    await device.stop();
    await until(() => hub.closed === 1);
  });

  it('refuses bad options without echoing the key', () => {
    const base = { deviceId: DEVICE_ID, profile: 'light' as const };
    const hub = { host: '127.0.0.1', port: 9 };
    expect(() => startDevice({ ...base, key: 'c2VjcmV0', hub })).toThrow(/^device key must be/);
    expect(() => startDevice({ ...base, key: KEY })).toThrow(/exactly one/);
    expect(() => startDevice({ ...base, key: KEY, relay: { ...hub, hubId: 'abc' } })).toThrow(
      /hubId/,
    );
  });
});
