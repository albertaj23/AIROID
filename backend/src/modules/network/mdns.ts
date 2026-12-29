/**
 * mDNS/Bonjour advertisement of `_nexus._tcp` (BE-010, FR-DISC-03, SRS §8.3, ADR-0006).
 *
 * Only the network module may import bonjour-service (dependency-cruiser rule). The advertiser is
 * an injected port so unit tests never multicast; the Bonjour instance (which opens UDP 5353) is
 * created lazily on publish and destroyed on unpublish.
 */
import { Bonjour } from 'bonjour-service';
import type { Logger } from '../../core/logger.js';

export const MDNS_SERVICE_TYPE = 'nexus';

export interface MdnsAdvertisement {
  /** Instance name shown by browsers, e.g. "Nexus hub (my-mac)". */
  name: string;
  /** Service type without underscores: `nexus` → `_nexus._tcp`. */
  type: string;
  protocol: 'tcp';
  port: number;
  /** Non-secret metadata only (versions, API path). */
  txt: Record<string, string>;
}

export interface MdnsAdvertiser {
  /** Starts advertising; returns false if it could not (the hub keeps running without mDNS). */
  publish(ad: MdnsAdvertisement): boolean;
  unpublish(): Promise<void>;
}

/** The slice of bonjour-service the advertiser uses (a fake replaces it in tests). */
export interface BonjourLike {
  publish(opts: {
    name: string;
    type: string;
    protocol: 'tcp';
    port: number;
    txt: Record<string, string>;
  }): unknown;
  unpublishAll(callback?: () => void): void;
  destroy(callback?: () => void): void;
}

export interface BonjourAdvertiserOptions {
  log: Logger;
  /** Default: a real bonjour-service instance. */
  create?: (onError: (err: unknown) => void) => BonjourLike;
}

const realBonjour = (onError: (err: unknown) => void): BonjourLike =>
  new Bonjour({}, onError) as unknown as BonjourLike;

export function bonjourAdvertiser(opts: BonjourAdvertiserOptions): MdnsAdvertiser {
  const { log } = opts;
  const create = opts.create ?? realBonjour;
  let instance: BonjourLike | undefined;

  return {
    publish(ad) {
      if (instance) return true;
      try {
        instance = create((err) => log.warn({ err }, 'mDNS advertiser error'));
        instance.publish({
          name: ad.name,
          type: ad.type,
          protocol: ad.protocol,
          port: ad.port,
          txt: ad.txt,
        });
        log.info({ service: `_${ad.type}._${ad.protocol}`, port: ad.port }, 'mDNS advertising');
        return true;
      } catch (err) {
        log.warn({ err }, 'mDNS advertisement failed; manual address entry still works');
        try {
          instance?.destroy();
        } catch {
          // already broken; nothing left to release
        }
        instance = undefined;
        return false;
      }
    },
    async unpublish() {
      const b = instance;
      if (!b) return;
      instance = undefined;
      await new Promise<void>((resolve) => {
        try {
          b.unpublishAll(() => {
            try {
              b.destroy(() => resolve());
            } catch {
              resolve();
            }
          });
        } catch (err) {
          log.warn({ err }, 'mDNS unpublish failed');
          resolve();
        }
      });
    },
  };
}
