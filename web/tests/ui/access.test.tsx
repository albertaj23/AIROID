// WEB-009 (ADR-0015): what a member is offered, and what happens when access changes.
import type { Access, Device, Group, ServerMessage } from '@nexus/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_ONLY_NOTICE } from '../../src/auth/AdminOnly';
import { NO_ACCESS_TITLE } from '../../src/lib/accessText';
import { envelope, GROUP_ID, LIGHT_ID, listDevices, groups, SENSOR_ID } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, serverPush } from './harness';

installMockApi();

beforeEach(() => {
  window.scrollTo = vi.fn();
});

/** A stateful hub for one session: what it lists and grants can change under the client. */
function hub(start: { role: 'admin' | 'member'; devices: Device[]; groups: Group[] }) {
  const h = { ...start };
  const access = (): Access => ({
    admin: h.role === 'admin',
    deviceGroupIds: h.groups.map((g) => g.id),
  });
  server.use(
    http.get(api('/auth/me'), () =>
      HttpResponse.json({
        ...fixture<object>('MeResponse.basic'),
        ...(h.role === 'member' ? { user: fixture('User.member') } : {}),
        access: access(),
      }),
    ),
    http.get(api('/devices'), () => HttpResponse.json({ items: h.devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: h.groups })),
  );
  return { h, access };
}

const [light, sensor] = listDevices() as [Device, Device];
const bedroom = () => groups()[0]!;
/** The member's world: the Bedroom group with the light in it. */
const memberHub = () => hub({ role: 'member', devices: [light], groups: [bedroom()] });

const changed = (access: Access) =>
  envelope<'access.changed'>('AccessChangedMessage.member', 2, { access }) as ServerMessage;

const button = (name: string | RegExp) => screen.queryByRole('button', { name });

describe('A member is offered no management (ADR-0015)', () => {
  it('[NFR-SEC-01] Overview: no Add device or Arrange; controls stay', async () => {
    memberHub();
    const { user } = renderApp('/');
    await connectRealtime();
    expect(await screen.findByRole('article', { name: light.name })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add device' })).not.toBeInTheDocument();
    expect(button('Arrange')).not.toBeInTheDocument();
    expect(screen.getAllByRole('switch').length).toBeGreaterThan(0);
    // The keyboard: no arranging, rename or delete; selecting stays.
    await user.keyboard('a');
    const card = screen.getByRole('checkbox', { name: `Choose ${light.name}` });
    await user.click(card);
    await user.keyboard('{Delete}');
    await user.keyboard('{F2}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: `Name of ${light.name}` }),
    ).not.toBeInTheDocument();
    expect(card).toBeChecked();
    expect(document.querySelector('.stage')).not.toHaveAttribute('data-arranging');
  });

  it('[NFR-SEC-01] Overview: the shortcuts overlay lists no rename or delete', async () => {
    memberHub();
    const { user } = renderApp('/');
    await connectRealtime();
    await screen.findByRole('article', { name: light.name });
    await user.keyboard('?');
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(help).getByText('Open the device')).toBeInTheDocument();
    expect(within(help).queryByText('Rename the device')).not.toBeInTheDocument();
    expect(within(help).queryByText('Delete the selected devices')).not.toBeInTheDocument();
  });

  it('[NFR-SEC-01] Groups board: no moving, naming, creating or deleting; group actions stay', async () => {
    memberHub();
    renderApp('/groups');
    await connectRealtime();
    const zone = await screen.findByRole('group', { name: 'Bedroom' });
    expect(within(zone).getByRole('link', { name: light.name })).toBeInTheDocument();
    for (const name of [/^Drag /, /^Move .* to…$/, /^Add devices/, 'Create group'])
      expect(button(name)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Options for Bedroom')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Ungrouped' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'New group' })).not.toBeInTheDocument();
    expect(within(zone).getByRole('switch', { name: new RegExp(light.name) })).toBeInTheDocument();
  });

  it('[NFR-SEC-01] device page: no Edit, Remove, connectivity or rename; the switch stays', async () => {
    memberHub();
    renderApp(`/devices/${LIGHT_ID}`);
    await connectRealtime();
    const title = await screen.findByRole('heading', { level: 1, name: light.name });
    expect(within(title).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    expect(button(/^(Remove|Take offline|Bring online)$/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Danger zone' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('switch').length).toBeGreaterThan(0);
  });

  it.each([
    ['/devices/new'],
    [`/devices/${LIGHT_ID}/edit`],
    ['/admin/users'],
    ['/admin/user-groups'],
  ])('[NFR-SEC-01] %s sends a member away with a notice', async (route) => {
    memberHub();
    renderApp(route);
    await connectRealtime();
    expect(await screen.findByText(ADMIN_ONLY_NOTICE)).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /^(Add a device|Edit |Users|User groups)/ }),
    ).not.toBeInTheDocument();
    expect(requests.filter((r) => /\/(users|user-groups|simulator)/.test(r.path))).toEqual([]);
  });

  it.each([['/'], ['/groups']])(
    '[FR-UI-01] %s: a member with no access is told to ask an admin',
    async (route) => {
      hub({ role: 'member', devices: [], groups: [] });
      renderApp(route);
      await connectRealtime();
      expect((await screen.findAllByText(new RegExp(NO_ACCESS_TITLE))).length).toBeGreaterThan(0);
      expect(screen.queryByRole('link', { name: /Add (a|your first) device/ })).toBeNull();
      expect(button('Create group')).not.toBeInTheDocument();
    },
  );

  it('[NFR-SEC-01] an admin keeps every affordance', async () => {
    hub({ role: 'admin', devices: listDevices(), groups: groups() });
    renderApp('/');
    await connectRealtime();
    await screen.findByRole('article', { name: light.name });
    expect(screen.getByRole('link', { name: 'Add device' })).toBeInTheDocument();
    expect(button('Arrange')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'User groups' })).toBeInTheDocument();
  });
});

