import '../../src/net-guard.setup.js';
import { describe, expect, it } from 'vitest';
import {
  analyzeStreams,
  classifyWsErrors,
  messageKey,
  propagationSamples,
  resultKey,
  updatedKey,
  windowKeys,
  type Keyed,
} from '../../src/load/analysis.js';

const upd = (deviceId: string, version: number): Keyed => ({
  type: 'device:updated',
  data: { state: { deviceId, version }, changed: [] },
});
const res = (id: string): Keyed => ({ type: 'command:result', data: { command: { id } } });
const changed = (id: string, rev: number): Keyed => ({
  type: 'device:changed',
  data: { device: { id, rev } },
});
const pong: Keyed = { type: 'pong', data: { nonce: 'n' } };

describe('realtime analysis', () => {
  it('[FR-RT-02] message keys ignore per-connection fields and skip non-broadcast types', () => {
    expect(messageKey('device:updated', upd('dev_a', 7).data)).toBe(updatedKey('dev_a', 7));
    expect(messageKey('command:result', res('cmd_1').data)).toBe(resultKey('cmd_1'));
    expect(messageKey('device:status', { deviceId: 'dev_a', status: 'online', version: 3 })).toBe(
      'status:dev_a:3',
    );
    expect(messageKey('device:changed', changed('dev_m', 2).data)).toBe('device:changed:dev_m:2');
    expect(messageKey('pong', {})).toBeUndefined();
    expect(messageKey('server:hello', {})).toBeUndefined();
    expect(messageKey('server:status', { status: 'ok' })).toBeUndefined();
  });

  it('[NFR-PERF-02] window keys: strictly between the start and end markers', () => {
    const isStart = (m: Keyed) =>
      m.type === 'device:changed' && messageKey(m.type, m.data)?.endsWith(':2') === true;
    const isEnd = (m: Keyed) =>
      m.type === 'device:changed' && messageKey(m.type, m.data)?.endsWith(':3') === true;
    const rx = [
      upd('d', 1),
      changed('m', 2),
      upd('d', 2),
      pong,
      res('c1'),
      changed('m', 3),
      upd('d', 3),
    ];
    expect(windowKeys(rx, isStart, isEnd)).toEqual([updatedKey('d', 2), resultKey('c1')]);
    expect(windowKeys(rx.slice(2), isStart, isEnd)).toBeUndefined(); // no start marker
    expect(windowKeys(rx.slice(0, 5), isStart, isEnd)).toBeUndefined(); // no end marker
  });

  it('[NFR-PERF-02][NFR-PERF-03] identical streams: nothing lost, no mismatch', () => {
    const s = ['a', 'b', 'c'];
    const r = analyzeStreams([s, [...s], [...s]], ['a', 'c']);
    expect(r).toMatchObject({ reference: 3, lost: 0, orderMismatches: 0, duplicates: 0 });
    expect(r.perClientMissing).toEqual([0, 0, 0]);
  });

  it('[NFR-PERF-02] a message one client missed is lost for that client only', () => {
    const r = analyzeStreams([
      ['a', 'b', 'c'],
      ['a', 'c'],
      ['a', 'b', 'c'],
    ]);
    expect(r.lost).toBe(1);
    expect(r.perClientMissing).toEqual([0, 1, 0]);
    expect(r.sampleMissing).toEqual(['b']);
    expect(r.orderMismatches).toBe(1);
  });

  it('[NFR-PERF-02] a message REST confirmed but no client received is lost for every client', () => {
    const r = analyzeStreams([['a'], ['a']], ['a', resultKey('cmd_x')]);
    expect(r.lost).toBe(2);
    expect(r.reference).toBe(2);
  });

  it('[FR-RT-05] reordering and duplicates are reported', () => {
    const r = analyzeStreams([
      ['a', 'b'],
      ['b', 'a'],
      ['a', 'a', 'b'],
    ]);
    expect(r.lost).toBe(0);
    expect(r.orderMismatches).toBe(2);
    expect(r.duplicates).toBe(1);
    expect(analyzeStreams([]).lost).toBe(0);
  });

  it('[NFR-PERF-02] propagation: one sample per client per probe; misses are counted', () => {
    const k1 = updatedKey('p', 4);
    const k2 = updatedKey('p', 6);
    const probes = [
      { key: k1, sentAt: 100 },
      { key: k2, sentAt: 200 },
    ];
    const arrivals = [
      new Map([
        [k1, 160],
        [k2, 275],
      ]),
      new Map([[k1, 180]]),
    ];
    const r = propagationSamples(probes, arrivals);
    expect(r.samples).toEqual([60, 80, 75]);
    expect(r.missing).toBe(1);
  });

  it('[NFR-PERF-03] WsConnection errors: seq gaps are counted apart from other errors', () => {
    const r = classifyWsErrors([
      'seq 5 after 3 (expected 4)',
      'device:updated seq 9 violates the contract: x',
      'bootId changed on one connection: a -> b',
      'seq 2 after start (expected 1)',
    ]);
    expect(r).toEqual({ seqGaps: 2, protocolErrors: 2 });
  });
});
