/** WEB-010: network pages, hub panels, the switcher, and who is shown which controls. */
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { REMOVE_CANCELS_CODE } from '../../src/pages/NetworkPage';
import { OWNER_SEES } from '../../src/components/networks/HubPanels';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import {
  accessFor,
  HOME,
  homeAdmin,
  hubError,
  LAKE,
  lakeAdmin,
  lakeMember,
  LIGHT,
  member,
  SENSOR,
  world,
} from './networksWorld';
import { connectRealtime, renderApp, serverPush, slideConfirm } from './harness';

installMockApi();
beforeEach(() => {
  localStorage.clear();
  requests.length = 0;
});

const calls = (method: string, path: string) =>
  requests.filter((r) => r.method === method && r.path === `/api/v1${path}`);
const lastQuery = (path: string) => new URLSearchParams(calls('GET', path).at(-1)?.search);

async function open(route: string, networks = [homeAdmin, lakeMember], role?: 'admin') {
  const w = world(networks, role ?? 'member');
  const app = renderApp(route);
  const ws = await connectRealtime();
  return { ...app, w, ws };
}

const switcher = () => screen.getByRole('combobox', { name: 'Network shown' });

describe('the network switcher (FR-UI-01)', () => {
  it('[FR-UI-01] is not there for an account in one network', async () => {
    await open('/', [homeAdmin]);
    await screen.findByRole('link', { name: 'Devices' });
    expect(screen.queryByRole('combobox', { name: 'Network shown' })).toBeNull();
  });

  it('[FR-UI-01] hides the other network on the Overview, and is remembered', async () => {
    const { user, unmount } = await open('/');
    expect((await screen.findAllByText('Bedroom Light')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Hall Sensor').length).toBeGreaterThan(0);
    await user.selectOptions(switcher(), HOME);
    await waitFor(() => expect(screen.queryByText('Hall Sensor')).toBeNull());
    expect(screen.getAllByText('Bedroom Light').length).toBeGreaterThan(0);
    unmount();
    await open('/');
    await screen.findAllByText('Bedroom Light');
    expect(switcher()).toHaveValue(HOME);
    expect(screen.queryByText('Hall Sensor')).toBeNull();
  });

  it('[FR-UI-01] hides the other network’s groups on Groups', async () => {
    const { user } = await open('/groups');
    expect(await screen.findByRole('heading', { name: 'Empty' })).toBeInTheDocument();
    await user.selectOptions(switcher(), HOME);
    expect(screen.queryByRole('heading', { name: 'Empty' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Bedroom' })).toBeInTheDocument();
  });

  it('[FR-UI-01] narrows Activity and the Overview’s recent events at the hub', async () => {
    const { user } = await open('/events');
    await waitFor(() => expect(calls('GET', '/events').length).toBeGreaterThan(0));
    expect(lastQuery('/events').get('networkId')).toBeNull();
    await user.selectOptions(switcher(), LAKE);
    await waitFor(() => expect(lastQuery('/events').get('networkId')).toBe(LAKE));
    // The charts read the log in pages of 200; those are narrowed too.
    await user.click(await screen.findByText('Trends'));
    await waitFor(() =>
      expect(
        calls('GET', '/events').some(
          (r) => r.search.includes('limit=200') && r.search.includes(LAKE),
        ),
      ).toBe(true),
    );
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    const groups = screen.getByRole('combobox', { name: 'Room' });
    expect(within(groups).queryByRole('option', { name: /Bedroom/ })).toBeNull();
    expect(within(groups).getByRole('option', { name: /Empty/ })).toBeInTheDocument();
  });

  it('[FR-UI-01] leaves the other network out of the command palette', async () => {
    const { user } = await open('/');
    await screen.findAllByText('Bedroom Light');
    await user.selectOptions(switcher(), HOME);
    await user.keyboard('{Control>}k{/Control}');
    const palette = await screen.findByRole('dialog');
    expect(within(palette).getAllByText(/Bedroom Light/).length).toBeGreaterThan(0);
    expect(within(palette).queryByText(/Hall Sensor/)).toBeNull();
  });

  it('[FR-UI-01] a hidden device’s page says where it is and can switch there', async () => {
    localStorage.setItem('nexus.network.usr_01JF8Z3W5Q9V2K7M4N6P8R0001', HOME);
    const { user } = await open(`/devices/${SENSOR}`);
    expect(await screen.findByText('This device is in Lake house.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show Lake house' }));
    expect(await screen.findByRole('heading', { name: 'Controls' })).toBeInTheDocument();
  });

  it('[FR-UI-01] a remembered network that is gone means all networks', async () => {
    localStorage.setItem('nexus.network.usr_01JF8Z3W5Q9V2K7M4N6P8R0001', 'net_gone');
    await open('/');
    await screen.findAllByText('Hall Sensor');
    expect(switcher()).toHaveValue('all');
  });
});

describe('what is created goes into a network (FR-DEV-07, FR-DEV-01)', () => {
  const both = [homeAdmin, lakeAdmin];

  it('[FR-DEV-07] a new group asks which network when all are shown', async () => {
    const { user } = await open('/groups', both);
    const form = await screen.findByRole('form', { name: 'New group' });
    await user.type(within(form).getByLabelText('Name'), 'Attic');
    await user.click(within(form).getByRole('button', { name: 'Create group' }));
    expect(calls('POST', '/groups')).toHaveLength(0);
    await user.selectOptions(within(form).getByLabelText('Network'), LAKE);
    await user.click(within(form).getByRole('button', { name: 'Create group' }));
    await waitFor(() => expect(calls('POST', '/groups')).toHaveLength(1));
    expect(calls('POST', '/groups')[0]!.body).toEqual({ name: 'Attic', networkId: LAKE });
  });

  it('[FR-DEV-07] with one network chosen there is nothing to ask', async () => {
    const { user } = await open('/groups', both);
    await screen.findByRole('form', { name: 'New group' });
    await user.selectOptions(switcher(), HOME);
    const form = screen.getByRole('form', { name: 'New group' });
    expect(within(form).queryByLabelText('Network')).toBeNull();
    await user.type(within(form).getByLabelText('Name'), 'Attic');
    await user.click(within(form).getByRole('button', { name: 'Create group' }));
    await waitFor(() => expect(calls('POST', '/groups')).toHaveLength(1));
    expect(calls('POST', '/groups')[0]!.body).toEqual({ name: 'Attic', networkId: HOME });
  });

  it('[FR-DEV-01] a device is added to the chosen network, with only its groups offered', async () => {
    const { user } = await open('/devices/new', both);
    const network = (await screen.findAllByLabelText('Network'))[0]!;
    await user.selectOptions(network, HOME);
    const form = network.closest('form')!;
    expect(within(form).getByRole('radio', { name: 'Bedroom' })).toBeInTheDocument();
    expect(within(form).queryByRole('radio', { name: 'Empty' })).toBeNull();
    await user.type(within(form).getByLabelText(/name/i), 'Desk lamp');
    await user.click(within(form).getByRole('button', { name: /add|create/i }));
    await waitFor(() => expect(calls('POST', '/devices')).toHaveLength(1));
    expect(calls('POST', '/devices')[0]!.body).toMatchObject({ networkId: HOME });
  });

  it('[FR-AUTH-01] Add device is only for someone who runs a network in view', async () => {
    const { user } = await open('/');
    expect(await screen.findAllByRole('link', { name: /add device/i })).not.toHaveLength(0);
    await user.selectOptions(switcher(), LAKE);
    await waitFor(() => expect(screen.queryByRole('link', { name: /add device/i })).toBeNull());
    expect(screen.queryByRole('link', { name: 'User groups' })).toBeNull();
  });
});

describe('controls follow the object’s network (FR-AUTH-01)', () => {
  it('[FR-AUTH-01] the hub owner who is only a member gets no device controls', async () => {
    await open(`/devices/${LIGHT}`, [member(HOME, 'Home')], 'admin');
    await screen.findByRole('heading', { name: 'Controls' });
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Danger zone' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Users' }).length).toBeGreaterThan(0);
  });

  it('[FR-AUTH-01] a network admin who is not the owner gets them, and no Users page', async () => {
    await open(`/devices/${LIGHT}`, [homeAdmin, lakeMember]);
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'User groups' }).length).toBeGreaterThan(0);
  });

  it('[FR-AUTH-01] the same person, on a device of the network they only belong to', async () => {
    await open(`/devices/${SENSOR}`, [homeAdmin, lakeMember]);
    await screen.findByRole('heading', { name: 'Controls' });
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
  });

  it.each([`/devices/${SENSOR}/edit`, '/admin/users'])(
    '[FR-AUTH-01] %s sends them back',
    async (route) => {
      await open(route, [homeAdmin, lakeMember]);
      expect(await screen.findByText(/Only an admin can do this/)).toBeInTheDocument();
    },
  );

  it('[FR-DEV-07] a device’s move menu offers only its network’s groups', async () => {
    const { user } = await open('/groups', [homeAdmin, lakeAdmin]);
    await user.click(await screen.findByRole('button', { name: /move bedroom light/i }));
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Empty/ })).toBeNull();
  });

  it('[FR-AUTH-01] a network admin picks user-group members from the network, not all accounts', async () => {
    await open('/admin/user-groups', [homeAdmin]);
    await screen.findByRole('heading', { name: 'User groups', level: 1 });
    expect(calls('GET', '/users')).toHaveLength(0);
  });
});

