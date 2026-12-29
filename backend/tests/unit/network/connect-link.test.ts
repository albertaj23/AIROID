import { describe, expect, it } from 'vitest';
import { encode } from 'uqr';
import type { ServerInfo } from '@nexus/contracts';
import {
  buildConnectLink,
  CONNECT_LINK_PREFIX,
  hubOrigin,
  renderConnectQr,
  renderStartupBanner,
} from '../../../src/modules/network/index.js';

const info = (over: Partial<ServerInfo> = {}): ServerInfo => ({
  name: 'nexus',
  version: '0.1.0',
  protocolVersion: 1,
  bootId: 'boot_01JF8Z3W5Q9V2K7M4N6P8R0001',
  startedAt: '2026-12-23T10:00:00.000Z',
  lan: true,
  urls: ['http://192.168.1.20:3000', 'http://10.0.0.7:3000'],
  mdns: true,
  ...over,
});

describe('pairing link (BE-010, owner review: URL only)', () => {
  it('[NFR-SEC-07] encodes exactly nexus://connect?url=<encodeURIComponent(http://ip:port)>', () => {
    const link = buildConnectLink('http://192.168.1.20:3000');
    expect(link).toBe('nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000');
    const parsed = new URL(link);
    expect(parsed.protocol).toBe('nexus:');
    expect([...parsed.searchParams.keys()]).toEqual(['url']);
    expect(parsed.searchParams.get('url')).toBe('http://192.168.1.20:3000');
  });

  it('[NFR-SEC-07] normalises a trailing slash and keeps https', () => {
    expect(buildConnectLink('http://10.0.0.7:3000/')).toBe(
      `${CONNECT_LINK_PREFIX}${encodeURIComponent('http://10.0.0.7:3000')}`,
    );
    expect(hubOrigin('https://192.168.1.20:8443')).toBe('https://192.168.1.20:8443');
  });

  it('[NFR-SEC-07] refuses anything beyond scheme://host:port (credentials, path, query, fragment)', () => {
    for (const bad of [
      'http://admin:secret@192.168.1.20:3000',
      'http://admin@192.168.1.20:3000',
      'http://192.168.1.20:3000/?token=abc',
      'http://192.168.1.20:3000?token=abc',
      'http://192.168.1.20:3000/api/v1',
      'http://192.168.1.20:3000#token=abc',
      'http://192.168.1.20:3000?',
      'ftp://192.168.1.20:21',
      'javascript:alert(1)',
      'not a url',
      '',
    ])
      expect(() => buildConnectLink(bad), bad).toThrow();
  });

  it('[NFR-SEC-07] the QR code encodes the link and nothing else (offline renderer)', () => {
    const url = 'http://192.168.1.20:3000';
    const qr = renderConnectQr(url);
    const expected = encode(buildConnectLink(url), { ecc: 'M', border: 2 });
    // half-block rendering: two module rows per text row, one column per module
    const rows = qr.split('\n');
    expect(rows).toHaveLength(Math.ceil(expected.size / 2));
    expect(rows.every((r) => [...r].length === expected.size)).toBe(true);
    expect(qr).not.toMatch(/token|secret|admin/i);
    const ansi = renderConnectQr(url, { ansi: true }).split('\n');
    expect(ansi.every((r) => r.startsWith('\x1b[37;40m') && r.endsWith('\x1b[0m'))).toBe(true);
  });
});

describe('startup printout (BE-010)', () => {
  it('[SRS-8.1] LAN mode prints every URL with its link and a QR code', () => {
    const out = renderStartupBanner(info());
    for (const url of info().urls) {
      expect(out).toContain(`  ${url}`);
      expect(out).toContain(buildConnectLink(url));
      expect(out).toContain(renderConnectQr(url));
    }
    expect(out).toContain('_nexus._tcp');
    expect(out).not.toMatch(/token|password|bearer/i);
  });

  it('[NFR-SEC-07] loopback mode prints the plain URL, no QR code', () => {
    const out = renderStartupBanner(
      info({ lan: false, mdns: false, urls: ['http://127.0.0.1:3000'] }),
    );
    expect(out).toContain('  http://127.0.0.1:3000');
    expect(out).toContain('NEXUS_LAN=1');
    expect(out).not.toContain('nexus://');
    expect(out).not.toContain('\u2580');
  });

  it('[SRS-8.2] LAN mode without an address explains what to do; no mDNS line when not advertising', () => {
    const out = renderStartupBanner(info({ urls: [], mdns: false }));
    expect(out).toMatch(/no private IPv4 address/);
    expect(out).not.toContain('nexus://');
    const noMdns = renderStartupBanner(info({ mdns: false }));
    expect(noMdns).not.toContain('_nexus._tcp');
  });
});
