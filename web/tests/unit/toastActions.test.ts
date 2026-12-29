import { describe, expect, it, vi } from 'vitest';
import { ACTION_TTL_MS, ToastStore } from '../../src/lib/toasts';

describe('toast actions', () => {
  it('keeps a toast with an action for 8 seconds, others for the usual time', () => {
    const delays: number[] = [];
    const store = new ToastStore({
      setTimeout: (_fn, ms) => delays.push(ms),
      clearTimeout: () => undefined,
    });
    store.push('success', 'Moved', undefined, { action: { label: 'Undo', run: vi.fn() } });
    store.push('info', 'Hello');
    expect(delays).toEqual([ACTION_TTL_MS, 6000]);
    expect(store.getSnapshot()[0]!.action!.label).toBe('Undo');
  });
});
