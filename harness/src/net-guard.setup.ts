/**
 * Vitest setup for the network guard (HAR-002, AC10). Any suite opts in with
 *   test: { setupFiles: ['<path to>/harness/src/net-guard.setup.ts'] }
 * (backend/web: the coordinator wires their vitest configs; see docs/ledger-notes/HAR-002.md).
 *
 * Every test fails if it attempted a non-loopback connection, even when the code under test
 * swallowed the NetGuardError. Extra allowed hosts: NEXUS_NET_GUARD_ALLOW="host1,host2".
 */
import { afterEach } from 'vitest';
import { installNetGuard } from './net-guard.js';

const guard = installNetGuard({
  allowHosts: (process.env.NEXUS_NET_GUARD_ALLOW ?? '').split(',').filter(Boolean),
});

afterEach(() => {
  guard.assertClean();
});
