import { describe, expect, it } from 'vitest';
import {
  arcPath,
  clamp,
  colorTempMix,
  dialAngle,
  dialTemp,
  lightConeOpacity,
  lightGlowBlur,
  plugFlowPeriodMs,
  polar,
  sensorRingFractions,
  snapToStep,
  speakerWaves,
  thermostatArc,
} from '../../src/components/objects/objectMath';

describe('light', () => {
  it('cone opacity is brightness/100 x 0.9, clamped', () => {
    expect(lightConeOpacity(0)).toBe(0);
    expect(lightConeOpacity(50)).toBeCloseTo(0.45);
    expect(lightConeOpacity(100)).toBeCloseTo(0.9);
    expect(lightConeOpacity(250)).toBeCloseTo(0.9);
    expect(lightConeOpacity(-5)).toBe(0);
  });
  it('treats a missing or non-finite brightness as 0', () => {
    expect(lightConeOpacity(undefined)).toBe(0);
    expect(lightConeOpacity(null)).toBe(0);
    expect(lightConeOpacity(Number.NaN)).toBe(0);
    expect(lightGlowBlur(undefined)).toBe(4);
  });
  it('glow blur is 4 + brightness/10', () => {
    expect(lightGlowBlur(0)).toBe(4);
    expect(lightGlowBlur(60)).toBe(10);
    expect(lightGlowBlur(100)).toBe(14);
    expect(lightGlowBlur(400)).toBe(14);
  });
  it('colour temperature mix runs 0 (warm) to 1 (cool)', () => {
    expect(colorTempMix(2700)).toBe(0);
    expect(colorTempMix(6500)).toBe(1);
    expect(colorTempMix(4600)).toBeCloseTo(0.5);
    expect(colorTempMix(1000)).toBe(0);
    expect(colorTempMix(9000)).toBe(1);
    expect(colorTempMix(undefined)).toBe(0);
  });
});

describe('plugFlowPeriodMs', () => {
  it('is still (null) at 0 W, below, and when unknown', () => {
    expect(plugFlowPeriodMs(0)).toBeNull();
    expect(plugFlowPeriodMs(-10)).toBeNull();
    expect(plugFlowPeriodMs(undefined)).toBeNull();
    expect(plugFlowPeriodMs(null)).toBeNull();
    expect(plugFlowPeriodMs(Number.NaN)).toBeNull();
  });
  it('is 400 ms at 2,000 W and above', () => {
    expect(plugFlowPeriodMs(2000)).toBe(400);
    expect(plugFlowPeriodMs(3680)).toBe(400);
  });
  it('interpolates and gets faster with more watts', () => {
    const slow = plugFlowPeriodMs(1)!;
    const mid = plugFlowPeriodMs(1000)!;
    const fast = plugFlowPeriodMs(1999)!;
    expect(slow).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(fast);
    expect(mid).toBeCloseTo(1400);
    expect(fast).toBeGreaterThan(400);
  });
});

describe('thermostatArc', () => {
  it('maps the dial scale 5..30 C onto -135..135 degrees', () => {
    expect(dialAngle(5)).toBe(-135);
    expect(dialAngle(30)).toBe(135);
    expect(dialAngle(17.5)).toBe(0);
    expect(dialAngle(-20)).toBe(-135);
    expect(dialAngle(99)).toBe(135);
    expect(dialTemp(0)).toBeCloseTo(17.5);
    expect(dialTemp(-300)).toBe(5);
    expect(dialTemp(300)).toBe(30);
  });
  it('arcs from the current temperature to the target, toned by mode', () => {
    expect(thermostatArc(19, 21, 'heat')).toEqual({
      startAngle: dialAngle(19),
      endAngle: dialAngle(21),
      tone: 'heat',
    });
    expect(thermostatArc(19, 21, 'eco').tone).toBe('eco');
    expect(thermostatArc(19, 21, 'off').tone).toBe('off');
    expect(thermostatArc(19, 21, 'something-new').tone).toBe('off');
    expect(thermostatArc(19, 21, undefined).tone).toBe('off');
  });
  it('degrades to a zero-length arc when readings are missing', () => {
    const noCurrent = thermostatArc(undefined, 21, 'heat');
    expect(noCurrent.startAngle).toBe(noCurrent.endAngle);
    const noTarget = thermostatArc(19, undefined, 'heat');
    expect(noTarget.startAngle).toBe(noTarget.endAngle);
    expect(thermostatArc(null, null, null)).toEqual({
      startAngle: -135,
      endAngle: -135,
      tone: 'off',
    });
  });
});

describe('sensorRingFractions', () => {
  it('outer is humidity, inner is temperature mapped -10..40 C', () => {
    expect(sensorRingFractions(-10, 0)).toEqual({ outer: 0, inner: 0 });
    expect(sensorRingFractions(40, 100)).toEqual({ outer: 1, inner: 1 });
    expect(sensorRingFractions(15, 45)).toEqual({ outer: 0.45, inner: 0.5 });
  });
  it('clamps out-of-range and treats missing as 0', () => {
    expect(sensorRingFractions(-40, 130)).toEqual({ outer: 1, inner: 0 });
    expect(sensorRingFractions(85, -5)).toEqual({ outer: 0, inner: 1 });
    expect(sensorRingFractions(undefined, undefined)).toEqual({ outer: 0, inner: 0 });
    expect(sensorRingFractions(Number.NaN, null)).toEqual({ outer: 0, inner: 0 });
  });
});

describe('speakerWaves', () => {
  it('is 0 when off, muted or silent', () => {
    expect(speakerWaves(80, false, false)).toBe(0);
    expect(speakerWaves(80, false, undefined)).toBe(0);
    expect(speakerWaves(80, true, true)).toBe(0);
    expect(speakerWaves(0, false, true)).toBe(0);
  });
  it('steps at 33/34 and 66/67', () => {
    expect(speakerWaves(1, false, true)).toBe(1);
    expect(speakerWaves(33, false, true)).toBe(1);
    expect(speakerWaves(34, false, true)).toBe(2);
    expect(speakerWaves(66, false, true)).toBe(2);
    expect(speakerWaves(67, false, true)).toBe(3);
    expect(speakerWaves(100, false, true)).toBe(3);
  });
  it('shows one wave for a powered speaker with no volume reading; an unreported mute is not muted', () => {
    expect(speakerWaves(undefined, undefined, true)).toBe(1);
    expect(speakerWaves(50, undefined, true)).toBe(2);
  });
});

describe('helpers', () => {
  it('clamp, snapToStep and geometry', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(snapToStep(20.26, 5, 30, 0.5)).toBe(20.5);
    expect(snapToStep(99, 5, 30, 0.5)).toBe(30);
    expect(snapToStep(7.4, 0, 100)).toBe(7);
    expect(polar(60, 60, 10, 0)).toEqual({ x: 60, y: 50 });
    expect(arcPath(60, 60, 10, -90, 90)).toBe('M50 60 A10 10 0 0 1 70 60');
    expect(arcPath(60, 60, 10, 0, 0)).toMatch(/^M60 50 A10 10 0 0 1 60 50$/);
  });
});
