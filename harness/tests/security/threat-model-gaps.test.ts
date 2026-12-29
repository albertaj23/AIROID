/**
 * QA-002: gaps the Wave 6 security review found in product code
 * (docs/security/WAVE6_THREAT_MODEL.md). An open gap is written as `it.fails` (asserts the safe
 * behaviour the product does not have yet); once fixed it becomes a normal `it`, as GAP-1 now is.
 */
import '../../src/net-guard.setup.js';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountLink, AccountTokenInfo, User } from '@nexus/contracts';
import { HubClient, type Credentials } from '../../src/client.js';
import { ensureHubBuilt } from '../../src/security/hub.js';
import { startHub, type HubProcess } from '../../src/server.js';

const pw = () => `pw-${randomBytes(12).toString('base64url')}`;
const ADMIN: Credentials = { username: 'owner', password: pw() };
const MEMBER: Credentials = { username: 'sam', password: pw() };
const EMAIL = 'sam@example.com';

let hub: HubProcess;
let token: string;

/** A member with an outstanding reset link who then changes their password themselves. */
beforeAll(async () => {
  ensureHubBuilt();
  hub = await startHub({ bootstrap: ADMIN, env: { NEXUS_MAIL_TRANSPORT: 'none' } });
  const admin = new HubClient(hub.url);
  await admin.login(ADMIN, 'android');
  const user = await admin.post('/users', { ...MEMBER, email: EMAIL, role: 'member' }, User);
  const reset = await admin.post(`/users/${user.id}/password-reset`, undefined, AccountLink);
  token = reset.link!.split('/').pop()!;
  const member = new HubClient(hub.url);
  await member.login(MEMBER, 'android');
  await member.post(
    '/auth/password',
    { currentPassword: MEMBER.password, newPassword: pw() },
    null,
  );
}, 240_000);
afterAll(async () => {
  await hub?.dispose();
});

const resetInfo = () =>
  new HubClient(hub.url).post('/auth/reset/info', { token }, AccountTokenInfo);

describe('Wave 6 review gaps', () => {
  it('[NFR-SEC-02] control: the setup left a well-formed reset token', () => {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  // GAP-1: changePassword (backend/src/modules/auth/accounts.ts) revokes other sessions but,
  // unlike resetUserPassword and disableUser, does not call repos.accountTokens.deleteForUser.
  // A reset link issued (or intercepted) earlier still takes over the account for up to 48 h.
  it('[NFR-SEC-02] GAP-1: changing your password voids outstanding reset links', async () => {
    await expect(resetInfo()).rejects.toMatchObject({ status: 410 });
  });
});
