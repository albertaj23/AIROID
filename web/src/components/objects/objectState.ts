// Reads a device's reported/desired state through its declared capabilities (8.2 "State source").
// A value counts only if the device declares a capability of that name and type, so a plug without
// `power_w` has no watts, and an unsupported capability is ignored.
import type { ScalarValue, StateMap } from '@nexus/contracts';
import type { UiCapability, UiDevice } from '../../api/tolerant';

export type { StateMap };

export function capOf(device: UiDevice, name: string): UiCapability | undefined {
  const c = device.capabilities.find((x) => x.name === name);
  return c && c.type !== 'unsupported' ? c : undefined;
}

type Source = 'reported' | 'desired';

function raw(device: UiDevice, name: string, src: Source): ScalarValue | undefined {
  if (!capOf(device, name)) return undefined;
  return device.state?.[src]?.[name];
}

export function numberOf(
  device: UiDevice,
  name: string,
  src: Source = 'reported',
): number | undefined {
  const v = raw(device, name, src);
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export function boolOf(
  device: UiDevice,
  name: string,
  src: Source = 'reported',
): boolean | undefined {
  const v = raw(device, name, src);
  return typeof v === 'boolean' ? v : undefined;
}

export function stringOf(
  device: UiDevice,
  name: string,
  src: Source = 'reported',
): string | undefined {
  const v = raw(device, name, src);
  return typeof v === 'string' ? v : undefined;
}

/** Desired values not yet confirmed: the explicit prop wins, else the device's own `desired`. */
export function pendingOf(device: UiDevice, pendingDesired?: StateMap): StateMap {
  return pendingDesired ?? device.state?.desired ?? {};
}

export function isPending(device: UiDevice, pendingDesired?: StateMap): boolean {
  return Object.keys(pendingOf(device, pendingDesired)).length > 0;
}

/** Pending value for a capability (number), if declared. */
export function pendingNumber(
  device: UiDevice,
  pending: StateMap,
  name: string,
): number | undefined {
  const v = pending[name];
  return capOf(device, name) && typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export function pendingBool(
  device: UiDevice,
  pending: StateMap,
  name: string,
): boolean | undefined {
  const v = pending[name];
  return capOf(device, name) && typeof v === 'boolean' ? v : undefined;
}

export function pendingString(
  device: UiDevice,
  pending: StateMap,
  name: string,
): string | undefined {
  const v = pending[name];
  return capOf(device, name) && typeof v === 'string' ? v : undefined;
}

/** Numeric capability bounds with the contract's fallbacks. */
export function rangeOf(
  device: UiDevice,
  name: string,
  fallback: { min: number; max: number; step?: number },
): { min: number; max: number; step: number } {
  const c = capOf(device, name);
  if (c && (c.type === 'integer' || c.type === 'number')) {
    return { min: c.min, max: c.max, step: c.step ?? fallback.step ?? 1 };
  }
  return { min: fallback.min, max: fallback.max, step: fallback.step ?? 1 };
}

export function isWritable(device: UiDevice, name: string): boolean {
  return capOf(device, name)?.writable === true;
}