describe('a network page (FR-AUTH-01)', () => {
  const people = {
    items: [
      { userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001', username: 'nia', role: 'admin' },
      { userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002', username: 'sam', role: 'member' },
      {
        userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0003',
        username: 'kim',
        role: 'member',
        status: 'pending',
      },
    ].map((m) => ({ status: 'active', joinedAt: '2026-12-28T10:15:30.123Z', ...m })),
  };
  const withPeople = () =>
    server.use(http.get(api('/networks/:id/members'), () => HttpResponse.json(people)));

  async function page(networks = [homeAdmin]) {
    withPeople();
    const app = await open(`/networks/${HOME}`, networks);
    await screen.findByRole('heading', { name: 'Home', level: 1 });
    return app;
  }

  it('[FR-AUTH-01] a member sees only how to leave', async () => {
    await page([member(HOME, 'Home')]);
    expect(screen.getByRole('button', { name: 'Leave this network' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Join code' })).toBeNull();
    expect(calls('GET', `/networks/${HOME}/members`)).toHaveLength(0);
  });

  it('[FR-AUTH-01] approves a pending person and changes a role', async () => {
    const { user } = await page();
    await user.click(await screen.findByRole('button', { name: 'Approve kim' }));
    await user.click(screen.getByRole('button', { name: 'Make sam an admin' }));
    await waitFor(() =>
      expect(requests.filter((r) => r.method === 'PATCH').map((r) => r.body)).toEqual([
        { status: 'active' },
        { role: 'admin' },
      ]),
    );
  });

  it.each(['Remove sam', 'Turn down kim'])(
    '[SEC-R05] %s warns that the join code is cancelled',
    async (name) => {
      const { user } = await page();
      await user.click(await screen.findByRole('button', { name }));
      const dialog = screen.getByRole('alertdialog');
      expect(dialog).toHaveTextContent(REMOVE_CANCELS_CODE);
      await slideConfirm(user, within(dialog).getByRole('button', { name: /slide to/i }));
      await waitFor(() => expect(requests.some((r) => r.method === 'DELETE')).toBe(true));
    },
  );

  it('[FR-AUTH-01] the last admin is refused in the hub’s words', async () => {
    const { user } = await page();
    server.use(
      http.patch(api('/networks/:id/members/:userId'), () =>
        hubError(409, 'CONFLICT', 'A network needs an admin: name another one first'),
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Make nia a member' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('name another one first');
  });

  it('[SEC-R05] a new join code is shown once, from component state only', async () => {
    const { user, services } = await page();
    await user.click(await screen.findByRole('button', { name: 'Make a new code' }));
    const dialog = await screen.findByRole('dialog', { name: 'Join code for Home' });
    expect(within(dialog).getByText('ABCDE-12345')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy the join code' })).toBeInTheDocument();
    const cached = () =>
      JSON.stringify([
        services.queryClient
          .getQueryCache()
          .getAll()
          .map((q) => [q.queryKey, q.state.data]),
        services.queryClient
          .getMutationCache()
          .getAll()
          .map((m) => m.state.data),
        { ...localStorage },
      ]);
    expect(cached()).not.toContain('ABCDE-12345');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(document.body.textContent).not.toContain('ABCDE-12345');
  });

  it('[FR-AUTH-01] renames and switches approval on', async () => {
    const { user } = await page();
    const name = await screen.findByLabelText('Network name');
    await user.clear(name);
    await user.type(name, 'Cottage');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await user.click(screen.getByRole('checkbox', { name: /approve new people/i }));
    await waitFor(() =>
      expect(calls('PATCH', `/networks/${HOME}`).map((r) => r.body)).toEqual([
        { name: 'Cottage' },
        { approveJoins: true },
      ]),
    );
  });

  it('[FR-AUTH-01] deleting takes the typed name and then the slide', async () => {
    const { user, w } = await page();
    const button = await screen.findByRole('button', { name: 'Delete network' });
    await user.type(screen.getByLabelText(/type the network’s name/i), 'Hom');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText(/type the network’s name/i), 'e');
    await user.click(button);
    expect(calls('DELETE', `/networks/${HOME}`)).toHaveLength(0);
    w.set([lakeMember]);
    await slideConfirm(user, screen.getByRole('button', { name: /slide to delete network/i }));
    await waitFor(() => expect(calls('DELETE', `/networks/${HOME}`)).toHaveLength(1));
    expect(calls('DELETE', `/networks/${HOME}`)[0]!.body).toEqual({ name: 'Home' });
    expect(await screen.findByText('Home was deleted.')).toBeInTheDocument();
    expect(screen.queryByText('You are no longer in Home.')).toBeNull();
  });

  it('[FR-AUTH-01] someone removed while looking loses the data at once', async () => {
    const { w, ws, services } = await open('/', [member(HOME, 'Home'), lakeMember]);
    await screen.findAllByText('Bedroom Light');
    w.set([lakeMember]);
    await serverPush(ws, {
      ...fixture<object>('AccessChangedMessage.member'),
      data: { access: accessFor([lakeMember]) },
    });
    await waitFor(() => expect(screen.queryByText('Bedroom Light')).toBeNull());
    expect(await screen.findByText('You are no longer in Home.')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        JSON.stringify(
          services.queryClient
            .getQueryCache()
            .getAll()
            .map((q) => q.state.data),
        ),
      ).not.toContain(HOME),
    );
  });

  it('[FR-AUTH-01] a refused leave does not hide a later removal', async () => {
    const { w, ws, user } = await open(`/networks/${HOME}`, [member(HOME, 'Home'), lakeMember]);
    server.use(
      http.delete(api('/networks/:id/members/:userId'), () =>
        hubError(409, 'CONFLICT', 'Not just now'),
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Leave this network' }));
    await slideConfirm(user, screen.getByRole('button', { name: /slide to leave/i }));
    expect(await screen.findByText('Not just now')).toBeInTheDocument();
    w.set([lakeMember]);
    await serverPush(ws, {
      ...fixture<object>('AccessChangedMessage.member'),
      data: { access: accessFor([lakeMember]) },
    });
    expect(await screen.findByText('You are no longer in Home.')).toBeInTheDocument();
  });

  it('[FR-AUTH-01] removed from the only network: the welcome screen', async () => {
    const { w, ws } = await open('/', [member(HOME, 'Home')]);
    await screen.findAllByText('Bedroom Light');
    w.set([]);
    await serverPush(ws, {
      ...fixture<object>('AccessChangedMessage.member'),
      data: { access: accessFor([]) },
    });
    expect(await screen.findByRole('heading', { name: 'Welcome, nia' })).toBeInTheDocument();
    expect(screen.queryByText('Bedroom Light')).toBeNull();
  });

  it('[NFR-SEC] a long, markup-like name is only ever text', async () => {
    const name = '<img src=x onerror=alert(1)> '.repeat(2).trim();
    await open('/networks', [member(HOME, name), lakeMember]);
    expect(await screen.findByRole('link', { name })).toHaveAttribute('href', `/networks/${HOME}`);
    expect(document.querySelector('.page-networks img')).toBeNull();
  });
});

describe('the hub owner’s panels (FR-AUTH-01)', () => {
  it('[FR-AUTH-01] makes a hub code, shows it once and revokes one', async () => {
    const { user } = await open('/admin/users', [homeAdmin], 'admin');
    await user.click(await screen.findByRole('button', { name: 'Make a hub code' }));
    const dialog = await screen.findByRole('dialog', { name: 'New hub code' });
    expect(within(dialog).getByText('ABCDE-12345')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(document.body.textContent).not.toContain('ABCDE-12345');
    await user.click(screen.getByRole('button', { name: /revoke the code made/i }));
    await waitFor(() => expect(requests.some((r) => r.method === 'DELETE')).toBe(true));
  });

  it('[FR-AUTH-01] lists names and counts, says so, and gives a stranded network an admin', async () => {
    const list = fixture<{ items: Record<string, unknown>[] }>('HubNetworkList.basic');
    server.use(
      http.get(api('/hub/networks'), () =>
        HttpResponse.json({
          items: [{ ...list.items[0], name: 'Attic', admins: [] }],
        }),
      ),
    );
    const { user } = await open('/admin/users', [homeAdmin], 'admin');
    expect(await screen.findByText(OWNER_SEES)).toBeInTheDocument();
    expect(await screen.findByText(/3 people, 12 devices/)).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Give Attic an admin' }),
      'usr_01JF8Z3W5Q9V2K7M4N6P8R0002',
    );
    await waitFor(() =>
      expect(requests.find((r) => r.path.endsWith('/admins'))?.body).toEqual({
        userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002',
      }),
    );
  });
});
