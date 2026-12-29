#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseCli, USAGE } from './args.js';
import { startDevice, type DeviceHandle } from './device.js';

const log = (line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);

let device: DeviceHandle;
try {
  device = startDevice(
    parseCli(process.argv.slice(2), process.env, (path) => readFileSync(path, 'utf8')),
  );
} catch (error) {
  console.error(`nexus-device: ${(error as Error).message}\n${USAGE}`);
  process.exit(2);
}

log(`${device.deviceId} connecting`);
device.on('connected', () => log('connected'));
device.on('disconnected', (reason) => log(`disconnected (${reason}); reconnecting`));
device.on('command', ({ cap, val, ok, duplicate }) =>
  log(
    `command ${cap}=${JSON.stringify(val)} ${ok ? 'ok' : 'rejected'}${duplicate ? ' (repeat)' : ''}`,
  ),
);
device.on('state', (state) => log(`state ${JSON.stringify(state)}`));
device.on('error', (error) => console.error(`nexus-device: ${error.message}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void device.stop().then(() => log('closed')));
}
