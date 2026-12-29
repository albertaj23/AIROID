import { act, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHARGE_MS,
  HINT,
  SlideToConfirm,
  SUCCESS_RESET_MS,
  type SlideToConfirmProps,
} from '../../src/components/ui/SlideToConfirm';

/** Width 256 px: 200 px of travel. */
function setup(props: Partial<SlideToConfirmProps> = {}) {
  const onConfirm = props.onConfirm ?? vi.fn(() => Promise.resolve());
  const view = render(
    <MotionConfig reducedMotion="always">
      <SlideToConfirm label="Slide to delete" tone="danger" {...props} onConfirm={onConfirm} />
    </MotionConfig>,
  );
  const slide = screen.getByRole('button', { name: 'Slide to delete' });
  slide.getBoundingClientRect = () => ({ width: 256 }) as DOMRect;
  const at = () => Number(slide.style.getPropertyValue('--p') || 0);
  return { slide, onConfirm, at, ...view };
}

/** Pointer events 500 ms apart, so no step counts as a flick unless `ms` says so. */
function pointer(el: Element, type: 'Down' | 'Move' | 'Up', x: number, t: number) {
  const event = new PointerEvent(`pointer${type.toLowerCase()}`, {
    bubbles: true,
    clientX: x,
    pointerId: 1,
    button: 0,
  });
  // React reads a zero timeStamp as "now", so the clock starts at 1000.
  Object.defineProperty(event, 'timeStamp', { value: 1000 + t });
  fireEvent(el, event);
}

function drag(el: Element, to: number, ms = 500) {
  pointer(el, 'Down', 0, 0);
  pointer(el, 'Move', to, ms);
  pointer(el, 'Up', to, ms + 1);
}

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('SlideToConfirm (design 21.1)', () => {
  it('is one focusable button named by its label and described by the hint', () => {
    const { slide } = setup();
    expect(slide).toHaveAttribute('tabindex', '0');
    expect(slide).toHaveAccessibleDescription(HINT);
  });

  it('confirms when dragged to the end', async () => {
    const { slide, onConfirm } = setup();
    drag(slide, 190);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await tick(0);
  });

  it('turns the target solid at 70 %, and an early release springs back', () => {
    const { slide, onConfirm, at } = setup();
    pointer(slide, 'Down', 0, 0);
    pointer(slide, 'Move', 150, 500);
    expect(slide).toHaveAttribute('data-armed', 'true');
    expect(at()).toBeCloseTo(0.875);
    pointer(slide, 'Up', 150, 1000);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(at()).toBe(0);
    expect(slide).not.toHaveAttribute('data-armed');
  });

  it('confirms a fast flick past 60 %, not a slow drag to the same place', async () => {
    const slow = setup();
    drag(slow.slide, 130, 500);
    expect(slow.onConfirm).not.toHaveBeenCalled();
    drag(slow.slide, 130, 50);
    expect(slow.onConfirm).toHaveBeenCalledTimes(1);
    await tick(0);
  });

  it('a cancelled pointer and a plain mouse click do nothing', () => {
    const { slide, onConfirm, at } = setup();
    pointer(slide, 'Down', 0, 0);
    pointer(slide, 'Move', 200, 500);
    fireEvent.pointerCancel(slide, { pointerId: 1 });
    fireEvent.click(slide, { detail: 1 });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(at()).toBe(0);
  });

  it('Enter and Space confirm after the charge; releasing early cancels', async () => {
    const { slide, onConfirm, at } = setup();
    fireEvent.keyDown(slide, { key: 'Enter' });
    expect(slide).toHaveAttribute('data-charging', 'true');
    await tick(CHARGE_MS - 1);
    fireEvent.keyUp(slide, { key: 'Enter' });
    await tick(CHARGE_MS);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(at()).toBe(0);
    fireEvent.keyDown(slide, { key: ' ' });
    fireEvent.keyDown(slide, { key: ' ', repeat: true });
    await tick(CHARGE_MS);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('leaving the control or unmounting it cancels the charge', async () => {
    const a = setup();
    fireEvent.keyDown(a.slide, { key: 'Enter' });
    fireEvent.blur(a.slide);
    await tick(CHARGE_MS);
    fireEvent.keyDown(a.slide, { key: 'Enter' });
    a.unmount();
    await tick(CHARGE_MS);
    expect(a.onConfirm).not.toHaveBeenCalled();
  });

  it('arrows nudge by 20 %, Home returns, End confirms', async () => {
    const { slide, onConfirm, at } = setup();
    fireEvent.keyDown(slide, { key: 'ArrowRight' });
    fireEvent.keyDown(slide, { key: 'ArrowRight' });
    expect(at()).toBeCloseTo(0.4);
    fireEvent.keyDown(slide, { key: 'ArrowLeft' });
    expect(at()).toBeCloseTo(0.2);
    fireEvent.keyDown(slide, { key: 'Home' });
    expect(at()).toBe(0);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.keyDown(slide, { key: 'End' });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await tick(0);
  });

  it('a screen reader activation (click without a pointer) confirms after the charge', async () => {
    const { slide, onConfirm } = setup();
    fireEvent.click(slide, { detail: 0 });
    await tick(CHARGE_MS);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('shows loading (inert), then success, then resets after 1.5 s', async () => {
    let done = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((r) => (done = r)));
    const { slide } = setup({ onConfirm, loadingLabel: 'Deleting…', successLabel: 'Deleted' });
    fireEvent.keyDown(slide, { key: 'End' });
    expect(slide).toHaveAttribute('data-status', 'loading');
    expect(slide).toHaveAttribute('aria-disabled', 'true');
    expect(slide).toHaveTextContent('Deleting…');
    expect(slide.querySelector('.spinner')).not.toBeNull();
    fireEvent.keyDown(slide, { key: 'End' });
    drag(slide, 200);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => done());
    expect(slide).toHaveAttribute('data-status', 'success');
    expect(slide).toHaveTextContent('Deleted');
    await tick(SUCCESS_RESET_MS);
    expect(slide).toHaveAttribute('data-status', 'idle');
    expect(slide).toHaveTextContent('Slide to delete');
  });

  it('shows the error, springs back and can be retried', async () => {
    const onConfirm = vi.fn(() => Promise.reject(new Error('The hub said no')));
    const { slide, at } = setup({ onConfirm });
    fireEvent.keyDown(slide, { key: 'End' });
    await tick(0);
    expect(slide).toHaveAttribute('data-status', 'error');
    expect(slide).toHaveTextContent('The hub said no');
    expect(at()).toBe(0);
    fireEvent.keyDown(slide, { key: 'End' });
    expect(onConfirm).toHaveBeenCalledTimes(2);
    await tick(0);
  });

  it('reduced motion: the thumb jumps to the end and back, with no frames in between', () => {
    const { slide, at } = setup();
    fireEvent.keyDown(slide, { key: 'Enter' });
    expect(at()).toBe(1);
    fireEvent.keyUp(slide, { key: 'Enter' });
    expect(at()).toBe(0);
  });

  it('with motion on, the thumb travels during the charge instead of jumping', () => {
    render(<SlideToConfirm label="Slide to go" onConfirm={() => Promise.resolve()} />);
    const slide = screen.getByRole('button', { name: 'Slide to go' });
    fireEvent.keyDown(slide, { key: 'Enter' });
    expect(Number(slide.style.getPropertyValue('--p') || 0)).toBeLessThan(1);
    fireEvent.keyUp(slide, { key: 'Enter' });
  });
});
