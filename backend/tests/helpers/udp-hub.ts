/** A hub on the real composition root with UDP on, plus an admin and a member signed in. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InjectOptions } from 'fastify';
import {
  API_PREFIX,
  CommandRecord,
  Device,
  ServerInfo,
  UdpDeviceCredentials,
} from '@nexus/contracts';
import { createNexusApp } from '../../src/server/app.js';
import { loadConfig } from '../../src/server/config.js';

const PASSWORD = 'correct-horse-battery';

export async function startUdpHub(env: Record<string, string> = { NEXUS_UDP_PORT: '0' }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-udp-'));
  const fullEnv = {
    NEXUS_DATA_DIR: dataDir,
    NEXUS_BOOTSTRAP_USER: 'admin',
    NEXUS_BOOTSTRAP_PASSWORD: PASSWORD,
    ...env,
  };
  const config = { ...loadConfig(fullEnv), webDistDir: path.join(dataDir, 'no-web') };
  const hub = await createNexusApp(config, { env: fullEnv });

  const call = async (token: string | undefined, opts: InjectOptions) => {
    const res = await hub.app.inject({
      ...opts,
      url: `${API_PREFIX}${opts.url as string}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    return { status: res.statusCode, body: res.body, json: <T>() => res.json() as T };
  };
  const login = async (username: string, password: string) =>
    (
      await call(undefined, {
        method: 'POST',
        url: '/auth/login',
        payload: { username, password, clientType: 'android' },
      })
    ).json<{ token: string }>().token;
  const admin = await login('admin', PASSWORD);
  const api = (opts: InjectOptions) => call(admin, opts);

  return {
    ...hub,
    dataDir,
    config,
    env: fullEnv,
    api,
    call,
    login,
    async info(): Promise<ServerInfo> {
      return ServerInfo.parse((await api({ method: 'GET', url: '/server/info' })).json());
    },
    async provision(via: 'direct' | 'relay', name = 'Lamp'): Promise<UdpDeviceCredentials> {
      const res = await api({
        method: 'POST',
        url: '/devices/udp/provision',
        payload: { name, type: 'light', via },
      });
      if (res.status !== 201) throw new Error(`provision: ${res.status} ${res.body}`);
      return UdpDeviceCredentials.parse(res.json());
    },
    async device(id: string): Promise<Device> {
      return Device.parse((await api({ method: 'GET', url: `/devices/${id}` })).json());
    },
    /** Runs a command and returns its final record. */
    async command(id: string, capability: string, value: unknown): Promise<CommandRecord> {
      const res = await api({
        method: 'POST',
        url: `/devices/${id}/commands`,
        payload: { type: 'set', capability, value },
      });
      return CommandRecord.parse(res.json());
    },
    async dispose() {
      await hub.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
export type UdpHub = Awaited<ReturnType<typeof startUdpHub>>;
