/** /.well-known/assetlinks.json: the link between the online hub and the Android app. */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/server/config.js';
import { startSecurityHub } from './setup.js';

const URL = '/.well-known/assetlinks.json';
const fingerprint = () =>
  [...randomBytes(32)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');

describe('assetlinks', () => {
  it('names the Android app with the configured certificates, without a sign-in', async () => {
    const [a, b] = [fingerprint(), fingerprint()];
    const { androidCerts } = loadConfig({
      NEXUS_ANDROID_CERT_SHA256: ` ${a.toLowerCase()} , ${b}`,
    });
    const hub = await startSecurityHub({ config: { androidCerts: androidCerts! } });
    try {
      const res = await hub.inject({ method: 'GET', url: URL });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.json()).toEqual([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'com.nexus.android',
            sha256_cert_fingerprints: [a, b],
          },
        },
      ]);
    } finally {
      await hub.close();
    }
  });

  it('is not there when no certificate is set', async () => {
    expect(loadConfig({ NEXUS_ANDROID_CERT_SHA256: ' ' }).androidCerts).toBeUndefined();
    const hub = await startSecurityHub();
    try {
      expect((await hub.inject({ method: 'GET', url: URL })).statusCode).toBe(404);
    } finally {
      await hub.close();
    }
  });

  it.each(['abc', 'AA:BB', `${fingerprint()};${fingerprint()}`, `${fingerprint()},`])(
    'refuses to start with a malformed value (%#)',
    (value) => {
      expect(() => loadConfig({ NEXUS_ANDROID_CERT_SHA256: value })).toThrow(
        'NEXUS_ANDROID_CERT_SHA256',
      );
    },
  );
});
