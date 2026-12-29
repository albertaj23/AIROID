import { describe, expect, it } from 'vitest';
import { silentLogger } from '../../../src/core/logger.js';
import { bonjourAdvertiser, type BonjourLike } from '../../../src/modules/network/index.js';

const AD = {
  name: 'Nexus hub (test)',
  type: 'nexus',
  protocol: 'tcp' as const,
  port: 3000,
  txt: { version: '0.1.0' },
};

function fakeBonjour(opts: { throwOnPublish?: boolean; throwOnUnpublish?: boolean } = {}) {
  const calls: string[] = [];
  let created = 0;
  const create = (onError: (err: unknown) => void): BonjourLike => {
    created++;
    onError(new Error('ignored: logged only'));
    return {
      publish(o) {
        if (opts.throwOnPublish) throw new Error('EADDRINUSE');
        calls.push(`publish ${o.type}/${o.protocol}:${o.port}`);
        return {};
      },
      unpublishAll(cb) {
        if (opts.throwOnUnpublish) throw new Error('socket closed');
        calls.push('unpublishAll');
        cb?.();
      },
      destroy(cb) {
        calls.push('destroy');
        cb?.();
      },
    };
  };
  return { create, calls, created: () => created };
}

describe('bonjour advertiser (BE-010, FR-DISC-03)', () => {
  it('[FR-DISC-03] creates the Bonjour instance lazily, publishes once, unpublishes and destroys it', async () => {
    const b = fakeBonjour();
    const adv = bonjourAdvertiser({ log: silentLogger, create: b.create });
    expect(b.created()).toBe(0); // no socket until publish
    expect(adv.publish(AD)).toBe(true);
    expect(adv.publish(AD)).toBe(true);
    expect(b.created()).toBe(1);
    expect(b.calls).toEqual(['publish nexus/tcp:3000']);
    await adv.unpublish();
    await adv.unpublish(); // no-op
    expect(b.calls).toEqual(['publish nexus/tcp:3000', 'unpublishAll', 'destroy']);
  });

  it('[SRS-8.3] a publish failure returns false and never throws (manual entry remains)', async () => {
    const b = fakeBonjour({ throwOnPublish: true });
    const adv = bonjourAdvertiser({ log: silentLogger, create: b.create });
    expect(adv.publish(AD)).toBe(false);
    await adv.unpublish();
    expect(b.calls).toEqual(['destroy']); // the half-open socket is released
  });

  it('[SRS-8.3] an unpublish failure is swallowed so shutdown completes', async () => {
    const b = fakeBonjour({ throwOnUnpublish: true });
    const adv = bonjourAdvertiser({ log: silentLogger, create: b.create });
    adv.publish(AD);
    await expect(adv.unpublish()).resolves.toBeUndefined();
  });
});
