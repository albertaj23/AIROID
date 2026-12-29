import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildRooms, roomSummary } from '../../src/components/rooms/roomModel';
import { devId, groups as fixtureGroups, lightDevice, stateAt } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, serverPush } from './harness';
import { HOME, LAKE, homeAdmin, lakeMember, member, world } from './networksWorld';

installMockApi();

const GA = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0011';
const GB = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0012';
const GC = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0013';
const LONG = 'Averylongroomnamethatneverbreaks';

const grp = (id: string, name: string, networkId?: string) => ({
  ...fixtureGroups()[0]!,
  id,
  name,
  deviceIds: [],
  ...(networkId ? { networkId } : {}),
});

const lamp = (
  n: number,
  name: string,
  groupIds: string[],
  o: { power?: boolean; status?: 'online' | 'offline'; networkId?: string } = {},
) => {
  const base = lightDevice({ id: devId(n), name, groupIds });
  return {
    ...base,
    status: o.status ?? 'online',
    ...(o.networkId ? { networkId: o.networkId } : {}),
    state: {
      ...base.state!,
      deviceId: devId(n),
      version: 1,
      reported: { power: o.power ?? true, brightness: 60 },
      desired: {},
    },
  };
};

const COUNTER = devId(21);

function serve(devices: unknown[], groups: unknown[]) {
  server.use(
    http.get(api('/devices'), () => HttpResponse.json({ items: devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: groups })),
  );
}

/** Den (1 lamp), Kitchen (3: one off, one offline), one loose lamp and an empty group. */
function house() {
  serve(
    [
      lamp(21, 'Counter lamp', [GA]),
      lamp(22, 'Sink lamp', [GA], { power: false }),
      lamp(23, 'Pantry lamp', [GA], { status: 'offline' }),
      lamp(24, 'Desk lamp', [GB]),
      lamp(25, 'Loose lamp', []),
    ],
    [grp(GA, 'Kitchen'), grp(GB, 'Den'), grp(GC, 'Empty room')],
  );
}

const posts = () => requests.filter((r) => r.method === 'POST' && r.path.endsWith('/commands'));
const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent);
const selected = () => screen.getByRole('tab', { selected: true });
const panel = () => screen.getByRole('tabpanel', { name: (n) => n === selected().textContent });
/** The explorer below shows the same devices: look inside Rooms only. */
const inRooms = () => within(screen.getByRole('region', { name: 'Rooms' }));
const tile = (name: string) =>
  inRooms().getByRole('heading', { name, level: 3 }).closest<HTMLElement>('.rtile')!;
const power = (name: string) => inRooms().getByRole('switch', { name: `Power, ${name}` });
const level = (name: string) => inRooms().getByRole('slider', { name: `Brightness, ${name}` });
const ready = () => screen.findByRole('tablist', { name: 'Choose a room' });

/** Holds every command until `release` is called, then answers with `status`. */
function holdCommands(status: 'succeeded' | 'timed_out') {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  server.use(
    http.post(api('/devices/:id/commands'), async () => {
      await gate;
      return HttpResponse.json(fixture(`CommandRecord.${status}`) as object);
    }),
  );
  return () => release();
}

beforeEach(() => {
  requests.length = 0;
});

describe('room model (UI8-04)', () => {
  const groups = [grp(GA, 'Kitchen', HOME), grp(GB, 'Den', LAKE), grp(GC, 'Attic', HOME)];
  const devices = [
    lamp(1, 'b', [GA], { networkId: HOME }),
    lamp(2, 'a', [GA], { networkId: HOME, status: 'offline' }),
    lamp(3, 'c', [GB], { networkId: LAKE }),
    lamp(4, 'loose home', [], { networkId: HOME }),
    lamp(5, 'loose lake', [], { networkId: LAKE }),
  ];

  it('[FR-UI-01] pages follow the Stage order; Ungrouped only where managed', () => {
    const rooms = buildRooms(devices, groups, (n) => n === HOME);
    expect(rooms.map((r) => r.name)).toEqual(['Den', 'Kitchen', 'Ungrouped']);
    expect(rooms[1]!.devices.map((d) => d.name)).toEqual(['a', 'b']);
    expect(rooms[2]!.devices.map((d) => d.name)).toEqual(['loose home']);
    expect(rooms[0]!.networkIds).toEqual([LAKE]);
    expect(buildRooms(devices, groups, () => false).map((r) => r.name)).toEqual(['Den', 'Kitchen']);
  });

  it('[FR-UI-01] the header counts real state: an offline device is not on', () => {
    expect(roomSummary(devices.slice(0, 2))).toBe('1 of 2 on · 1 offline');
  });
});

