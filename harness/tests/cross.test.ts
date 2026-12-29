import '../src/net-guard.setup.js';
import { describe, expect, it } from 'vitest';
import { crossGradleArgs } from '../src/cross.js';

describe('[AC-7] G9 cross-client runner', () => {
  it('passes the hub and device to CrossClientIT exactly as agreed with AND-003', () => {
    expect(
      crossGradleArgs({
        url: 'http://127.0.0.1:4100',
        username: 'cross-admin',
        password: 'generated',
        deviceId: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001',
      }),
    ).toEqual([
      '--console=plain',
      ':core:integrationTest',
      '--tests',
      '*CrossClientIT*',
      '-PnexusUrl=http://127.0.0.1:4100',
      '-PnexusUser=cross-admin',
      '-PnexusPassword=generated',
      '-PnexusCrossDevice=dev_01JF8Z3W5Q9V2K7M4N6P8R0001',
    ]);
  });
});
