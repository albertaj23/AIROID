import type { UiDevice } from '../../api/tolerant';
import { Icon, type IconName } from '../icons';
import type { Tone } from '../../lib/activity/sentence';

function iconFor(device: UiDevice | undefined, deviceId: string | undefined): IconName {
  if (!device) return deviceId ? 'device' : 'hub';
  if (device.capabilities.some((c) => /lock/i.test(c.name))) return 'lock';
  switch (device.type) {
    case 'light':
      return 'bulb';
    case 'sensor':
      return 'sensor';
    case 'thermostat':
      return 'thermo';
    case 'plug':
    case 'switch':
      return 'plug';
    default:
      return 'device';
  }
}

/** The round mark beside a line and on the picture of the last hour; its colour says how it went. */
export function EventOrb({
  device,
  deviceId,
  tone,
}: {
  device: UiDevice | undefined;
  deviceId: string | undefined;
  tone: Tone;
}) {
  return (
    <span className={`orb orb--${tone}`} aria-hidden="true">
      <Icon name={iconFor(device, deviceId)} />
    </span>
  );
}