describe('Rooms view (UI8-04)', () => {
  it('[FR-UI-01] All / Rooms switches the view and keeps the explorer', async () => {
    house();
    const { user } = renderApp('/');
    await connectRealtime();
    await user.click(await screen.findByRole('button', { name: 'Rooms' }));
    await ready();
    expect(tabs()).toEqual(['Den', 'Kitchen', 'Ungrouped']);
    expect(screen.getByRole('button', { name: 'Rooms' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Your devices' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Device explorer' })).toBeInTheDocument();
    await user.click(
      within(screen.getByRole('group', { name: 'Overview view' })).getByRole('button', {
        name: 'All',
      }),
    );
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Your devices' })).toBeInTheDocument();
  });

  it('[FR-UI-01][NFR-ACC] pills and arrow keys change page, with tab semantics', async () => {
    house();
    const { user } = renderApp(`/?room=${GB}`);
    await connectRealtime();
    await ready();
    expect(selected()).toHaveTextContent('Den');
    expect(selected()).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('region', { name: 'Room pages' })).toBeInTheDocument();
    expect(panel()).toHaveAttribute('id', `room-${GB}`);
    expect(selected()).toHaveAttribute('aria-controls', `room-${GB}`);

    await user.click(screen.getByRole('tab', { name: 'Kitchen' }));
    expect(selected()).toHaveTextContent('Kitchen');
    expect(within(panel()).getByText('1 of 3 on · 1 offline')).toBeInTheDocument();
    expect(panel()).not.toHaveAttribute('inert');
    expect(document.getElementById(`room-${GB}`)).toHaveAttribute('inert');

    selected().focus();
    await user.keyboard('{ArrowRight}');
    expect(selected()).toHaveTextContent('Ungrouped');
    expect(selected()).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(selected()).toHaveTextContent('Ungrouped');
    await user.keyboard('{Home}');
    expect(selected()).toHaveTextContent('Den');
    await user.keyboard('{End}{ArrowLeft}');
    expect(selected()).toHaveTextContent('Kitchen');

    // From inside a page too; the slider keeps its own arrows.
    within(panel()).getByRole('button', { name: 'More, Sink lamp' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(selected()).toHaveTextContent('Den');
    expect(screen.getByRole('region', { name: 'Room pages' })).toHaveFocus();
    level('Desk lamp').focus();
    await user.keyboard('{ArrowRight}');
    expect(selected()).toHaveTextContent('Den');
  });

  it('[FR-UI-01] a swipe that settles on a page chooses it', async () => {
    house();
    renderApp(`/?room=${GB}`);
    await connectRealtime();
    await ready();
    const strip = screen.getByRole('region', { name: 'Room pages' });
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 300 });
    fireEvent.pointerDown(strip);
    strip.scrollLeft = 310;
    fireEvent.scroll(strip);
    await waitFor(() => expect(selected()).toHaveTextContent('Kitchen'));
  });

  it.each([
    ['unknown', 'grp_nothing'],
    ['empty', ''],
    ['hidden (no members)', GC],
  ])('[FR-UI-01] an %s room id falls back to the first room', async (_, id) => {
    house();
    renderApp(`/?room=${id}`);
    await connectRealtime();
    await ready();
    expect(selected()).toHaveTextContent('Den');
  });

  it('[FR-RT-05] a room removed while open leaves you at its neighbour', async () => {
    house();
    renderApp(`/?room=${GA}`);
    const ws = await connectRealtime();
    await ready();
    expect(selected()).toHaveTextContent('Kitchen');
    await serverPush(ws, {
      ...fixture<object>('GroupChangedMessage.deleted'),
      seq: 2,
      data: { groupId: GA, deleted: true },
    });
    await waitFor(() => expect(tabs()).toEqual(['Den', 'Ungrouped']));
    expect(selected()).toHaveTextContent('Ungrouped');
  });

  it('[FR-CMD-03] a tile tap sends one command and shows pending until confirmed', async () => {
    house();
    const release = holdCommands('succeeded');
    const { user } = renderApp(`/?room=${GA}`);
    const ws = await connectRealtime();
    await ready();
    const sw = power('Counter lamp');
    await user.click(sw);
    await user.click(sw);
    await waitFor(() => expect(tile('Counter lamp')).toHaveAttribute('data-pending', 'true'));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.body).toMatchObject({ capability: 'power', value: false });
    // Not optimistic: still on, and it says it is sending.
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(within(tile('Counter lamp')).getByText(/Sending…/, { selector: 'span' })).toBeVisible();
    release();
    await serverPush(ws, {
      ...fixture<object>('DeviceUpdatedMessage.brightness'),
      seq: 2,
      data: { state: stateAt(COUNTER, 9, { power: false, brightness: 60 }), changed: ['power'] },
    });
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'));
    await waitFor(() => expect(tile('Counter lamp')).not.toHaveAttribute('data-pending'));
  });

  it('[FR-CMD-03] the fill sends once, on release only', async () => {
    house();
    renderApp(`/?room=${GA}`);
    await connectRealtime();
    await ready();
    const slider = level('Counter lamp');
    fireEvent.change(slider, { target: { value: '30' } });
    fireEvent.change(slider, { target: { value: '35' } });
    expect(posts()).toHaveLength(0);
    fireEvent.pointerUp(slider);
    fireEvent.blur(slider);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toMatchObject({ capability: 'brightness', value: 35 });
    // A gesture the browser took over for scrolling chooses nothing.
    fireEvent.change(slider, { target: { value: '80' } });
    fireEvent.pointerCancel(slider);
    fireEvent.blur(slider);
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(posts()).toHaveLength(1);
  });

  it('[FR-CMD-03] a failed command leaves the real state and says why', async () => {
    house();
    const release = holdCommands('timed_out');
    const { user } = renderApp(`/?room=${GA}`);
    await connectRealtime();
    await ready();
    const slider = level('Counter lamp');
    fireEvent.change(slider, { target: { value: '10' } });
    fireEvent.pointerUp(slider);
    release();
    expect(await within(tile('Counter lamp')).findByRole('alert')).toBeInTheDocument();
    expect(slider).toHaveValue('60');
    await user.click(power('Sink lamp'));
    expect(await within(tile('Sink lamp')).findByRole('alert')).toBeInTheDocument();
    expect(power('Sink lamp')).toHaveAttribute('aria-checked', 'false');
  });

  it('[FR-DEV-03] an offline device looks offline and sends nothing', async () => {
    house();
    const { user } = renderApp(`/?room=${GA}`);
    await connectRealtime();
    await ready();
    expect(tile('Pantry lamp')).toHaveAttribute('data-status', 'offline');
    expect(within(tile('Pantry lamp')).getByText('Offline', { selector: 'p' })).toBeVisible();
    expect(level('Pantry lamp')).toBeDisabled();
    await user.click(power('Pantry lamp'));
    expect(posts()).toHaveLength(0);
  });

  it('[FR-UI-01] More opens the Focus sheet and Close comes back to the tile', async () => {
    house();
    const { user } = renderApp(`/?room=${GA}`);
    await connectRealtime();
    await ready();
    const more = screen.getByRole('button', { name: 'More, Sink lamp' });
    await user.click(more);
    const dialog = await screen.findByRole('dialog', { name: 'Sink lamp' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(selected()).toHaveTextContent('Kitchen');
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('[FR-GRP-03] the header runs the existing group command', async () => {
    house();
    const { user } = renderApp(`/?room=${GA}`);
    await connectRealtime();
    await ready();
    await user.click(within(panel()).getByRole('button', { name: 'All off' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.path).toContain(`/groups/${GA}/commands`);
    expect(posts()[0]!.body).toMatchObject({ capability: 'power', value: false });
  });

  it('[FR-AUTH-01] a member with one group controls it and gets no Ungrouped page', async () => {
    world([member(HOME, 'Home', 'member')]);
    serve(
      [
        lamp(21, 'Counter lamp', [GA], { networkId: HOME }),
        lamp(25, 'Loose lamp', [], { networkId: HOME }),
      ],
      [grp(GA, 'Kitchen', HOME)],
    );
    const { user } = renderApp('/?room=');
    await connectRealtime();
    await ready();
    expect(tabs()).toEqual(['Kitchen']);
    expect(screen.queryByRole('button', { name: /arrange|add device/i })).not.toBeInTheDocument();
    await user.click(power('Counter lamp'));
    await waitFor(() => expect(posts()).toHaveLength(1));
  });

  it('[FR-UI-01][SEC-R05] two networks are named; the switcher and removal drop rooms', async () => {
    const hub = world([homeAdmin, lakeMember]);
    serve(
      [
        lamp(21, 'Counter lamp', [GA], { networkId: HOME }),
        lamp(24, 'Dock lamp', [GB], { networkId: LAKE }),
      ],
      [grp(GA, 'Kitchen', HOME), grp(GB, 'Boathouse', LAKE)],
    );
    const { user, services } = renderApp(`/?room=${GB}`);
    await connectRealtime();
    await ready();
    expect(tabs()).toEqual(['BoathouseLake house', 'KitchenHome']);
    expect(within(panel()).getByText('Lake house')).toBeInTheDocument();
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Network shown' })[0]!, HOME);
    await waitFor(() => expect(tabs()).toEqual(['KitchenHome']));
    expect(screen.queryByText('Dock lamp')).not.toBeInTheDocument();
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Network shown' })[0]!, LAKE);
    await waitFor(() => expect(tabs()).toEqual(['BoathouseLake house']));
    // Removed from the network while its room is open.
    hub.set([homeAdmin]);
    await act(() => services.auth.refreshUser());
    await waitFor(() => expect(tabs()).toEqual(['Kitchen']));
    expect(screen.queryByText('Boathouse')).not.toBeInTheDocument();
  });

  it('[NFR-ACC] long names stay plain text; markup in a name is not rendered', async () => {
    serve([lamp(21, `<img src=x> ${LONG}`, [GA])], [grp(GA, LONG)]);
    renderApp('/?room=');
    await connectRealtime();
    await ready();
    expect(screen.getByRole('heading', { name: LONG, level: 2 })).toBeInTheDocument();
    expect(inRooms().getByRole('heading', { name: `<img src=x> ${LONG}`, level: 3 })).toBeVisible();
    expect(document.querySelector('.rooms img')).toBeNull();
  });

  it('[FR-UI-01] with no rooms it says so', async () => {
    serve([], []);
    renderApp('/?room=');
    await connectRealtime();
    expect(await screen.findByRole('heading', { name: 'No rooms yet' })).toBeInTheDocument();
  });
});
