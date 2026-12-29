// Accessible label for a device Object (docs/design/AIROID_DESIGN.md 8.2): name, status and the real
// reported state in words. Offline and unknown devices report only their status.
import type { UiDevice } from '../../api/tolerant';
import { capabilityLabel, formatValue } from '../../lib/format';
import { boolOf, isPending, numberOf, stringOf, type StateMap } from './objectState';

const num = (n: number): string => String(Number(n.toFixed(1)));

function readouts(device: UiDevice): string[] {
  const out: string[] = [];
  for (const c of device.capabilities) {
    if (c.type === 'unsupported') continue;
    const v = device.state?.reported?.[c.name];
    if (v === undefined) continue;
    out.push(`${capabilityLabel(c).toLowerCase()} ${formatValue(v, c)}`);
    if (out.length === 2) break;
  }
  return out;
}

function stateWords(device: UiDevice): string[] {
  const power = boolOf(device, 'power');
  const on = power === undefined ? [] : [power ? 'on' : 'off'];
  switch (device.type) {
    case 'light': {
      const b = numberOf(device, 'brightness');
      return power !== false && b !== undefined ? [...on, `brightness ${num(b)} percent`] : on;
    }
    case 'plug':
    case 'switch': {
      const w = numberOf(device, 'power_w');
      return power !== false && w !== undefined ? [...on, `drawing ${num(w)} watts`] : on;
    }
    case 'thermostat': {
      const out: string[] = [];
      const cur = numberOf(device, 'current_c');
      const tgt = numberOf(device, 'target_c');
      const mode = stringOf(device, 'mode');
      if (cur !== undefined) out.push(`${num(cur)} degrees`);
      if (tgt !== undefined) out.push(`target ${num(tgt)}`);
      if (mode !== undefined) out.push(mode);
      return out;
    }
    case 'sensor': {
      const out: string[] = [];
      const t = numberOf(device, 'temperature_c');
      const h = numberOf(device, 'humidity_pct');
      if (t !== undefined) out.push(`temperature ${num(t)} degrees`);
      if (h !== undefined) out.push(`humidity ${num(h)} percent`);
      return out;
    }
    case 'speaker': {
      const out = [...on];
      const v = numberOf(device, 'volume');
      if (power !== false && v !== undefined) out.push(`volume ${num(v)}`);
      if (power !== false && boolOf(device, 'muted') === true) out.push('muted');
      return out;
    }
    default:
      return readouts(device);
  }
}

/** "Hall light, online, on, brightness 60 percent"; "Kettle plug, offline". */
export function describe(device: UiDevice, pendingDesired?: StateMap): string {
  const parts = [device.name, device.status];
  if (device.status === 'online') parts.push(...stateWords(device));
  if (isPending(device, pendingDesired)) parts.push('sending');
  return parts.join(', ');
}
