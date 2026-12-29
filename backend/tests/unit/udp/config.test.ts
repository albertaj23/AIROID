import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/server/config.js';

const HUB_ID = '00112233445566778899AABBCCDDEEFF';
const SECRET = 'A'.repeat(43);
const relay = {
  NEXUS_RELAY_URL: 'udp://relay.example.org:5685',
  NEXUS_RELAY_HUB_ID: HUB_ID,
  NEXUS_RELAY_SECRET: SECRET,
};
const udp = (env: Record<string, string>) => loadConfig(env).udp;

describe('UDP configuration', () => {
  it('[NFR-SEC-07] is off unless asked for', () => {
    expect(udp({})).toBeUndefined();
    expect(udp({ NEXUS_UDP: '0', NEXUS_UDP_PORT: '5684' })).toBeUndefined();
  });

  it('NEXUS_UDP=1 or a port turns the listener on', () => {
    expect(udp({ NEXUS_UDP: '1' })).toEqual({ direct: { port: 5684 }, offlineAfterMs: 65_000 });
    expect(udp({ NEXUS_UDP_PORT: '0', NEXUS_UDP_PUBLIC_HOST: 'home.example.org' })?.direct).toEqual(
      { port: 0, publicHost: 'home.example.org' },
    );
  });

  it('refuses port 3000 and nonsense', () => {
    expect(() => udp({ NEXUS_UDP_PORT: '3000' })).toThrow(/3000/);
    expect(() => udp({ NEXUS_UDP_PORT: 'x' })).toThrow(/NEXUS_UDP_PORT/);
  });

  it('reads the relay, with or without the listener', () => {
    expect(udp(relay)).toEqual({
      relay: {
        host: 'relay.example.org',
        port: 5685,
        hubId: HUB_ID.toLowerCase(),
        secret: SECRET,
      },
      offlineAfterMs: 65_000,
    });
    expect(udp({ ...relay, NEXUS_RELAY_URL: 'udp://[::1]:9', NEXUS_UDP: '1' })).toMatchObject({
      direct: { port: 5684 },
      relay: { host: '::1', port: 9 },
    });
  });

  it('[NFR-SEC-02] refuses a partial or malformed relay without printing the secret', () => {
    const bad: Record<string, string>[] = [
      { NEXUS_RELAY_URL: relay.NEXUS_RELAY_URL },
      { ...relay, NEXUS_RELAY_URL: 'http://relay:1' },
      { ...relay, NEXUS_RELAY_URL: 'udp://relay' },
      { ...relay, NEXUS_RELAY_URL: 'udp://relay:70000' },
      { ...relay, NEXUS_RELAY_HUB_ID: 'abc' },
      { ...relay, NEXUS_RELAY_SECRET: `${SECRET}tooLong` },
    ];
    for (const env of bad) {
      expect(() => udp(env)).toThrow(/NEXUS_RELAY/);
      try {
        udp(env);
      } catch (e) {
        expect(String(e)).not.toContain(SECRET);
      }
    }
  });
});
