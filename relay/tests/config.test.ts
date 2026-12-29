import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const id = (n: number) => String(n).padStart(32, '0');
const secret = (n: number) => Buffer.alloc(32, n).toString('base64url');

describe('loadConfig', () => {
  it('reads hubs from the environment and a file, with defaults', () => {
    const config = loadConfig(
      { RELAY_HUBS: `${id(1)}:${secret(1)}`, RELAY_HUBS_FILE: '/hubs' },
      () => `# hubs\n\n${id(2)}   ${secret(2)}\r\n`,
    );
    expect(config).toMatchObject({ host: '0.0.0.0', port: 5685, statsSeconds: 60 });
    expect(config.hubs.map((h) => h.hubId)).toEqual([id(1), id(2)]);
    expect(config.hubs[1]?.secret).toEqual(Buffer.alloc(32, 2));
  });

  it.each([
    [{}, /no hubs/],
    [{ RELAY_HUBS: `${id(1)}:${secret(7)}:x` }, /entry 1: expected/],
    [{ RELAY_HUBS: `abc:${secret(7)}` }, /32 hex/],
    [{ RELAY_HUBS: `${id(1)}:${secret(7).slice(1)}` }, /32 bytes/],
    [{ RELAY_HUBS: `${id(1)}:${secret(7)},${id(1)}:${secret(7)}` }, /twice/],
    [{ RELAY_HUBS: `${id(1)}:${secret(7)}`, RELAY_PORT: '70000' }, /RELAY_PORT/],
  ])('rejects %#, without repeating the secret', (env, message) => {
    expect(() => loadConfig(env)).toThrow(message);
    try {
      loadConfig(env);
    } catch (error) {
      expect((error as Error).message).not.toContain(secret(7).slice(1, 20));
    }
  });

  it('reports a bad file line by number only', () => {
    expect(() => loadConfig({ RELAY_HUBS_FILE: 'f' }, () => `\n${secret(7)}`)).toThrow(
      'RELAY_HUBS_FILE line 2: expected "hubId secret"',
    );
  });
});
