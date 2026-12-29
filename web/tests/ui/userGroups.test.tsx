// WEB-009 (ADR-0015): Admin > User groups, the Users page's group list, and "Grant to Everyone".
import type { UserGroup } from '@nexus/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EVERYONE_NOTE, NOT_AUTOMATIC } from '../../src/pages/UserGroupsPage';
import { GROUP_ID } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, slideConfirm } from './harness';

installMockApi();

const ADMIN_ID = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001';
const SAM_ID = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002';
const FAMILY = 'ugr_01JF8Z3W5Q9V2K7M4N6P8R0001';
const sent = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === `/api/v1${path}`);

/** A stateful hub for the user groups (starts as the contract fixture). */
function hub() {
  const state = { items: fixture<{ items: UserGroup[] }>('UserGroupList.basic').items };
  const find = (id: unknown) => state.items.find((g) => g.id === id)!;
  server.use(
    http.get(api('/user-groups'), () => HttpResponse.json(state)),
    http.post(api('/user-groups'), async ({ request }) => {
      const body = (await request.json()) as { name: string };
      const group = {
        id: 'ugr_01JF8Z3W5Q9V2K7M4N6P8R0009',
        userIds: [],
        deviceGroupIds: [],
        ...body,
      };
      state.items = [...state.items, group];
      return HttpResponse.json(group, { status: 201 });
    }),
    http.patch(api('/user-groups/:id'), async ({ params, request }) => {
      Object.assign(find(params['id']), await request.json());
      return HttpResponse.json(find(params['id']));
    }),
    http.delete(api('/user-groups/:id'), ({ params }) => {
      state.items = state.items.filter((g) => g.id !== params['id']);
      return new HttpResponse(null, { status: 204 });
    }),
    http.put(api('/user-groups/:id/members'), async ({ params, request }) => {
      Object.assign(find(params['id']), await request.json());
      return HttpResponse.json(find(params['id']));
    }),
    http.put(api('/user-groups/:id/grants'), async ({ params, request }) => {
      Object.assign(find(params['id']), await request.json());
      return HttpResponse.json(find(params['id']));
    }),
  );
  return state;
}

async function open() {
  const state = hub();
  const view = renderApp('/admin/user-groups');
  await connectRealtime();
  const list = await screen.findByRole('list', { name: 'User groups' });
  const row = (name: string) => within(list).getByRole('listitem', { name });
  await waitFor(() => expect(row('Family')).toHaveTextContent('1 member: sam'));
  return { ...view, state, list, row };
}