describe('access.changed (ADR-0015)', () => {
  it('[FR-RT-04] resnapshots, and what is hidden now disappears; a new grant brings it back', async () => {
    const { h, access } = hub({
      role: 'member',
      devices: [light, sensor],
      groups: [bedroom()],
    });
    const { services } = renderApp('/');
    const ws = await connectRealtime();
    await screen.findByRole('article', { name: light.name });
    const all = { devices: h.devices, groups: h.groups };

    h.devices = [sensor];
    h.groups = [];
    await serverPush(ws, changed(access()));
    await waitFor(() => expect(services.store.getSnapshot().byId[LIGHT_ID]).toBeUndefined());
    expect(services.store.getSnapshot().groups).toEqual([]);
    expect(services.store.getSnapshot().byId[SENSOR_ID]).toBeDefined();
    expect(screen.queryByRole('article', { name: light.name })).not.toBeInTheDocument();

    Object.assign(h, all);
    await serverPush(ws, { ...changed(access()), seq: 3 });
    expect(await screen.findByRole('article', { name: light.name })).toBeInTheDocument();
    expect(services.store.getSnapshot().groups.map((g) => g.id)).toEqual([GROUP_ID]);
  });

  it('[FR-RT-04] a snapshot requested before the change is not applied', () => {
    const { services } = renderApp('/');
    const token = services.store.beginSnapshot();
    services.store.discardSnapshots();
    expect(services.store.applySnapshot(token, [light], [])).toBe(false);
    expect(services.store.getSnapshot().devices).toEqual([]);
    const next = services.store.beginSnapshot();
    expect(services.store.applySnapshot(next, [light], [])).toBe(true);
  });

  it('[FR-RT-04] losing the device whose page is open leaves it, with a notice', async () => {
    const { h, access } = memberHub();
    renderApp(`/devices/${LIGHT_ID}`);
    const ws = await connectRealtime();
    await screen.findByRole('heading', { level: 1, name: light.name });
    h.devices = [];
    h.groups = [];
    await serverPush(ws, changed(access()));
    expect(
      await screen.findByText(`${light.name} is no longer shared with you.`),
    ).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Devices', level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('Device not found')).not.toBeInTheDocument();
  });

  it.each([
    [`/?focus=${LIGHT_ID}`, light.name],
    [`/?focus=group:${GROUP_ID}`, 'Bedroom'],
  ])('[FR-RT-04] the open sheet %s closes, with a notice', async (route, name) => {
    const { h, access } = memberHub();
    renderApp(route);
    const ws = await connectRealtime();
    await screen.findByRole('dialog', { name: new RegExp(name) });
    h.devices = [];
    h.groups = [];
    await serverPush(ws, changed(access()));
    expect(await screen.findByText(`${name} is no longer shared with you.`)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('[NFR-SEC-01] a demoted admin loses the management affordances at once', async () => {
    const { h, access } = hub({ role: 'admin', devices: listDevices(), groups: groups() });
    renderApp('/');
    const ws = await connectRealtime();
    await screen.findByRole('article', { name: light.name });
    h.role = 'member';
    await serverPush(ws, changed(access()));
    await waitFor(() => expect(button('Arrange')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Add device' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'User groups' })).not.toBeInTheDocument();
  });
});
