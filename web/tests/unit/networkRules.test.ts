/** WEB-010: who may manage what, where an account with no network goes, and code tidying. */
import type { User } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import { toApiError } from '../../src/api/errors';
import { belongsOnWelcome, canManage, hasNoNetwork } from '../../src/app/network';
import { ALL_NETWORKS, NetworkScopeStore } from '../../src/app/networkScope';
import { commonNetwork } from '../../src/components/groups/moveRules';
import { tidyAccessCode } from '../../src/lib/accessCode';
import { formErrorText } from '../../src/lib/formErrors';
import { accessFor, HOME, LAKE, member } from '../ui/networksWorld';

const owner = { role: 'admin' } as User;
const person = { role: 'member' } as User;

describe('useCanManage rules (FR-AUTH-01, plan 3)', () => {
  it('[FR-AUTH-01] the hub owner who is only a member of a network cannot manage it', () => {
    const access = accessFor([member(HOME, 'Home', 'member')]);
    expect(canManage(owner, access, HOME)).toBe(false);
    expect(canManage(owner, access, undefined)).toBe(false);
    expect(canManage(owner, accessFor([]), HOME)).toBe(false);
  });

  it('[FR-AUTH-01] a network admin who is not the hub owner manages that network only', () => {
    const access = accessFor([member(HOME, 'Home', 'admin'), member(LAKE, 'Lake', 'member')]);
    expect(canManage(person, access, HOME)).toBe(true);
    expect(canManage(person, access, LAKE)).toBe(false);
    expect(canManage(person, access, 'net_other')).toBe(false);
    expect(canManage(person, access, undefined)).toBe(true);
  });

  it('[FR-AUTH-01] a member and a pending admin manage nothing', () => {
    expect(canManage(person, accessFor([member(HOME, 'H')]), HOME)).toBe(false);
    expect(canManage(person, accessFor([member(HOME, 'H', 'admin', 'pending')]), HOME)).toBe(false);
  });

  it('[FR-AUTH-01] a hub that says nothing about networks keeps the earlier rule', () => {
    const access = { admin: true, deviceGroupIds: [] };
    expect(canManage(owner, access, undefined)).toBe(true);
    expect(canManage(person, access, undefined)).toBe(false);
  });
});

describe('where an account with no network goes (plan 5.1)', () => {
  const none = accessFor([member(HOME, 'H', 'member', 'pending')]);
  it('[FR-UI-01] a pending request is not a network', () => {
    expect(hasNoNetwork(none)).toBe(true);
    expect(hasNoNetwork(undefined)).toBe(false);
    expect(hasNoNetwork(accessFor([member(HOME, 'H')]))).toBe(false);
  });
  it('[FR-UI-01] everything goes to welcome except the account and the owner’s Users page', () => {
    for (const path of ['/', '/groups', '/events', '/devices/new', '/networks'])
      expect(belongsOnWelcome(path, person, none)).toBe(true);
    expect(belongsOnWelcome('/account', person, none)).toBe(false);
    expect(belongsOnWelcome('/admin/users', person, none)).toBe(true);
    expect(belongsOnWelcome('/admin/users', owner, none)).toBe(false);
  });
});

describe('codes, moves and the remembered choice', () => {
  it('[SEC-R05] a pasted code loses its dash and spaces and is upper case', () => {
    for (const raw of ['abcde-12345', 'ABCDE 12345', '  abcde12345  ', 'ab cde - 12345'])
      expect(tidyAccessCode(raw)).toBe('ABCDE12345');
    expect(tidyAccessCode('abcde-12345-extra')).toBe('ABCDE12345');
  });

  it('[FR-DEV-07] devices of two networks never make one group', () => {
    expect(commonNetwork([{ networkId: HOME }, { networkId: HOME }])).toEqual({ networkId: HOME });
    expect(commonNetwork([{ networkId: HOME }, { networkId: LAKE }])).toBe(false);
    expect(commonNetwork([{}])).toEqual({ networkId: undefined });
  });

  it('[FR-UI-01] the switcher choice is remembered per account', () => {
    localStorage.clear();
    new NetworkScopeStore().set('usr_a', HOME);
    const next = new NetworkScopeStore();
    expect(next.get('usr_a')).toBe(HOME);
    expect(next.get('usr_b')).toBe(ALL_NETWORKS);
    localStorage.clear();
  });

  it('[SEC-R05] a 429 says how long to wait', () => {
    const body = { error: { code: 'RATE_LIMITED', message: 'Too many requests', requestId: 'r' } };
    expect(formErrorText(toApiError(429, body, '30'))).toBe(
      'Too many attempts. Try again in 30 seconds.',
    );
    expect(formErrorText(toApiError(429, body, '3000'))).toBe(
      'Too many attempts. Try again in 50 minutes.',
    );
  });
});
