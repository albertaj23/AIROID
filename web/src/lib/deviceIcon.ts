import type { IconName } from '../components/icons';

const ICONS: Record<string, IconName> = {
  light: 'bulb',
  switch: 'plug',
  plug: 'plug',
  sensor: 'sensor',
  thermostat: 'thermo',
};

/** Decorative icon for a device type; unknown and generic types get a neutral one. */
export const deviceIcon = (type: string): IconName => ICONS[type] ?? 'device';
