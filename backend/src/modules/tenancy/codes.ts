/**
 * Access codes (contract 2.3.0, ADR-0016), for the routes and the CLI. A code is 50 random bits,
 * returned by the call that makes it and never again: only HMAC-SHA256(key, kind + ':' + code) is
 * stored, under a key derived with HKDF from the hub's secret key, so a copy of the database alone
 * can't be searched for codes.
 */
import { createHmac, hkdfSync } from 'node:crypto';
import type { Clock } from '../../core/clock.js';
import { generateOneTimeCode, normaliseCode } from '../../core/codes.js';
import type { IdGen } from '../../core/ids.js';
import type { AccessCodeKind, AccessCodeRecord, Repositories } from '../../core/repositories.js';
import type { MasterKey } from '../../core/secretKey.js';

const HOUR_MS = 60 * 60 * 1000;
export const HUB_CODE_TTL_MS = 24 * HOUR_MS;
export const JOIN_CODE_DEFAULT_DAYS = 7;
export const JOIN_CODE_DEFAULT_USES = 10;
export const DAY_MS = 24 * HOUR_MS;

export interface IssuedCode {
  record: AccessCodeRecord;
  /** The only copy there will ever be. */
  code: string;
}

export function createAccessCodes(deps: {
  repos: Pick<Repositories, 'accessCodes' | 'transaction'>;
  master: MasterKey;
  clock: Clock;
  ids: IdGen;
}) {
  const { repos, master, clock, ids } = deps;
  let key: Buffer | undefined;
  const macKey = () =>
    (key ??= Buffer.from(
      hkdfSync('sha256', master.get(true)!, Buffer.alloc(0), 'nexus/access-code/1', 32),
    ));
  const mac = (kind: AccessCodeKind, typed: string) =>
    createHmac('sha256', macKey())
      .update(`${kind}:${normaliseCode(typed)}`)
      .digest('hex');

  const issue = (input: {
    kind: AccessCodeKind;
    networkId?: string;
    createdBy?: string;
    ttlMs: number;
    maxUses: number;
  }): IssuedCode =>
    repos.transaction(() => {
      const now = clock.now();
      const at = now.toISOString();
      // One usable join code per network: a new one replaces the old.
      if (input.networkId !== undefined) repos.accessCodes.revokeForNetwork(input.networkId, at);
      repos.accessCodes.purge(at);
      const code = generateOneTimeCode();
      const record: AccessCodeRecord = {
        id: ids.next('accessCode'),
        kind: input.kind,
        ...(input.networkId !== undefined ? { networkId: input.networkId } : {}),
        codeMac: mac(input.kind, code),
        ...(input.createdBy !== undefined ? { createdBy: input.createdBy } : {}),
        createdAt: at,
        expiresAt: new Date(now.getTime() + input.ttlMs).toISOString(),
        maxUses: input.maxUses,
        uses: 0,
      };
      repos.accessCodes.create(record);
      return { record, code };
    });

  return {
    issueHub: (createdBy?: string): IssuedCode =>
      issue({
        kind: 'hub',
        ...(createdBy !== undefined ? { createdBy } : {}),
        ttlMs: HUB_CODE_TTL_MS,
        maxUses: 1,
      }),

    issueJoin: (
      networkId: string,
      createdBy: string,
      opts: { maxUses?: number | undefined; expiresInDays?: number | undefined } = {},
    ): IssuedCode =>
      issue({
        kind: 'join',
        networkId,
        createdBy,
        ttlMs: (opts.expiresInDays ?? JOIN_CODE_DEFAULT_DAYS) * DAY_MS,
        maxUses: opts.maxUses ?? JOIN_CODE_DEFAULT_USES,
      }),

    /**
     * The usable code of this kind that was typed, or undefined. Malformed, unknown, wrong-kind,
     * expired, used-up and revoked all cost one MAC and one lookup and look the same.
     */
    find(kind: AccessCodeKind, typed: string): AccessCodeRecord | undefined {
      const record = repos.accessCodes.findByMac(mac(kind, typed));
      const usable =
        record?.kind === kind &&
        !record.revokedAt &&
        record.expiresAt > clock.nowIso() &&
        record.uses < record.maxUses;
      return usable ? record : undefined;
    },

    /** Counts one use; call inside the transaction that does what the code allows. */
    use: (id: string): boolean => repos.accessCodes.use(id, clock.nowIso()),
  };
}
export type AccessCodes = ReturnType<typeof createAccessCodes>;
