/**
 * SQLite implementation of the repository ports (BE-001, ADR-0007). Passes the shared contract
 * suite in tests/contract/repositories.contract.ts unchanged.
 *
 *   const h = openDatabase(databaseFile(config.dataDir));
 *   const repos = createSqliteRepositories(h);
 *
 * Transactions use better-sqlite3's own: a nested `transaction()` becomes a savepoint, and every
 * repository write on this connection joins the transaction that is open, so a state change and
 * its version bump commit together (ADR-0004).
 */
import type { Repositories } from '../../core/repositories.js';
import type { DatabaseHandle } from '../connection.js';
import {
  createAccountEventRepository,
  createAccountTokenRepository,
  createGoogleIdentityRepository,
  createSessionRepository,
  createUserRepository,
} from './accounts.js';
import { createAccessCodeRepository } from './access-codes.js';
import { createDeviceRepositories, type Tx } from './devices.js';
import { createCommandRepository, createEventRepository } from './history.js';
import { createNetworkRepository } from './networks.js';
import { createUdpKeyRepository } from './udp-keys.js';
import { createUserGroupRepository } from './user-groups.js';

export function createSqliteRepositories(handle: DatabaseHandle): Repositories {
  const { db, sqlite } = handle;
  const transaction: Tx = <T>(fn: () => T): T => sqlite.transaction(fn)();
  return {
    ...createDeviceRepositories(db, transaction),
    accessCodes: createAccessCodeRepository(db),
    networks: createNetworkRepository(db, transaction),
    commands: createCommandRepository(db),
    events: createEventRepository(db),
    users: createUserRepository(db),
    sessions: createSessionRepository(db),
    accountTokens: createAccountTokenRepository(db),
    googleIdentities: createGoogleIdentityRepository(db),
    accountEvents: createAccountEventRepository(db),
    udpKeys: createUdpKeyRepository(db),
    userGroups: createUserGroupRepository(db, transaction),
    transaction,
  };
}
