import { monotonicFactory } from 'ulid';
import { ID_PREFIX, type IdKind } from '@nexus/contracts';
import type { Clock } from './clock.js';

/** Generates prefixed ULID ids (FR-DEV-02). */
export interface IdGen {
  next(kind: IdKind): string;
}

/** Production ids: monotonic ULIDs, so ids sort in creation order (used as paging cursors). */
export function ulidIdGen(clock: Clock): IdGen {
  const ulid = monotonicFactory();
  return { next: (kind) => `${ID_PREFIX[kind]}_${ulid(clock.now().getTime())}` };
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Test ids: valid, readable and strictly increasing (…0001, …0002). */
export class SequentialIdGen implements IdGen {
  private n = 0;
  next(kind: IdKind): string {
    let x = ++this.n;
    let body = '';
    for (let i = 0; i < 26; i++) {
      body = CROCKFORD[x % 32] + body;
      x = Math.floor(x / 32);
    }
    return `${ID_PREFIX[kind]}_${body}`;
  }
}
