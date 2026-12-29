import { parseArgs } from 'node:util';
import type { DeviceOptions, Endpoint } from './device.js';
import { PROFILES, type Profile, type ProfileName } from './profiles.js';

export const USAGE = `usage: nexus-device --id dev_… --key <base64url> (--hub host:port | --relay host:port --hub-id <hex>)
                    [--profile light|plug|sensor|<file.json>]
The key can be given in NEXUS_DEVICE_KEY instead of --key (keeps it out of the process list).`;

export function parseEndpoint(value: string): Endpoint {
  const match = /^(?:\[([^\]]+)\]|([^:[\]]+)):(\d{1,5})$/.exec(value);
  const port = Number(match?.[3]);
  if (!match || port < 1 || port > 65_535) throw new Error(`expected host:port, got "${value}"`);
  return { host: (match[1] ?? match[2]) as string, port };
}

export function parseCli(
  argv: string[],
  env: Record<string, string | undefined>,
  readFile: (path: string) => string,
): DeviceOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      id: { type: 'string' },
      key: { type: 'string' },
      hub: { type: 'string' },
      relay: { type: 'string' },
      'hub-id': { type: 'string' },
      profile: { type: 'string', default: 'light' },
    },
  });
  const key = values.key ?? env.NEXUS_DEVICE_KEY;
  if (!values.id || !key) throw new Error('--id and a key are required');
  if (!values.hub === !values.relay) throw new Error('give exactly one of --hub and --relay');
  if (values.relay && !values['hub-id']) throw new Error('--relay needs --hub-id');

  const name = values.profile;
  const profile: ProfileName | Profile = Object.hasOwn(PROFILES, name)
    ? (name as ProfileName)
    : (JSON.parse(readFile(name)) as Profile);

  return {
    deviceId: values.id,
    key,
    profile,
    ...(values.hub
      ? { hub: parseEndpoint(values.hub) }
      : { relay: { ...parseEndpoint(values.relay!), hubId: values['hub-id']! } }),
  };
}