describe('Admin › User groups (ADR-0015)', () => {
  it('[FR-AUTH-01] lists members and granted device groups, and explains Everyone', async () => {
    const { row } = await open();
    expect(row('Family')).toHaveTextContent('Everyone at home');
    await waitFor(() => expect(row('Family')).toHaveTextContent('Device groups: Bedroom'));
    expect(row('Everyone')).toHaveTextContent('0 members');
    expect(row('Everyone')).toHaveTextContent('No device groups granted.');
    expect(row('Everyone')).toHaveTextContent(EVERYONE_NOTE);
    expect(screen.getByRole('note')).toHaveTextContent(NOT_AUTOMATIC);
  });

  it('[FR-AUTH-01] creates a user group', async () => {
    const { user, list } = await open();
    const form = screen.getByRole('form', { name: 'New user group' });
    await user.type(within(form).getByLabelText('Name'), ' Guests ');
    await user.click(within(form).getByRole('button', { name: 'Create user group' }));
    expect(await within(list).findByRole('listitem', { name: 'Guests' })).toBeInTheDocument();
    expect(sent('POST', '/user-groups')[0]!.body).toEqual({ name: 'Guests' });
  });

  it('[FR-AUTH-01] members: search, status badges, keyboard ticking, the whole set is saved', async () => {
    const { user, row } = await open();
    await user.click(within(row('Family')).getByRole('button', { name: 'Members' }));
    const dialog = screen.getByRole('dialog', { name: 'Members of Family' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search accounts' });
    expect(search).toHaveFocus();
    expect(within(dialog).getByRole('checkbox', { name: /sam/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /admin/i })).not.toBeChecked();
    expect(within(dialog).getAllByText('Active')).toHaveLength(2);
    await user.type(search, 'adm');
    expect(within(dialog).queryByRole('checkbox', { name: /sam/ })).not.toBeInTheDocument();
    await user.tab();
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent('PUT', `/user-groups/${FAMILY}/members`)[0]!.body).toEqual({
      userIds: [ADMIN_ID, SAM_ID],
    });
    await waitFor(() => expect(row('Family')).toHaveTextContent('2 members: admin, sam'));
  });

  it('[FR-AUTH-01] grants: pick device groups; Escape cancels without saving', async () => {
    const { user, row } = await open();
    const trigger = within(row('Everyone')).getByRole('button', { name: 'Device groups' });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Device groups for Everyone' });
    await user.click(within(dialog).getByRole('checkbox', { name: /Bedroom/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row('Everyone')).toHaveTextContent('Device groups: Bedroom'));
    expect(requests.filter((r) => r.method === 'PUT')).toHaveLength(1);
    expect(requests.find((r) => r.method === 'PUT')!.body).toEqual({ deviceGroupIds: [GROUP_ID] });
  });

  it('[FR-AUTH-01] renames a user group', async () => {
    const { user, list, row } = await open();
    await user.click(within(row('Family')).getByRole('button', { name: 'Rename' }));
    const dialog = screen.getByRole('dialog', { name: 'Rename Family' });
    const name = within(dialog).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Household{Enter}');
    expect(await within(list).findByRole('listitem', { name: 'Household' })).toBeInTheDocument();
    expect(sent('PATCH', `/user-groups/${FAMILY}`)[0]!.body).toEqual({ name: 'Household' });
  });

  it('[FR-AUTH-01] delete is confirmed by the slider', async () => {
    const { user, list, row } = await open();
    await user.click(within(row('Family')).getByRole('button', { name: 'Delete' }));
    await slideConfirm(user, screen.getByRole('button', { name: 'Slide to delete user group' }));
    await waitFor(() =>
      expect(within(list).queryByRole('listitem', { name: 'Family' })).not.toBeInTheDocument(),
    );
    expect(sent('DELETE', `/user-groups/${FAMILY}`)).toHaveLength(1);
  });

  it('[NFR-SEC-01] a 403 from the hub is shown, not a blank page', async () => {
    server.use(
      http.get(api('/user-groups'), () =>
        HttpResponse.json(
          { error: { code: 'FORBIDDEN', message: 'Only an admin can do this' } },
          { status: 403 },
        ),
      ),
    );
    renderApp('/admin/user-groups');
    expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin can do this');
  });

  it('[FR-AUTH-01] the Users page shows each account’s user groups', async () => {
    renderApp('/admin/users');
    const list = await screen.findByRole('list', { name: 'Accounts' });
    const sam = within(list).getByRole('listitem', { name: 'sam' });
    expect(await within(sam).findByText('User groups: Family')).toBeInTheDocument();
    const me = within(list).getByRole('listitem', { name: 'admin' });
    expect(me).toHaveTextContent('In none of your user groups.');
  });

  it('[FR-DEV-07] creating a device group offers "Grant to Everyone"', async () => {
    hub();
    const { user } = renderApp('/groups');
    await connectRealtime();
    const form = await screen.findByRole('form', { name: 'New group' });
    await user.type(within(form).getByLabelText('Name'), 'Attic');
    await user.click(within(form).getByRole('button', { name: 'Create group' }));
    await user.click(await screen.findByRole('button', { name: 'Grant to Everyone' }));
    await screen.findByText(/is now shared with Everyone\./);
    const put = requests.find((r) => r.method === 'PUT' && r.path.endsWith('/grants'))!;
    expect((put.body as { deviceGroupIds: string[] }).deviceGroupIds).toHaveLength(1);
  });
});
