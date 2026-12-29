import '../src/net-guard.setup.js';
import { describe, expect, it } from 'vitest';
import { isLocalUrl } from '../src/offline.js';

describe('[AC-10] offline scan URL classification', () => {
  it('treats loopback, data: and blob: URLs as local', () => {
    for (const u of [
      'http://127.0.0.1:3000/assets/index.js',
      'ws://127.0.0.1:3000/api/v1/ws',
      'http://localhost:5173/',
      'http://[::1]:3000/',
      'data:font/woff2;base64,AAAA',
      'blob:http://127.0.0.1:3000/1234',
      'about:blank',
    ])
      expect(isLocalUrl(u), u).toBe(true);
  });
  it('treats LAN, internet and unparsable URLs as external', () => {
    for (const u of [
      'https://fonts.googleapis.com/css2?family=Inter',
      'https://cdn.jsdelivr.net/npm/x',
      'http://192.168.1.20:3000/',
      'wss://ws.example.invalid/',
      'not a url',
    ])
      expect(isLocalUrl(u), u).toBe(false);
  });
});
