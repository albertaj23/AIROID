/**
 * Startup printout (BE-010). Printed to stdout by backend/src/index.ts, not through the JSON
 * logger, so a person at the terminal can read the URLs and scan the pairing QR codes.
 * Contains hub URLs only (never a token, username or secret).
 */
import type { ServerInfo } from '@nexus/contracts';
import { buildConnectLink, renderConnectQr } from './connect-link.js';

export interface BannerOptions {
  /** Draw QR codes with ANSI colours (true when stdout is a TTY). */
  ansi?: boolean;
}

export function renderStartupBanner(info: ServerInfo, opts: BannerOptions = {}): string {
  const lines: string[] = ['', `Nexus ${info.version} is running.`];
  if (!info.lan) {
    lines.push('Local-only mode (NFR-SEC-07): reachable from this Mac only.');
    for (const url of info.urls) lines.push(`  ${url}`);
    lines.push('Set NEXUS_LAN=1 to let phones on your Wi-Fi or hotspot connect.', '');
    return lines.join('\n');
  }
  if (info.urls.length === 0) {
    lines.push(
      'LAN mode is on, but this Mac has no private IPv4 address on Wi-Fi or Ethernet yet.',
      'Join a Wi-Fi network or hotspot; the hub keeps watching and announces new addresses.',
      '',
    );
    return lines.join('\n');
  }
  lines.push(
    'LAN mode: open one of these addresses on your phone, or scan its QR code in the Nexus app.',
  );
  if (info.mdns) lines.push('Also advertised on the network as _nexus._tcp (mDNS/Bonjour).');
  for (const url of info.urls) {
    lines.push('', `  ${url}`, `  ${buildConnectLink(url)}`, renderConnectQr(url, opts));
  }
  lines.push(
    '',
    'If the phone cannot connect, allow incoming connections for Node in the macOS firewall',
    'and make sure the Wi-Fi/hotspot does not isolate clients.',
    '',
  );
  return lines.join('\n');
}
