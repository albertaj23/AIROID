import type os from 'node:os';
import type {
  InterfaceTable,
  MdnsAdvertisement,
  MdnsAdvertiser,
} from '../../../src/modules/network/index.js';

const v4 = (address: string, internal = false): os.NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal,
  cidr: `${address}/24`,
});
const v6 = (address: string, internal = false): os.NetworkInterfaceInfo => ({
  address,
  netmask: 'ffff:ffff:ffff:ffff::',
  family: 'IPv6',
  mac: '00:00:00:00:00:00',
  internal,
  cidr: `${address}/64`,
  scopeid: 0,
});

/** A Mac on Wi-Fi (en1) and USB Ethernet (en0), with VPN, AirDrop, bridge and VM interfaces. */
export const MACOS_TABLE: InterfaceTable = {
  lo0: [v4('127.0.0.1', true), v6('::1', true)],
  anpi0: [v6('fe80::1')],
  utun0: [v6('fe80::2')],
  utun4: [v4('10.8.0.2')],
  awdl0: [v6('fe80::3')],
  llw0: [v6('fe80::4')],
  bridge100: [v4('192.168.64.1')],
  vmnet8: [v4('172.16.33.1')],
  ipsec0: [v4('10.200.0.5')],
  en1: [v6('fe80::5'), v4('192.168.1.20')],
  en0: [v4('169.254.10.20'), v4('10.0.0.7')],
  en5: [v4('100.64.1.2')],
  ppp0: [v4('10.64.64.64')],
};

/** A Linux box on Ethernet with Docker, a veth pair, libvirt and WireGuard. */
export const LINUX_TABLE: InterfaceTable = {
  lo: [v4('127.0.0.1', true)],
  docker0: [v4('172.17.0.1')],
  'br-3f2a9c': [v4('172.18.0.1')],
  veth12ab: [v6('fe80::9')],
  virbr0: [v4('192.168.122.1')],
  wg0: [v4('10.66.0.2')],
  wlp2s0: [v4('172.20.10.3')],
  eth0: [v4('192.168.0.42'), v4('8.8.4.4')],
  enp3s0: [v4('10.1.2.3')],
};

/** An iPhone hotspot client: one Wi-Fi address only. */
export const HOTSPOT_TABLE: InterfaceTable = {
  lo0: [v4('127.0.0.1', true)],
  en0: [v4('172.20.10.4')],
};

export const OFFLINE_TABLE: InterfaceTable = { lo0: [v4('127.0.0.1', true)] };

export interface FakeAdvertiser extends MdnsAdvertiser {
  published: MdnsAdvertisement[];
  unpublished: number;
  active: boolean;
}

export function fakeAdvertiser(ok = true): FakeAdvertiser {
  const f: FakeAdvertiser = {
    published: [],
    unpublished: 0,
    active: false,
    publish(ad) {
      f.published.push(ad);
      f.active = ok;
      return ok;
    },
    async unpublish() {
      f.unpublished++;
      f.active = false;
    },
  };
  return f;
}

/** Mutable interface source: tests swap the table to simulate Wi-Fi changes. */
export function switchableInterfaces(initial: InterfaceTable) {
  let table = initial;
  return {
    source: () => table,
    set(next: InterfaceTable) {
      table = next;
    },
  };
}
