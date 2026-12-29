// Picks the Object for `device.type`. Unknown or new types fall back to GenericObject so a newer
// hub never breaks the screen (ADR-0007 forward compatibility).
import { GenericObject } from './GenericObject';
import { LightObject } from './LightObject';
import { PlugObject } from './PlugObject';
import { SensorObject } from './SensorObject';
import { SpeakerObject } from './SpeakerObject';
import { ThermostatObject } from './ThermostatObject';
import type { ObjectProps } from './types';

export function DeviceObject(props: ObjectProps) {
  switch (props.device.type as string) {
    case 'light':
      return <LightObject {...props} />;
    case 'plug':
    case 'switch':
      return <PlugObject {...props} />;
    case 'thermostat':
      return <ThermostatObject {...props} />;
    case 'sensor':
      return <SensorObject {...props} />;
    case 'speaker':
      return <SpeakerObject {...props} />;
    default:
      return <GenericObject {...props} />;
  }
}

export type { ObjectProps, ObjectSize } from './types';
