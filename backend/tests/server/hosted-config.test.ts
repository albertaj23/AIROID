/** ADR-0018 (BE-020): the hosted settings, the client address and the host rule. */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseSecretKey } from '../../src/core/secretKey.js';
import { loadConfig } from '../../src/server/config.js';
import { clientIp, createHttpServer } from '../../src/server/http.js';

const URL_ = 'https://hub.example.test';
const online = (extra: NodeJS.ProcessEnv = {}) =>
  loadConfig({
    NEXUS_HOSTED: '1',
    NEXUS_PUBLIC_URL: URL_,
    NEXUS_DATA_DIR: '/nonexistent',
    ...extra,
  });

describe('hosted settings', () => {
  it('[NFR-SEC-07] listens everywhere on PORT, then NEXUS_PORT, then 3000', () => {
    expect(online()).toMatchObject({
      host: '0.0.0.0',
      port: 3000,
      lan: false,
      emailRequired: true,
      googleNonceRequired: true,
      hosted: { publicUrl: URL_, publicHost: 'hub.example.test', origin: URL_ },
    });
    expect(online({ PORT: '8080', NEXUS_PORT: '4000' }).port).toBe(8080);
    expect(online({ PORT: '', NEXUS_PORT: '4000' }).port).toBe(4000);
    expect(() => online({ PORT: 'x' })).toThrow(/^PORT must be/);
    expect(online({ NEXUS_PUBLIC_URL: 'https://Hub.Example.Test:443/' }).hosted?.origin).toBe(URL_);
  });

  it('[NFR-SEC-07] the Mac hub reads none of them', () => {
    const home = loadConfig({
      PORT: '8080',
      NEXUS_PUBLIC_URL: 'http://192.168.1.2:3000',
      NEXUS_SETUP_CODE: 'x',
      NEXUS_DATA_DIR: '/nonexistent',
    });
    expect(home).toMatchObject({ host: '127.0.0.1', port: 3000, emailRequired: false });
    expect(home.hosted).toBeUndefined();
    expect(() => loadConfig({ NEXUS_HOSTED: 'yes' })).toThrow('NEXUS_HOSTED must be 1 or 0');
  });

  it.each([
    '',
    'http://hub.example.test',
    'hub.example.test',
    'https://hub.example.test/app',
    'https://hub.example.test/?a=1',
    'https://hub.example.test/#x',
    'https://me:secret-word@hub.example.test',
    'https://hub.example.test\\@evil.test',
    'https://',
    'https://203.0.113.5',
    'https://[2001:db8::1]',
    'https://localhost',
    'https://mac.local',
    'https://hub.example.test.',
  ])('[NFR-SEC-07] refuses to start with NEXUS_PUBLIC_URL "%s"', (url) => {
    let message = '';
    try {
      online({ NEXUS_PUBLIC_URL: url });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('NEXUS_PUBLIC_URL');
    expect(message).not.toContain('secret-word');
  });

  it('[NFR-SEC-07] refuses settings that contradict being online', () => {
    expect(() => online({ NEXUS_LAN: '1' })).toThrow('NEXUS_LAN');
    expect(() => online({ NEXUS_UDP: '1' })).toThrow('UDP');
    expect(() => online({ NEXUS_UDP_PORT: '5684' })).toThrow('UDP');
    expect(() => online({ NEXUS_MAIL_TRANSPORT: 'file' })).toThrow('NEXUS_MAIL_TRANSPORT');
    expect(() => online({ NEXUS_MAIL_TRANSPORT: 'file', NEXUS_ENV: 'test' })).not.toThrow();
    expect(() => online({ NEXUS_UDP: '0' })).not.toThrow();
    const relay = online({
      NEXUS_RELAY_URL: 'udp://relay.example.test:5685',
      NEXUS_RELAY_HUB_ID: '0'.repeat(32),
      NEXUS_RELAY_SECRET: randomBytes(32).toString('base64url'),
    });
    expect(relay.udp?.relay?.host).toBe('relay.example.test');
  });

  it('[NFR-SEC-01] takes a setup code without its spaces, hyphens and capitals', () => {
    expect(online().hosted?.setupCode).toBeUndefined();
    expect(online({ NEXUS_SETUP_CODE: '  ' }).hosted?.setupCode).toBeUndefined();
    expect(online({ NEXUS_SETUP_CODE: ' 3F9A0-7C2BE\n' }).hosted?.setupCode).toBe('3f9a07c2be');
    for (const bad of ['3F9A07C2B', '3F9A0-7C2B', '3F9A07C2BE1', '3F9A07C2B!']) {
      expect(() => online({ NEXUS_SETUP_CODE: bad })).toThrow(/NEXUS_SETUP_CODE must be 10/);
      expect(() => online({ NEXUS_SETUP_CODE: bad })).not.toThrow(new RegExp(bad.slice(0, 5)));
    }
  });

  it('[NFR-SEC-02] the secret key may be base64url or standard base64 of 32 bytes', () => {
    const key = Buffer.alloc(32, 0xfb); // standard base64 of it has + and /
    expect(key.toString('base64')).toMatch(/[+/]/);
    for (const text of [
      key.toString('base64url'),
      key.toString('base64'),
      `${key.toString('base64')}\n`,
    ])
      expect(parseSecretKey(text, 'K').equals(key)).toBe(true);
    for (const bad of [
      Buffer.alloc(31, 1).toString('base64'),
      Buffer.alloc(33, 1).toString('base64'),
      `+${'_'.repeat(42)}`,
      'not a key',
    ])
      expect(() => parseSecretKey(bad, 'K')).toThrow('K must be 32 bytes');
  });
});

describe('the client address', () => {
  const ask = async (hosted: boolean, remoteAddress: string, headers: Record<string, string>) => {
    const app = await createHttpServer(hosted ? { hosted: online().hosted } : {});
    app.get('/ip', async (req) => clientIp(req));
    const res = await app.inject({
      url: '/ip',
      remoteAddress,
      headers: { host: hosted ? 'hub.example.test' : 'localhost', ...headers },
    });
    await app.close();
    return res.body;
  };

  it('[NFR-SEC-01] at home is the socket, whatever the headers say', async () => {
    const headers = { 'x-real-ip': '9.9.9.9', 'x-forwarded-for': '8.8.8.8' };
    expect(await ask(false, '192.168.1.7', headers)).toBe('192.168.1.7');
  });

  it('[NFR-SEC-01] online is X-Real-IP, else the socket, IPv6 by /64', async () => {
    const real = (v: string) => ask(true, '10.0.0.1', { 'x-real-ip': v });
    expect(await real('203.0.113.9')).toBe('203.0.113.9');
    expect(await real('2001:db8:1:2:aaaa:bbbb:cccc:1')).toBe('2001:db8:1:2::/64');
    expect(await real('2001:DB8:1:2::')).toBe('2001:db8:1:2::/64');
    expect(await real('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(await real('::ffff:203.0.113.9')).toBe('203.0.113.9');
    for (const bad of ['', 'nonsense', '1.2.3.4, 5.6.7.8', '999.1.1.1', '1.2.3.4:80'])
      expect(await real(bad)).toBe('10.0.0.1');
    expect(await ask(true, '10.0.0.1', { 'x-forwarded-for': '8.8.8.8' })).toBe('10.0.0.1');
    expect(await ask(true, 'fd00:1:2:3::9', {})).toBe('fd00:1:2:3::/64');
  });
});
