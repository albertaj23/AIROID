import { describe, expect, it } from 'vitest';
import {
  FAIL_FLASH_MS,
  MAX_SATELLITES,
  PULSE_MS,
  irisState,
  type IrisInput,
} from '../../src/components/brand/irisState';

const base: IrisInput = {
  sync: 'online',
  onlineCount: 3,
  passwordActive: false,
  reducedMotion: false,
  now: 10_000,
};
const v = (o: Partial<IrisInput> = {}) => irisState({ ...base, ...o });

describe('irisState: 6.3 behaviour states', () => {
  it('live: gradient ring turns in 40 s, glows, open lids, full colour', () => {
    expect(v()).toMatchObject({
      ringColor: 'gradient',
      ringSpinSeconds: 40,
      breathing: false,
      saturation: 1,
      lids: 'open',
      glow: true,
      satellites: 3,
    });
  });

  it.each(['reconnecting', 'connecting'] as const)(
    '%s: saffron ring, no rotation, breathing, no glow',
    (sync) => {
      expect(v({ sync })).toMatchObject({
        ringColor: 'saffron',
        ringSpinSeconds: null,
        breathing: true,
        lids: 'open',
        glow: false,
      });
    },
  );

  it.each(['offline', 'unauthenticated'] as const)(
    '%s: desaturated, still, half-closed lids, no dots',
    (sync) => {
      expect(v({ sync })).toMatchObject({
        ringColor: 'fog',
        ringSpinSeconds: null,
        breathing: false,
        saturation: 0.15,
        lids: 'half',
        glow: false,
        satellites: 0,
      });
    },
  );

  it.each(['restart', 'gap'] as const)('resynced notice (%s): one blink and a wave', (notice) => {
    expect(v({ notice }).noticeBlink).toBe(true);
    expect(v().noticeBlink).toBe(false);
  });

  it('command succeeded: the pupil dilates for 400 ms, then rests', () => {
    const at = 9_900;
    expect(v({ lastCommand: { result: 'ok', at } }).pupilPulse).toBe('dilate');
    expect(v({ lastCommand: { result: 'ok', at: 10_000 - PULSE_MS } }).pupilPulse).toBeNull();
    expect(v({ lastCommand: { result: 'ok', at } }).ringColor).toBe('gradient');
  });

  it('command failed: the pupil contracts and the ring flashes rose once', () => {
    const r = v({ lastCommand: { result: 'fail', at: 9_900 } });
    expect(r.pupilPulse).toBe('contract');
    expect(r.ringColor).toBe('rose');
    const later = v({ lastCommand: { result: 'fail', at: 10_000 - FAIL_FLASH_MS } });
    expect(later.ringColor).toBe('gradient');
    expect(later.pupilPulse).toBeNull();
  });
});

describe('irisState: 6.4 interaction', () => {
  it('password field active: lids close, also when offline', () => {
    expect(v({ passwordActive: true }).lids).toBe('closed');
    expect(v({ passwordActive: true, sync: 'offline' }).lids).toBe('closed');
    expect(v({ passwordActive: false, sync: 'offline' }).lids).toBe('half');
  });
});

describe('irisState: satellites', () => {
  it('equal the online count and are capped at 12', () => {
    expect(v({ onlineCount: 0 }).satellites).toBe(0);
    expect(v({ onlineCount: 5 }).satellites).toBe(5);
    expect(v({ onlineCount: 12 }).satellites).toBe(12);
    expect(v({ onlineCount: 40 }).satellites).toBe(MAX_SATELLITES);
    expect(v({ onlineCount: -2 }).satellites).toBe(0);
  });
});

describe('irisState: reduced motion', () => {
  const r = (o: Partial<IrisInput> = {}) => v({ reducedMotion: true, ...o });
  it('is still: no spin, breathing, pulse or blink', () => {
    expect(r()).toMatchObject({ ringSpinSeconds: null, breathing: false, pupilPulse: null });
    expect(r({ sync: 'reconnecting' }).breathing).toBe(false);
    expect(r({ lastCommand: { result: 'ok', at: 9_950 } }).pupilPulse).toBeNull();
    expect(r({ notice: 'gap' }).noticeBlink).toBe(false);
  });
  it('colour still follows the state, and lids still close for passwords', () => {
    expect(r().ringColor).toBe('gradient');
    expect(r({ sync: 'reconnecting' }).ringColor).toBe('saffron');
    expect(r({ sync: 'offline' })).toMatchObject({
      ringColor: 'fog',
      saturation: 0.15,
      lids: 'half',
    });
    expect(r({ lastCommand: { result: 'fail', at: 9_950 } }).ringColor).toBe('rose');
    expect(r({ passwordActive: true }).lids).toBe('closed');
  });
});
