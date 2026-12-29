import { describe, expect, it } from 'vitest';
import {
  isExcludedInterface,
  isPrivateIPv4,
  lanAddresses,
  lanUrls,
  systemInterfaces,
} from '../../../src/modules/network/index.js';
import { HOTSPOT_TABLE, LINUX_TABLE, MACOS_TABLE, OFFLINE_TABLE } from './fixtures.js';

describe('LAN interface filter (BE-010)', () => {
  it('[SRS-8.1] macOS table: only private IPv4 on en*, en0 before en1; VPN/AirDrop/bridge/VM excluded', () => {
    expect(lanAddresses(MACOS_TABLE)).toEqual([
      { iface: 'en0', address: '10.0.0.7' },
      { iface: 'en1', address: '192.168.1.20' },
    ]);
    expect(lanUrls(MACOS_TABLE, 3000)).toEqual([
      'http://10.0.0.7:3000',
      'http://192.168.1.20:3000',
    ]);
  });

  it('[SRS-8.1][NFR-PORT-03] Linux table: docker0/br-*/veth/virbr/wg excluded, en* first, public address dropped', () => {
    expect(lanAddresses(LINUX_TABLE)).toEqual([
      { iface: 'enp3s0', address: '10.1.2.3' },
      { iface: 'eth0', address: '192.168.0.42' },
      { iface: 'wlp2s0', address: '172.20.10.3' },
    ]);
  });

  it('[SRS-8.2] hotspot client address is offered; no LAN address when offline', () => {
    expect(lanUrls(HOTSPOT_TABLE, 4000)).toEqual(['http://172.20.10.4:4000']);
    expect(lanUrls(OFFLINE_TABLE, 4000)).toEqual([]);
    expect(lanUrls({}, 4000)).toEqual([]);
  });

  it('[SRS-8.1] orders en interfaces numerically and removes duplicate addresses', () => {
    const t = {
      en10: [{ ...MACOS_TABLE.en1![1]!, address: '192.168.5.10' }],
      en2: [{ ...MACOS_TABLE.en1![1]!, address: '192.168.5.2' }],
      wlan0: [{ ...MACOS_TABLE.en1![1]!, address: '192.168.5.2' }],
      eth1: undefined,
    };
    expect(lanAddresses(t).map((a) => a.iface)).toEqual(['en2', 'en10']);
  });

  it('[SRS-8.1] private range boundaries (RFC 1918 only)', () => {
    for (const ok of ['10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.1', '192.168.0.1'])
      expect(isPrivateIPv4(ok), ok).toBe(true);
    for (const no of [
      '127.0.0.1',
      '169.254.1.1',
      '172.15.0.1',
      '172.32.0.1',
      '192.169.0.1',
      '100.64.0.1',
      '8.8.8.8',
      '10.0.0',
      '10.0.0.256',
      'fe80::1',
      '',
    ])
      expect(isPrivateIPv4(no), no).toBe(false);
  });

  it('[SRS-8.1] virtual interface names are excluded case-insensitively; real ones are not', () => {
    for (const n of ['utun3', 'IPSEC0', 'ppp0', 'tun0', 'tap1', 'vmnet1', 'vboxnet0'])
      expect(isExcludedInterface(n), n).toBe(true);
    for (const n of ['docker0', 'veth9', 'llw0', 'awdl0', 'anpi1', 'lo0'])
      expect(isExcludedInterface(n), n).toBe(true);
    for (const n of ['en0', 'en1', 'eth0', 'wlan0', 'wlp2s0', 'enp3s0'])
      expect(isExcludedInterface(n), n).toBe(false);
  });

  it('[SRS-8.2] Mac Internet Sharing: the bridge address is offered last; the VM bridge range is not', () => {
    const sharing = {
      ...MACOS_TABLE,
      bridge101: [{ ...MACOS_TABLE.en1![1]!, address: '192.168.2.1' }],
    };
    expect(lanAddresses(sharing)).toEqual([
      { iface: 'en0', address: '10.0.0.7' },
      { iface: 'en1', address: '192.168.1.20' },
      { iface: 'bridge101', address: '192.168.2.1' },
    ]);
    // MACOS_TABLE's bridge100 is 192.168.64.1 (Apple virtualization) and stays excluded.
    expect(lanAddresses(MACOS_TABLE).some((a) => a.iface.startsWith('bridge'))).toBe(false);
    // A Mac whose only network is the hotspot it shares still offers that address.
    expect(lanUrls({ lo0: MACOS_TABLE.lo0, bridge100: sharing.bridge101 }, 3000)).toEqual([
      'http://192.168.2.1:3000',
    ]);
    expect(isExcludedInterface('bridge100')).toBe(false);
  });

  it('[SRS-8.1] the system source returns a table (smoke, no assumptions about this host)', () => {
    expect(typeof systemInterfaces()).toBe('object');
  });
});
