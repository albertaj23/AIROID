import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { databaseFile, openDatabase, type DatabaseHandle } from '../../src/database/connection.js';

const handles: DatabaseHandle[] = [];
const fresh = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-db-'));
  const h = openDatabase(databaseFile(dir));
  handles.push(h);
  return h;
};
afterEach(() => handles.splice(0).forEach((h) => h.close()));

const TS = '2026-12-23T10:15:30.123Z';

describe('database migrations (SRS §7)', () => {
  it('[SRS-7] creates every core table on a fresh database', () => {
    const { sqlite } = fresh();
    const tables = sqlite
      .prepare(
        "select name from sqlite_master where type='table' and name not like '\\_\\_%' escape '\\' and name not like 'sqlite_%'",
      )
      .all() as { name: string }[];
    expect(tables.map((t) => t.name).sort()).toEqual([
      'access_codes',
      'account_events',
      'account_tokens',
      'bridges',
      'commands',
      'device_capabilities',
      'device_events',
      'device_group_members',
      'device_groups',
      'device_states',
      'devices',
      'google_identities',
      'network_members',
      'networks',
      'sessions',
      'udp_device_keys',
      'user_group_grants',
      'user_group_members',
      'user_groups',
      'users',
    ]);
  });

  it('[NFR-REL-03] reopening applies nothing twice and keeps data', () => {
    const h = fresh();
    h.sqlite
      .prepare(
        "insert into users (id, username, password_hash, created_at) values ('usr_1','admin','x',?)",
      )
      .run(TS);
    h.close();
    const again = openDatabase(h.file);
    handles.push(again);
    expect(again.sqlite.prepare('select count(*) as n from users').get()).toEqual({ n: 1 });
  });

  it('runs in WAL mode with foreign keys enforced', () => {
    const { sqlite } = fresh();
    expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() =>
      sqlite
        .prepare(
          "insert into device_states (id, device_id, updated_at) values ('s1','dev_missing',?)",
        )
        .run(TS),
    ).toThrow(/FOREIGN KEY/);
  });

  it('[FR-DEV-05] deleting a device cascades to capabilities, state and memberships but keeps history', () => {
    const { sqlite } = fresh();
    const run = (q: string, ...a: unknown[]) => sqlite.prepare(q).run(...a);
    run(
      "insert into devices (id,name,type,adapter_type,created_at,updated_at,network_id) values ('d1','L','light','simulator',?,?,'net_00000000000000000000000001')",
      TS,
      TS,
    );
    run(
      "insert into device_capabilities (id,device_id,capability_name,capability_type,configuration,position) values ('c1','d1','power','boolean','{}',0)",
    );
    run("insert into device_states (id,device_id,updated_at) values ('s1','d1',?)", TS);
    run(
      "insert into device_groups (id,name,created_at,updated_at,network_id) values ('g1','G',?,?,'net_00000000000000000000000001')",
      TS,
      TS,
    );
    run("insert into device_group_members (group_id,device_id) values ('g1','d1')");
    run(
      "insert into device_events (id,device_id,event_type,timestamp) values ('e1','d1','device.registered',?)",
      TS,
    );
    run(
      "insert into commands (id,device_id,command_type,payload,execution_status,created_at) values ('k1','d1','set','{}','succeeded',?)",
      TS,
    );
    run("delete from devices where id='d1'");
    const count = (t: string) =>
      (sqlite.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n;
    expect([
      count('device_capabilities'),
      count('device_states'),
      count('device_group_members'),
    ]).toEqual([0, 0, 0]);
    expect([count('device_events'), count('commands'), count('device_groups')]).toEqual([1, 1, 1]);
  });

  it('enforces one state row per device and unique capability names per device', () => {
    const { sqlite } = fresh();
    const run = (q: string, ...a: unknown[]) => sqlite.prepare(q).run(...a);
    run(
      "insert into devices (id,name,type,adapter_type,created_at,updated_at,network_id) values ('d1','L','light','simulator',?,?,'net_00000000000000000000000001')",
      TS,
      TS,
    );
    run("insert into device_states (id,device_id,updated_at) values ('s1','d1',?)", TS);
    expect(() =>
      run("insert into device_states (id,device_id,updated_at) values ('s2','d1',?)", TS),
    ).toThrow(/UNIQUE/);
    run(
      "insert into device_capabilities (id,device_id,capability_name,capability_type,configuration,position) values ('c1','d1','power','boolean','{}',0)",
    );
    expect(() =>
      run(
        "insert into device_capabilities (id,device_id,capability_name,capability_type,configuration,position) values ('c2','d1','power','boolean','{}',1)",
      ),
    ).toThrow(/UNIQUE/);
  });
});
