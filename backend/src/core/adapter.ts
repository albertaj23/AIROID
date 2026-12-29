/**
 * Device adapter contract (SRS §3.5 + ADR-0005). The SRS methods are kept; additions:
 *  - `type`: which Device.connection value this adapter serves.
 *  - `attach/detach`: the registry tells the adapter which devices it owns.
 *  - AdapterContext: lets a device push changes it originated (sensor drift, going offline).
 * Adapters never touch repositories, modules or transports (dependency-cruiser enforces it).
 */
import type {
  AdapterType,
  Capability,
  ConnectionStatus,
  Device,
  ScalarValue,
  StateMap,
} from '@nexus/contracts';
import type { Clock } from './clock.js';
import type { Logger } from './logger.js';
import type { Rng } from './rng.js';

/** A validated command. `toggle` is resolved to a `set` by the command manager before dispatch. */
export interface DeviceCommand {
  capability: string;
  value: ScalarValue;
  /** The command record id: adapters that retransmit use it so a device applies it once. */
  id?: string;
}

export type CommandResult =
  | {
      ok: true;
      /** Values the device confirms after the command (at least the commanded one). */ reported: StateMap;
    }
  | {
      ok: false;
      code: 'DEVICE_OFFLINE' | 'ADAPTER_ERROR' | 'CAPABILITY_UNSUPPORTED';
      message: string;
    };

export interface AdapterContext {
  reportState(deviceId: string, patch: StateMap): void;
  reportStatus(deviceId: string, status: ConnectionStatus): void;
  /** The device itself says what it can do (ADR-0013 `hello`); replaces the stored list. */
  reportCapabilities?(deviceId: string, capabilities: Capability[]): void;
  /** Report a protocol-level failure (FR-LOG-03). */
  reportFailure(deviceId: string | undefined, message: string): void;
  log: Logger;
  clock: Clock;
  rng: Rng;
}

export interface DeviceAdapter {
  readonly type: AdapterType;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Start managing a device; resolves with its current status. */
  attach(device: Device): Promise<ConnectionStatus>;
  detach(deviceId: string): Promise<void>;
  /** Current values as the device reports them (SRS "getState"; versioning is the state module's job). */
  getState(deviceId: string): Promise<StateMap>;
  /** Timeouts are enforced by the command manager, not the adapter. */
  executeCommand(deviceId: string, command: DeviceCommand): Promise<CommandResult>;
  getCapabilities(deviceId: string): Promise<Capability[]>;
}

export type AdapterFactory = (ctx: AdapterContext) => DeviceAdapter;
