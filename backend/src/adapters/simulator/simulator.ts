/**
 * Simulator adapter (BE-004, FR-SIM-01…06). Simulated devices live in memory and are driven only
 * by the injected Clock and Rng, so a seed plus a FakeClock gives identical behaviour every run.
 *
 * Per-device settings come from Device.adapterConfig:
 *   profile      built-in profile name (light, plug, thermostat, sensor, speaker); optional
 *   latencyMs    delay before a command is answered (default 50)
 *   failureRate  probability 0..1 that a command fails with ADAPTER_ERROR (default 0)
 *   online       starting connectivity (default true)
 *   tickMs       interval of the drift loop; 0 disables it (default 5000)
 *   loadW        plug only: nominal draw while on (default 60)
 * A device without a known profile is generic: writable values are stored, read-only ones stay put.
 */
import type {
  AdapterConfig,
  Capability,
  ConnectionStatus,
  Device,
  ScalarValue,
  SimulatorProfile,
  StateMap,
} from '@nexus/contracts';
import type {
  AdapterContext,
  CommandResult,
  DeviceAdapter,
  DeviceCommand,
} from '../../core/adapter.js';
import type { TimerHandle } from '../../core/clock.js';
import { NexusError } from '../../core/errors.js';
import { PLUG_DEFAULT_LOAD_W, SIM_DEFAULTS, SIMULATOR_PROFILES, findProfile } from './profiles.js';

interface InFlight {
  timer: TimerHandle;
  resolve: (r: CommandResult) => void;
}

interface SimDevice {
  id: string;
  profile?: string;
  capabilities: Capability[];
  values: StateMap;
  online: boolean;
  latencyMs: number;
  failureRate: number;
  tickMs: number;
  loadW: number;
  tickTimer?: TimerHandle;
  inFlight: Set<InFlight>;
}

export interface SimulatorAdapter extends DeviceAdapter {
  readonly type: 'simulator';
  readonly profiles: SimulatorProfile[];
  /** Takes a simulated device online/offline and reports it (FR-SIM-05). False if not attached. */
  setOnline(deviceId: string, online: boolean): boolean;
  /** True if the device is attached to this adapter. */
  has(deviceId: string): boolean;
}

export function isSimulatorAdapter(a: DeviceAdapter): a is SimulatorAdapter {
  return a.type === 'simulator' && typeof (a as Partial<SimulatorAdapter>).setOnline === 'function';
}

const num = (cfg: AdapterConfig, key: string, fallback: number, min: number, max: number) => {
  const v = cfg[key];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};
const round1 = (x: number) => Math.round(x * 10) / 10;
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

function numericBounds(dev: SimDevice, name: string): { min: number; max: number } | undefined {
  const cap = dev.capabilities.find((c) => c.name === name);
  return cap && (cap.type === 'number' || cap.type === 'integer')
    ? { min: cap.min, max: cap.max }
    : undefined;
}

