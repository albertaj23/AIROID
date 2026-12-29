import type { CommandRecord, GroupCommandResponse } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import type { UiDevice } from '../../src/api/tolerant';
import {
  groupResults,
  groupStatusSummary,
  planGroupActions,
  previewGroupAction,
  summarizeResults,
  type MemberResult,
} from '../../src/components/groups/groupModel';
import { devId, lightDevice, sensorDevice } from '../mocks/factories';

const light = (n: number, name = `Light ${n}`): UiDevice =>
  ({ ...lightDevice(), id: devId(n), name }) as unknown as UiDevice;
const sensor = (n: number): UiDevice =>
  ({ ...sensorDevice(), id: devId(n), name: `Sensor ${n}` }) as unknown as UiDevice;

const r = (state: MemberResult['state'], name = 'X', message?: string): MemberResult => ({
  deviceId: name,
  name,
  state,
  ...(message ? { message } : {}),
});

describe('planGroupActions', () => {
  it('offers only capabilities some member can write', () => {
    const plan = planGroupActions([light(1), light(2), sensor(3)]);
    expect(plan.power?.eligible).toBe(2);
    expect(plan.numeric.map((a) => [a.capability, a.eligible])).toEqual([['brightness', 2]]);
    expect(planGroupActions([sensor(3)])).toEqual({ numeric: [], enums: [] });
  });
});

describe('previewGroupAction', () => {
  it('describes the action and the skipped devices', () => {
    const p = previewGroupAction(
      [light(1), light(2), light(3), sensor(4), sensor(5)],
      'brightness',
      60,
      '%',
    );
    expect(p.text).toBe(
      "Sets brightness to 60% on 3 lights. 2 devices don't have brightness and are skipped.",
    );
    expect(p.needsConfirm).toBe(false);
  });
  it('words power and singular forms', () => {
    expect(previewGroupAction([light(1), sensor(2)], 'power', false).text).toBe(
      "Turns off 1 light. 1 device doesn't have power and is skipped.",
    );
  });
  it('asks for confirmation only above five devices', () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => light(n));
    expect(previewGroupAction(six.slice(0, 5), 'power', true).needsConfirm).toBe(false);
    expect(previewGroupAction(six, 'power', true).needsConfirm).toBe(true);
  });
  it('says so when nobody can do it', () => {
    expect(previewGroupAction([sensor(1)], 'power', true).eligible).toBe(0);
  });
});

describe('groupStatusSummary', () => {
  it('counts on, off and offline from reported state', () => {
    expect(groupStatusSummary([])).toBe('');
    const off = { ...light(2), status: 'offline' } as UiDevice;
    expect(groupStatusSummary([light(1), off])).toMatch(/1 offline$/);
  });
});

describe('summarizeResults', () => {
  it('never says done while a submitted member is waiting', () => {
    const s = summarizeResults([r('succeeded', 'A'), r('waiting', 'B'), r('waiting', 'C')]);
    expect(s.finished).toBe(false);
    expect(s.text).toBe('1 of 3 finished · 2 waiting');
    expect(s.text).not.toMatch(/done/);
    expect(summarizeResults([r('waiting', 'A')]).text).toBe('Sending to 1… · 1 waiting');
  });
  it('summarises a partial failure with the reason', () => {
    const items = [
      r('succeeded', 'A'),
      r('succeeded', 'B'),
      r('succeeded', 'C'),
      r('succeeded', 'D'),
      r('failed', 'Porch light', 'device offline'),
    ];
    const s = summarizeResults(items);
    expect(s.finished).toBe(true);
    expect(s.text).toBe('4 of 5 done · 1 failed (Porch light: device offline)');
  });
  it('counts skipped members and lists at most three failures', () => {
    const s = summarizeResults([
      r('succeeded', 'A'),
      r('skipped', 'S', 'no brightness'),
      r('failed', 'F1', 'x'),
      r('timed_out', 'F2', 'no answer in time'),
      r('rejected', 'F3', 'bad'),
      r('failed', 'F4', 'y'),
    ]);
    expect(s.text).toBe(
      '1 of 5 done · 4 failed (F1: x; F2: no answer in time; F3: bad and 1 more) · 1 skipped',
    );
  });
  it('is all done when everything succeeded, and handles nothing submitted', () => {
    expect(summarizeResults([r('succeeded', 'A'), r('succeeded', 'B')]).text).toBe('All 2 done');
    expect(summarizeResults([r('skipped', 'A')]).text).toBe('Nothing was sent · 1 skipped');
  });
});

describe('groupResults state machine', () => {
  const cmd = (id: string, deviceId: string, status: CommandRecord['status']): CommandRecord =>
    ({
      id: `cmd_${id}`,
      deviceId,
      request: { type: 'set', capability: 'power', value: false },
      status,
      createdAt: '2026-12-25T10:00:00.000Z',
      ...(status === 'failed'
        ? { error: { code: 'DEVICE_OFFLINE', message: 'Device is offline' } }
        : {}),
    }) as CommandRecord;
  const response = {
    groupId: 'grp_x',
    items: [
      { deviceId: 'a', outcome: 'submitted', command: cmd('1', 'a', 'pending') },
      { deviceId: 'b', outcome: 'submitted', command: cmd('2', 'b', 'pending') },
      { deviceId: 'c', outcome: 'skipped', reason: 'no_capability' },
    ],
  } as unknown as GroupCommandResponse;
  const names = (id: string) => id.toUpperCase();

  it('follows each member to its own final status', () => {
    const start = groupResults(response, {}, names, 'power');
    expect(start.map((i) => i.state)).toEqual(['waiting', 'waiting', 'skipped']);
    const later = groupResults(
      response,
      { cmd_1: cmd('1', 'a', 'succeeded'), cmd_2: cmd('2', 'b', 'failed') },
      names,
      'power',
    );
    expect(later.map((i) => i.state)).toEqual(['succeeded', 'failed', 'skipped']);
    expect(later[1]!.message).toBe('device offline');
    expect(later[2]!.message).toBe('no power');
    expect(summarizeResults(later).text).toBe(
      '1 of 2 done · 1 failed (B: device offline) · 1 skipped',
    );
  });
});
