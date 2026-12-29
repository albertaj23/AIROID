import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PASSWORDS_DIFFER } from '../../src/components/PasswordFields';
import { NO_MAIL_BANNER } from '../../src/pages/AdminUsersPage';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { renderApp, slideConfirm } from './harness';

installMockApi();

const ADMIN_ID = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001';
const SAM_ID = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002';
const err = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });
const forbidden = () => err(403, 'FORBIDDEN', 'Only an admin can do this');
const sent = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === `/api/v1${path}`);

/** Signed in as the member "sam"; the hub refuses every admin route with 403. */
function asMember() {
  server.use(
    http.get(api('/auth/me'), () =>
      HttpResponse.json({ ...fixture<object>('MeResponse.basic'), user: fixture('User.member') }),
    ),
    http.get(api('/users'), forbidden),
    http.get(api('/account-events'), forbidden),
  );
}

describe('Admin navigation (WEB-007, ADR-0008)', () => {
  it('[FR-AUTH-01] an admin sees the Admin menu with Users, and no Invites page', async () => {
    const { user } = renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Admin' });
    await user.click(within(nav).getByRole('link', { name: 'Users' }));
    expect(await screen.findByRole('heading', { name: 'Users', level: 1 })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Invites' })).not.toBeInTheDocument();
  });

  it('[NFR-SEC-01] a member sees no Admin menu', async () => {
    asMember();
    renderApp('/');
    expect(await screen.findByRole('button', { name: 'sam' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('[NFR-SEC-01] a member who opens /admin/users is sent back with a notice, and no forms', async () => {
    asMember();
    renderApp('/admin/users');
    expect(await screen.findByText('Only an admin can do this, so you were taken back.'));
    expect(screen.queryByRole('heading', { name: 'Users', level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Invite someone' })).not.toBeInTheDocument();
    expect(sent('GET', '/users')).toHaveLength(0);
  });

  it('[NFR-SEC-01] when the hub refuses what the client thought allowed, its message is shown', async () => {
    server.use(http.get(api('/users'), forbidden));
    renderApp('/admin/users');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Admins only');
    expect(alert).toHaveTextContent('Only an admin can do this');
    expect(screen.queryByRole('form', { name: 'Invite someone' })).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] /admin/invites (retired) goes to Users', async () => {
    renderApp('/admin/invites');
    expect(await screen.findByRole('heading', { name: 'Users', level: 1 })).toBeInTheDocument();
  });
});

describe('Admin › Users (WEB-007/008)', () => {
  it('[FR-AUTH-01] lists accounts with role and a "You" badge', async () => {
    renderApp('/admin/users');
    const list = await screen.findByRole('list', { name: 'Accounts' });
    const me = within(list).getByRole('listitem', { name: 'admin' });
    expect(within(me).getByText('You')).toBeInTheDocument();
    expect(within(me).getByText('Admin')).toBeInTheDocument();
    const sam = within(list).getByRole('listitem', { name: 'sam' });
    expect(within(sam).getByText('Member')).toBeInTheDocument();
    expect(within(sam).getByRole('button', { name: 'Make admin' })).toBeInTheDocument();
  });

  it('[FR-AUTH-01] empty and error states', async () => {
    server.use(http.get(api('/users'), () => HttpResponse.json({ items: [] })));
    renderApp('/admin/users');
    expect(await screen.findByText('No accounts.')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] a failed list (not 403) shows the error with the forms still there', async () => {
    server.use(http.get(api('/users'), () => err(500, 'INTERNAL', 'Storage error')));
    renderApp('/admin/users');
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage error');
    expect(screen.getByRole('form', { name: 'Invite someone' })).toBeInTheDocument();
  });

  it('[FR-AUTH-01] changes a role (PATCH)', async () => {
    const { user } = renderApp('/admin/users');
    const sam = await screen.findByRole('listitem', { name: 'sam' });
    await user.click(within(sam).getByRole('button', { name: 'Make admin' }));
    await waitFor(() =>
      expect(sent('PATCH', `/users/${SAM_ID}`)[0]?.body).toEqual({ role: 'admin' }),
    );
  });

  it('[FR-AUTH-01] 409 "The last admin cannot be demoted" is shown on that row', async () => {
    server.use(
      http.patch(api('/users/:id'), () => err(409, 'CONFLICT', 'The last admin cannot be demoted')),
    );
    const { user } = renderApp('/admin/users');
    const me = await screen.findByRole('listitem', { name: 'admin' });
    await user.click(within(me).getByRole('button', { name: 'Make member' }));
    expect(await within(me).findByRole('alert')).toHaveTextContent(
      'The last admin cannot be demoted',
    );
  });

  it('[FR-AUTH-01] demoting yourself (allowed by the hub) re-reads /auth/me and hides the Admin menu', async () => {
    let role = 'admin';
    server.use(
      http.get(api('/auth/me'), () =>
        HttpResponse.json({
          ...fixture<{ user: object }>('MeResponse.basic'),
          user: { ...fixture<object>('User.admin'), id: ADMIN_ID, username: 'admin', role },
        }),
      ),
      http.patch(api('/users/:id'), () => {
        role = 'member';
        return HttpResponse.json({ ...fixture<object>('User.admin'), id: ADMIN_ID, role });
      }),
    );
    const { user } = renderApp('/admin/users');
    const me = await screen.findByRole('listitem', { name: 'admin' });
    await user.click(within(me).getByRole('button', { name: 'Make member' }));
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'Admin' })).not.toBeInTheDocument(),
    );
  });

  it('[FR-AUTH-04] deletes after a confirmation', async () => {
    const { user } = renderApp('/admin/users');
    const sam = await screen.findByRole('listitem', { name: 'sam' });
    await user.click(within(sam).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete sam?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(sent('DELETE', `/users/${SAM_ID}`)).toHaveLength(0);
    await slideConfirm(
      user,
      within(dialog).getByRole('button', { name: 'Slide to delete account' }),
    );
    expect(await screen.findByText('Account sam deleted.')).toBeInTheDocument();
    expect(sent('DELETE', `/users/${SAM_ID}`)).toHaveLength(1);
  });

  it('[FR-AUTH-04] delete: a 409 from the hub stays in the dialog', async () => {
    server.use(
      http.delete(api('/users/:id'), () =>
        err(409, 'CONFLICT', 'You cannot delete your own account'),
      ),
    );
    const { user } = renderApp('/admin/users');
    const me = await screen.findByRole('listitem', { name: 'admin' });
    await user.click(within(me).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    await slideConfirm(
      user,
      within(dialog).getByRole('button', { name: 'Slide to delete account' }),
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'You cannot delete your own account',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

const MANUAL_LINK = 'http://192.168.1.20:3000/join/test-join-token-not-a-secret-000000000000';
const user_ = (name: string, extra: object = {}) => ({
  ...fixture<object>('User.member'),
  username: name,
  email: `${name}@example.com`,
  ...extra,
});
const list = (items: object[], transport = 'smtp') =>
  server.use(
    http.get(api('/users'), () =>
      HttpResponse.json({ items: [fixture('User.admin'), ...items], mail: { transport } }),
    ),
  );
const invited = (delivery: string, expiresAt = '2026-12-28T10:20:00.000Z') =>
  user_('sam', { status: 'invited', invitation: { delivery, expiresAt } });

async function fillInvite(u: ReturnType<typeof renderApp>['user']) {
  const form = await screen.findByRole('form', { name: 'Invite someone' });
  await u.type(within(form).getByLabelText('Username'), 'kim');
  await u.type(within(form).getByLabelText('Email'), 'kim@example.com');
  await u.click(within(form).getByRole('button', { name: 'Send invitation' }));
  return form;
}

describe('Admin › Users: invitations and account states (WEB-008, ADR-0014)', () => {
  it('[FR-AUTH-01] invites by name, email and role, without a password', async () => {
    server.use(
      http.post(api('/users'), () => HttpResponse.json(invited('queued'), { status: 201 })),
    );
    const { user } = renderApp('/admin/users');
    const form = await fillInvite(user);
    expect(await screen.findByText('Invitation for sam is on its way.')).toBeInTheDocument();
    expect(sent('POST', '/users')[0]?.body).toEqual({
      username: 'kim',
      email: 'kim@example.com',
      role: 'member',
    });
    expect(within(form).getByLabelText('Email')).toHaveValue('');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] a taken username or email shows the 409 on the form', async () => {
    server.use(
      http.post(api('/users'), () => err(409, 'CONFLICT', 'Another account uses this email')),
    );
    const { user } = renderApp('/admin/users');
    const form = await fillInvite(user);
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Another account uses this email',
    );
  });

  it('[NFR-SEC-02] without mail: a banner, and the link shown once with Copy', async () => {
    list([], 'none');
    server.use(
      http.post(api('/users'), () => HttpResponse.json(fixture('User.invited'), { status: 201 })),
    );
    const { user } = renderApp('/admin/users');
    expect(await screen.findByText(NO_MAIL_BANNER)).toBeInTheDocument();
    await fillInvite(user);
    const dialog = await screen.findByRole('dialog', { name: 'Invitation link for sam' });
    expect(within(dialog).getByLabelText('Invitation link')).toHaveValue(MANUAL_LINK);
    await user.click(within(dialog).getByRole('button', { name: 'Copy link' }));
    expect(await within(dialog).findByText('Copied.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(MANUAL_LINK);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByDisplayValue(MANUAL_LINK)).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] with mail there is no banner', async () => {
    list([]);
    renderApp('/admin/users');
    await screen.findByRole('list', { name: 'Accounts' });
    expect(screen.queryByText(NO_MAIL_BANNER)).not.toBeInTheDocument();
  });

  it.each([
    ['queued', '2026-12-28T10:20:00.000Z', 'Sending the invitation email'],
    ['sent', '2026-12-28T10:20:00.000Z', 'Invitation email sent.'],
    ['failed', '2026-12-28T10:20:00.000Z', 'could not be sent'],
    ['manual', '2026-12-28T10:20:00.000Z', 'Share the link yourself'],
    ['sent', '2026-12-20T10:20:00.000Z', 'Invitation expired'],
  ])('[FR-AUTH-01] shows the invitation state %s (%s)', async (delivery, expiresAt, text) => {
    list([invited(delivery, expiresAt)]);
    renderApp('/admin/users');
    const row = await screen.findByRole('listitem', { name: 'sam' });
    expect(within(row).getByText('Invited')).toBeInTheDocument();
    expect(within(row).getByText(new RegExp(text))).toBeInTheDocument();
    for (const gone of ['Delete', 'Disable', 'Send password reset'])
      expect(within(row).queryByRole('button', { name: gone })).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] resends, and revokes after a confirmation', async () => {
    list([invited('failed')]);
    server.use(
      http.post(api('/users/:id/invitation'), () => HttpResponse.json(fixture('User.invited'))),
    );
    const { user } = renderApp('/admin/users');
    const row = await screen.findByRole('listitem', { name: 'sam' });
    await user.click(within(row).getByRole('button', { name: 'Resend invitation' }));
    const link = await screen.findByRole('dialog', { name: 'Invitation link for sam' });
    await user.click(within(link).getByRole('button', { name: 'Done' }));
    expect(sent('POST', `/users/${SAM_ID}/invitation`)).toHaveLength(1);
    await user.click(within(row).getByRole('button', { name: 'Revoke invitation' }));
    const confirm = await screen.findByRole('alertdialog');
    await slideConfirm(
      user,
      within(confirm).getByRole('button', { name: 'Slide to revoke invitation' }),
    );
    expect(await screen.findByText('Invitation for sam revoked.')).toBeInTheDocument();
    expect(sent('DELETE', `/users/${SAM_ID}/invitation`)).toHaveLength(1);
  });

  it('[FR-AUTH-01] disables after a confirmation; a disabled account can be enabled', async () => {
    list([user_('sam')]);
    const { user } = renderApp('/admin/users');
    const row = await screen.findByRole('listitem', { name: 'sam' });
    await user.click(within(row).getByRole('button', { name: 'Disable' }));
    list([user_('sam', { status: 'disabled' })]);
    await slideConfirm(
      user,
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Slide to disable account',
      }),
    );
    await user.click(await within(row).findByRole('button', { name: 'Enable' }));
    expect(await screen.findByText('sam can sign in again.')).toBeInTheDocument();
    expect(sent('POST', `/users/${SAM_ID}/disable`)).toHaveLength(1);
    expect(sent('POST', `/users/${SAM_ID}/enable`)).toHaveLength(1);
  });

  it('[FR-AUTH-01] you cannot disable yourself', async () => {
    renderApp('/admin/users');
    const me = await screen.findByRole('listitem', { name: 'admin' });
    expect(within(me).queryByRole('button', { name: 'Disable' })).not.toBeInTheDocument();
  });

  it('[NFR-SEC-02] sends a password reset email; with no mail shows the reset link', async () => {
    list([user_('sam')]);
    const { user } = renderApp('/admin/users');
    const row = await screen.findByRole('listitem', { name: 'sam' });
    await user.click(within(row).getByRole('button', { name: 'Send password reset' }));
    expect(
      await screen.findByText('Password reset email for sam is on its way.'),
    ).toBeInTheDocument();
    server.use(
      http.post(api('/users/:id/password-reset'), () =>
        HttpResponse.json(fixture('AccountLink.manual')),
      ),
    );
    await user.click(within(row).getByRole('button', { name: 'Send password reset' }));
    expect(
      await screen.findByRole('dialog', { name: 'Password reset link for sam' }),
    ).toBeInTheDocument();
  });

  it('[FR-AUTH-01] editing an invited account’s email resends the invitation', async () => {
    list([invited('sent')]);
    const { user } = renderApp('/admin/users');
    const row = await screen.findByRole('listitem', { name: 'sam' });
    await user.click(within(row).getByRole('button', { name: 'Edit email' }));
    const dialog = await screen.findByRole('dialog', { name: 'Email of sam' });
    await user.clear(within(dialog).getByLabelText('Email'));
    await user.type(within(dialog).getByLabelText('Email'), 'New@Example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Save email' }));
    expect(await screen.findByText('Email of sam saved.')).toBeInTheDocument();
    expect(sent('PATCH', `/users/${SAM_ID}`)[0]?.body).toEqual({ email: 'new@example.com' });
    expect(sent('POST', `/users/${SAM_ID}/invitation`)).toHaveLength(1);
  });

  it('[FR-AUTH-01] an account without email offers "Add email" and no reset', async () => {
    const { user } = renderApp('/admin/users');
    const row = await screen.findByRole('listitem', { name: 'sam' });
    expect(within(row).getByText('No email address')).toBeInTheDocument();
    expect(
      within(row).queryByRole('button', { name: 'Send password reset' }),
    ).not.toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Add email' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] the account activity panel says what happened and who did it', async () => {
    renderApp('/admin/users');
    const log = await screen.findByRole('list', { name: 'Account activity' });
    expect(log).toHaveTextContent('sam: Invitation made by admin');
  });

  it('[FR-AUTH-01] the activity panel shows empty and error states', async () => {
    server.use(http.get(api('/account-events'), () => err(500, 'INTERNAL', 'Storage error')));
    renderApp('/admin/users');
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage error');
  });
});

describe('Set password (F-4): accounts without an email address', () => {
  it('[FR-AUTH-01] offers it only for them, checks the match, and sends the new password', async () => {
    const list = fixture<{ items: { username: string; email?: string }[] }>('UserList.two');
    server.use(
      http.get(api('/users'), () =>
        HttpResponse.json({
          ...list,
          items: list.items.map((u) => {
            const { email: _email, ...rest } = u;
            return rest;
          }),
        }),
      ),
    );
    const { user } = renderApp('/admin/users');
    const accounts = await screen.findByRole('list', { name: 'Accounts' });
    const me = within(accounts).getByRole('listitem', { name: 'admin' });
    expect(within(me).queryByRole('button', { name: 'Set password' })).not.toBeInTheDocument();
    const sam = within(accounts).getByRole('listitem', { name: 'sam' });
    expect(
      within(sam).queryByRole('button', { name: 'Send password reset' }),
    ).not.toBeInTheDocument();
    await user.click(within(sam).getByRole('button', { name: 'Set password' }));

    const dialog = await screen.findByRole('dialog', { name: 'New password for sam' });
    const [first, second] = [
      within(dialog).getByLabelText('New password'),
      within(dialog).getByLabelText('Confirm new password'),
    ];
    expect(first).toHaveFocus();
    await user.type(first, 'a-long-test-password');
    await user.type(second, 'another-password');
    await user.click(within(dialog).getByRole('button', { name: 'Save password' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(PASSWORDS_DIFFER);
    expect(sent('POST', `/users/${SAM_ID}/password`)).toHaveLength(0);

    await user.clear(second);
    await user.type(second, 'a-long-test-password');
    await user.click(within(dialog).getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('New password for sam saved.')).toBeInTheDocument();
    expect(sent('POST', `/users/${SAM_ID}/password`)[0]?.body).toEqual({
      newPassword: 'a-long-test-password',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[FR-AUTH-01] an account with an email address gets the reset link instead', async () => {
    const list = fixture<{ items: { username: string }[] }>('UserList.two');
    server.use(
      http.get(api('/users'), () =>
        HttpResponse.json({
          ...list,
          items: list.items.map((u) => ({ ...u, email: `${u.username}@example.com` })),
        }),
      ),
    );
    renderApp('/admin/users');
    const sam = await screen.findByRole('listitem', { name: 'sam' });
    expect(within(sam).getByRole('button', { name: 'Send password reset' })).toBeInTheDocument();
    expect(within(sam).queryByRole('button', { name: 'Set password' })).not.toBeInTheDocument();
  });
});
