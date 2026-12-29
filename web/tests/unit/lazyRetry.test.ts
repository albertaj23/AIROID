/** UI6-02: a failed dynamic import can be tried again. */
import { describe, expect, it, vi } from 'vitest';
import { chunkUrlOf, retryingImport } from '../../src/lib/lazyRetry';

const ORIGIN = 'http://hub.test';
const failure = (url: string) =>
  new TypeError(`Failed to fetch dynamically imported module: ${url}`);

describe('chunkUrlOf (UI6-02)', () => {
  it('reads the chunk URL from the Chrome and Firefox messages', () => {
    const url = `${ORIGIN}/assets/EventsPage-abc.js`;
    expect(chunkUrlOf(failure(url), ORIGIN)).toBe(url);
    expect(
      chunkUrlOf(
        new TypeError(`error loading dynamically imported module: ${url}?retry=2`),
        ORIGIN,
      ),
    ).toBe(url);
  });

  it('ignores anything that is not a chunk of this app', () => {
    for (const e of [
      failure('http://elsewhere.test/assets/x.js'),
      failure(`${ORIGIN}/api/v1/x.js`),
      failure('not a url'),
      new TypeError('Importing a module script failed.'),
      'text',
    ])
      expect(chunkUrlOf(e, ORIGIN)).toBeUndefined();
  });
});

describe('retryingImport (UI6-02)', () => {
  const url = `${ORIGIN}/assets/Page-abc.js`;

  it('calls the loader again after a rejection', async () => {
    const load = vi.fn().mockRejectedValueOnce(failure(url)).mockResolvedValue('module');
    const importUrl = vi.fn();
    const run = retryingImport(load, { origin: ORIGIN, importUrl });
    await expect(run()).rejects.toThrow('Failed to fetch');
    await expect(run()).resolves.toBe('module');
    expect(load).toHaveBeenCalledTimes(2);
    expect(importUrl).not.toHaveBeenCalled();
  });

  it('asks for a new URL when the engine keeps the failure', async () => {
    const load = vi.fn().mockRejectedValue(failure(url));
    const importUrl = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue('fresh');
    const run = retryingImport(load, { origin: ORIGIN, importUrl });
    await expect(run()).rejects.toThrow('Failed to fetch');
    await expect(run()).rejects.toThrow('Failed to fetch'); // hub still down: the original error
    await expect(run()).resolves.toBe('fresh');
    expect(importUrl.mock.calls).toEqual([[`${url}?retry=1`], [`${url}?retry=2`]]);
  });

  it('only retries the loader when the error names no URL (Safari)', async () => {
    const load = vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'));
    const importUrl = vi.fn();
    const run = retryingImport(load, { origin: ORIGIN, importUrl });
    await expect(run()).rejects.toThrow();
    await expect(run()).rejects.toThrow();
    expect(importUrl).not.toHaveBeenCalled();
  });
});
