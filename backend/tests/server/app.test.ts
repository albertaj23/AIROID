import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HealthResponse } from '@nexus/contracts';
import { buildApp } from '../../src/server/app.js';
import { loadConfig, loadDotEnv, REPO_ROOT } from '../../src/server/config.js';

const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-web-'));
fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>Nexus</title>');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-data-'));
const config = { ...loadConfig({ NEXUS_DATA_DIR: dataDir }), webDistDir: webDir };
const app = await buildApp(config);

beforeAll(() => app.ready());
afterAll(() => app.close());

describe('server foundation', () => {
  it('[NFR-SEC-07] binds to loopback by default', () => {
    expect(loadConfig({}).host).toBe('127.0.0.1');
    expect(loadConfig({ NEXUS_LAN: '1' }).host).toBe('0.0.0.0');
  });
  it('[WBS-2.1.5] health endpoint matches the contract', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(HealthResponse.parse(res.json()).status).toBe('ok');
  });
  it('[SRS-6.4] serves the SPA for non-API routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/devices/abc' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>Nexus</title>');
  });
  it('[SRS-6.4] a web rebuild while the hub runs is served without a restart', async () => {
    // Vite writes new hashed names on every build; they did not exist when the hub started.
    fs.mkdirSync(path.join(webDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(webDir, 'assets', 'index-REBUILT.js'), 'export const x = 1;');
    const res = await app.inject({ method: 'GET', url: '/assets/index-REBUILT.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
  });
  it('[SRS-6.4] a missing asset is a 404, never index.html (which would leave a blank page)', async () => {
    for (const url of ['/assets/index-GONE.js', '/favicon-missing.png']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).not.toContain('<title>Nexus</title>');
    }
  });
  it('[SRS-6.4] index.html is never cached, so browsers pick up a rebuild', async () => {
    for (const url of ['/', '/devices/abc']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.headers['cache-control'], url).toBe('no-cache');
    }
  });
  it('[SRS-6.4] unknown API routes return a JSON 404', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});

describe('config', () => {
  it('[ADR-0005] command timeouts default and validate', () => {
    expect(loadConfig({}).commandTimeoutMs).toBe(5000);
    expect(loadConfig({ NEXUS_COMMAND_WAIT_MS: '2000' }).commandWaitMs).toBe(2000);
    expect(() => loadConfig({ NEXUS_COMMAND_TIMEOUT_MS: 'abc' })).toThrow(
      /NEXUS_COMMAND_TIMEOUT_MS/,
    );
  });

  it('[W4-carry] one data dir by default, whatever the current directory', () => {
    expect(loadConfig({}).dataDir).toBe(path.join(REPO_ROOT, 'data'));
    expect(fs.existsSync(path.join(REPO_ROOT, 'pnpm-workspace.yaml'))).toBe(true);
    expect(loadConfig({ NEXUS_DATA_DIR: 'rel/dir' }).dataDir).toBe(path.resolve('rel/dir'));
  });

  it('[W4-carry] .env is loaded; variables already set win over the file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-env-'));
    const file = path.join(dir, 'test.env');
    fs.writeFileSync(file, 'NEXUS_TEST_FROM_FILE=file\nNEXUS_TEST_PRESET=file\n');
    process.env.NEXUS_TEST_PRESET = 'env';
    try {
      expect(loadDotEnv({ NEXUS_ENV_FILE: file })).toBe(file);
      expect(process.env.NEXUS_TEST_FROM_FILE).toBe('file');
      expect(process.env.NEXUS_TEST_PRESET).toBe('env');
      expect(() => loadDotEnv({ NEXUS_ENV_FILE: path.join(dir, 'missing.env') })).toThrow(
        /NEXUS_ENV_FILE not found/,
      );
    } finally {
      delete process.env.NEXUS_TEST_FROM_FILE;
      delete process.env.NEXUS_TEST_PRESET;
    }
  });

  it('[W4-carry] a non-numeric NEXUS_SIM_SEED is rejected, not silently 0', async () => {
    await expect(buildApp(config, { env: { NEXUS_SIM_SEED: 'abc' } })).rejects.toThrow(
      /NEXUS_SIM_SEED must be an integer/,
    );
  });
});