export function createSimulatorAdapter(ctx: AdapterContext): SimulatorAdapter {
  const devices = new Map<string, SimDevice>();
  const { clock, rng } = ctx;

  /** Plug draw for the current power value: nominal load ±2% while on, 0 while off. */
  const plugDraw = (dev: SimDevice): number => {
    if (dev.values.power !== true) return 0;
    const b = numericBounds(dev, 'power_w') ?? { min: 0, max: Number.MAX_SAFE_INTEGER };
    return clamp(round1(dev.loadW * (1 + (rng.next() - 0.5) * 0.04)), b.min, b.max);
  };
  const hasCap = (dev: SimDevice, name: string) => dev.capabilities.some((c) => c.name === name);

  /** One drift step. Returns the values that changed (empty if none). */
  const drift = (dev: SimDevice): StateMap => {
    const patch: StateMap = {};
    const set = (k: string, v: ScalarValue) => {
      if (dev.values[k] !== v) {
        dev.values[k] = v;
        patch[k] = v;
      }
    };
    switch (dev.profile) {
      case 'thermostat': {
        const cur = dev.values.current_c;
        const target = dev.values.target_c;
        if (dev.values.mode === 'off' || typeof cur !== 'number' || typeof target !== 'number')
          break;
        const next = cur < target ? Math.min(target, cur + 0.5) : Math.max(target, cur - 0.5);
        const b = numericBounds(dev, 'current_c');
        set('current_c', b ? clamp(next, b.min, b.max) : next);
        break;
      }
      case 'sensor': {
        const t = dev.values.temperature_c;
        const tb = numericBounds(dev, 'temperature_c');
        if (typeof t === 'number' && tb)
          set('temperature_c', clamp(round1(t + (rng.next() - 0.5) * 0.6), tb.min, tb.max));
        const h = dev.values.humidity_pct;
        const hb = numericBounds(dev, 'humidity_pct');
        if (typeof h === 'number' && hb)
          set('humidity_pct', clamp(Math.round(h + (rng.next() * 3 - 1.5)), hb.min, hb.max));
        break;
      }
      case 'plug':
        if (dev.values.power === true && hasCap(dev, 'power_w')) set('power_w', plugDraw(dev));
        break;
    }
    return patch;
  };

  const scheduleTick = (dev: SimDevice) => {
    if (dev.tickMs <= 0 || !['thermostat', 'sensor', 'plug'].includes(dev.profile ?? '')) return;
    dev.tickTimer = clock.setTimeout(() => {
      dev.tickTimer = undefined;
      if (!devices.has(dev.id)) return;
      if (dev.online) {
        const patch = drift(dev);
        if (Object.keys(patch).length > 0) ctx.reportState(dev.id, patch);
      }
      scheduleTick(dev);
    }, dev.tickMs);
  };

  const cancelTimers = (dev: SimDevice) => {
    if (dev.tickTimer !== undefined) clock.clearTimeout(dev.tickTimer);
    dev.tickTimer = undefined;
    for (const f of dev.inFlight) {
      clock.clearTimeout(f.timer);
      f.resolve({ ok: false, code: 'ADAPTER_ERROR', message: 'Device was detached' });
    }
    dev.inFlight.clear();
  };

  /** Applies a validated set to the device and returns what the device confirms. */
  const applySet = (dev: SimDevice, cmd: DeviceCommand): CommandResult => {
    const cap = dev.capabilities.find((c) => c.name === cmd.capability);
    if (!cap)
      return {
        ok: false,
        code: 'CAPABILITY_UNSUPPORTED',
        message: `Device has no capability ${cmd.capability}`,
      };
    if (!cap.writable)
      return {
        ok: false,
        code: 'CAPABILITY_UNSUPPORTED',
        message: `${cmd.capability} is read-only`,
      };
    dev.values[cmd.capability] = cmd.value;
    const reported: StateMap = { [cmd.capability]: cmd.value };
    if (dev.profile === 'plug' && cmd.capability === 'power' && hasCap(dev, 'power_w')) {
      dev.values.power_w = plugDraw(dev);
      reported.power_w = dev.values.power_w;
    }
    return { ok: true, reported };
  };

  const finish = (dev: SimDevice, cmd: DeviceCommand): CommandResult => {
    if (!dev.online)
      return { ok: false, code: 'DEVICE_OFFLINE', message: 'Simulated device is offline' };
    if (dev.failureRate > 0 && rng.next() < dev.failureRate)
      return { ok: false, code: 'ADAPTER_ERROR', message: 'Simulated failure' };
    return applySet(dev, cmd);
  };

  const mustGet = (deviceId: string): SimDevice => {
    const dev = devices.get(deviceId);
    if (!dev) throw new NexusError('NOT_FOUND', `Device ${deviceId} is not attached`);
    return dev;
  };

  const adapter: SimulatorAdapter = {
    type: 'simulator',
    profiles: SIMULATOR_PROFILES,

    async connect() {
      ctx.log.debug({ adapter: 'simulator' }, 'simulator adapter connected');
    },

    async disconnect() {
      for (const dev of devices.values()) cancelTimers(dev);
      devices.clear();
    },

    async attach(device: Device): Promise<ConnectionStatus> {
      const existing = devices.get(device.id);
      if (existing) cancelTimers(existing);
      const cfg = device.adapterConfig;
      const profile = findProfile(cfg.profile);
      const names = new Set(device.capabilities.map((c) => c.name));
      const values: StateMap = {};
      for (const [k, v] of Object.entries(profile?.defaultState ?? {}))
        if (names.has(k)) values[k] = v;
      Object.assign(values, device.state?.reported ?? {});
      const dev: SimDevice = {
        id: device.id,
        ...(profile ? { profile: profile.profile } : {}),
        capabilities: structuredClone(device.capabilities),
        values,
        online: cfg.online !== false,
        latencyMs: num(cfg, 'latencyMs', SIM_DEFAULTS.latencyMs, 0, 60_000),
        failureRate: num(cfg, 'failureRate', SIM_DEFAULTS.failureRate, 0, 1),
        tickMs: num(cfg, 'tickMs', SIM_DEFAULTS.tickMs, 0, 3_600_000),
        loadW: num(cfg, 'loadW', PLUG_DEFAULT_LOAD_W, 0, 1_000_000),
        inFlight: new Set(),
      };
      devices.set(device.id, dev);
      scheduleTick(dev);
      return dev.online ? 'online' : 'offline';
    },

    async detach(deviceId: string) {
      const dev = devices.get(deviceId);
      if (!dev) return;
      cancelTimers(dev);
      devices.delete(deviceId);
    },

    async getState(deviceId: string) {
      return { ...mustGet(deviceId).values };
    },

    async getCapabilities(deviceId: string) {
      return structuredClone(mustGet(deviceId).capabilities);
    },

    executeCommand(deviceId: string, cmd: DeviceCommand): Promise<CommandResult> {
      const dev = devices.get(deviceId);
      if (!dev)
        return Promise.resolve({
          ok: false,
          code: 'ADAPTER_ERROR',
          message: `Device ${deviceId} is not attached to the simulator`,
        });
      if (!dev.online)
        return Promise.resolve({
          ok: false,
          code: 'DEVICE_OFFLINE',
          message: 'Simulated device is offline',
        });
      if (dev.latencyMs <= 0) return Promise.resolve(finish(dev, cmd));
      return new Promise((resolve) => {
        const entry: InFlight = {
          resolve,
          timer: clock.setTimeout(() => {
            dev.inFlight.delete(entry);
            resolve(finish(dev, cmd));
          }, dev.latencyMs),
        };
        dev.inFlight.add(entry);
      });
    },

    setOnline(deviceId: string, online: boolean): boolean {
      const dev = devices.get(deviceId);
      if (!dev) return false;
      dev.online = online;
      ctx.reportStatus(deviceId, online ? 'online' : 'offline');
      return true;
    },

    has: (deviceId) => devices.has(deviceId),
  };
  return adapter;
}
