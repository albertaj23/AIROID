// Overview Arrange mode (docs/design/AIROID_DESIGN.md 19.4, ADR-0012): the toggle, Objects that
// stop being controls, drops between clusters, New group, keyboard moves, Escape and Undo.
import type { Device, Group } from '@nexus/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { devId, lightDevice } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const BEDROOM = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001';
const KITCHEN = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0003';
const ATTIC = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0005';
const OFFICE = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0004';
const BED = devId(1);
const PORCH = devId(5);
const HALL = devId(6);
const DESK = devId(7);

const sent = (method: string, suffix: string) =>
  requests.filter((r) => r.method === method && r.path.endsWith(suffix));

/** A small stateful hub: Bedroom (Bed, Porch), Kitchen (Hall), an empty Attic, Desk ungrouped. */
function hub() {
  const device = (id: string, name: string) => ({ ...lightDevice(), id, name }) as Device;
  const devices = [
    device(BED, 'Bed lamp'),
    device(PORCH, 'Porch lamp'),
    device(HALL, 'Hall lamp'),
    device(DESK, 'Desk lamp'),
  ];
  const base = fixture<{ items: Group[] }>('GroupListResponse.basic').items[0]!;
  const groups: Group[] = [
    { ...base, id: ATTIC, name: 'Attic', deviceIds: [] },
    { ...base, id: BEDROOM, name: 'Bedroom', deviceIds: [BED, PORCH] },
    { ...base, id: KITCHEN, name: 'Kitchen', deviceIds: [HALL] },
  ];
  for (const d of devices) {
    d.groupIds = groups.filter((g) => g.deviceIds.includes(d.id)).map((g) => g.id);
  }
  const groupOf = (id: string) => groups.find((g) => g.deviceIds.includes(id));
  const leave = (id: string) => {
    const from = groupOf(id);
    if (from) from.deviceIds = from.deviceIds.filter((x) => x !== id);
    return from?.id;
  };
  const join = (group: Group, ids: string[]) =>
    ids
      .filter((id) => groupOf(id)?.id !== group.id)
      .map((deviceId) => {
        const fromGroupId = leave(deviceId);
        group.deviceIds = [...group.deviceIds, deviceId];
        return { deviceId, toGroupId: group.id, ...(fromGroupId ? { fromGroupId } : {}) };
      });
  server.use(
    http.get(api('/devices'), () => HttpResponse.json({ items: devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: groups })),
    http.post(api('/groups/:id/members'), async ({ params, request }) => {
      const group = groups.find((g) => g.id === params['id'])!;
      const body = (await request.json()) as { deviceIds: string[] };
      const moved = join(group, body.deviceIds);
      return HttpResponse.json({ group, moved });
    }),
    http.delete(api('/groups/:id/members/:deviceId'), ({ params }) => {
      const group = groups.find((g) => g.id === params['id'])!;
      const deviceId = params['deviceId'] as string;
      leave(deviceId);
      return HttpResponse.json({ group, moved: [{ deviceId, fromGroupId: group.id }] });
    }),
    http.post(api('/groups'), async ({ request }) => {
      const body = (await request.json()) as { name: string; deviceIds: string[] };
      const group: Group = { ...base, id: OFFICE, name: body.name, deviceIds: [] };
      join(group, body.deviceIds);
      groups.push(group);
      return HttpResponse.json(group, { status: 201 });
    }),
  );
}

const stageRow = () => document.querySelector<HTMLElement>('.stage__row')!;
const zone = (name: string) =>
  [...stageRow().querySelectorAll<HTMLElement>(':scope > .cluster')].find(
    (c) => c.querySelector('.cluster__title')?.textContent === name,
  )!;
const members = (name: string) =>
  [...zone(name).querySelectorAll('.stage__name')].map((n) => n.textContent);
const object = (name: string) =>
  within(stageRow()).getByRole('button', { name: new RegExp(`^${name},`) });
const toggle = () => screen.getByRole('button', { name: 'Arrange' });
const live = () => document.querySelector('[data-dnd-live]')!.textContent;

/** jsdom has no layout: give each cluster a column of its own. */
const COLUMN = { Attic: 0, Bedroom: 100, Kitchen: 200, Ungrouped: 300, 'New group': 400 };
const at = (x: number) => ({
  clientX: x,
  clientY: 200,
  pointerId: 1,
  button: 0,
  pointerType: 'mouse',
});
function drag(name: string, to: keyof typeof COLUMN) {
  for (const [label, x] of Object.entries(COLUMN)) {
    const el = zone(label);
    if (el) {
      el.getBoundingClientRect = () =>
        ({ left: x + 1, right: x + 99, top: 100, bottom: 400 }) as DOMRect;
    }
  }
  fireEvent.pointerDown(object(name).closest('li')!, at(50));
  fireEvent.pointerMove(window, at(60));
  fireEvent.pointerMove(window, at(COLUMN[to] + 50));
  fireEvent.pointerUp(window, at(COLUMN[to] + 50));
}

const toast = async (text: string) => {
  const region = await screen.findByLabelText('Notifications');
  return waitFor(() => {
    const t = within(region)
      .getAllByRole('status')
      .find((el) => el.textContent?.startsWith(text));
    if (!t) throw new Error(`no toast "${text}"`);
    return t;
  });
};

async function open() {
  hub();
  const view = renderApp('/');
  await connectRealtime();
  await screen.findByRole('list', { name: 'Devices on the Stage' });
  return view;
}
async function arrange() {
  const view = await open();
  await view.user.click(toggle());
  return view;
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  localStorage.clear();
});

describe('entering and leaving Arrange mode', () => {
  it('is off on a visit; the toggle shows the banner, all zones and checkboxes, and Done ends it', async () => {
    const { user } = await open();
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText(/Arranging groups/)).not.toBeInTheDocument();
    // Empty groups are not drawn outside the mode, and there are no checkboxes.
    expect(zone('Attic')).toBeUndefined();
    expect(within(stageRow()).queryByRole('checkbox')).not.toBeInTheDocument();

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Arranging groups/)).toBeInTheDocument();
    for (const name of Object.keys(COLUMN)) expect(zone(name)).toHaveAttribute('data-dnd-zone');
    expect([...stageRow().children].at(-1)).toBe(zone('New group'));
    expect(within(stageRow()).getAllByRole('checkbox')).toHaveLength(4);
    expect(document.querySelectorAll('[data-iris-anchor]')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    expect(zone('Attic')).toBeUndefined();
    await waitFor(() => expect(toggle()).toHaveFocus());
  });

  it('turns the controls off: no Focus sheet, no group actions, no group sheet', async () => {
    const { user } = await open();
    expect(within(zone('Bedroom')).getByRole('button', { name: 'Bedroom' })).toBeInTheDocument();
    await user.click(toggle());
    await user.click(object('Bed lamp'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(object('Bed lamp')).not.toHaveAttribute('aria-haspopup');
    expect(within(zone('Bedroom')).queryByRole('button', { name: 'Bedroom' })).toBeNull();
    expect(zone('Bedroom').querySelector('[data-slot="group-actions"]')).toBeEmptyDOMElement();

    await user.click(toggle());
    await user.click(object('Bed lamp'));
    expect(await screen.findByRole('dialog', { name: 'Bed lamp' })).toBeInTheDocument();
  });

  it('toggles with A while focus is in the Stage, and Escape leaves', async () => {
    const { user } = await open();
    await user.keyboard('a');
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    object('Bed lamp').focus();
    await user.keyboard('a');
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    // The focused Object is the same element in both modes.
    expect(object('Bed lamp')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
  });

  it('is off again after leaving the route and coming back', async () => {
    const { user } = await arrange();
    await user.click(screen.getAllByRole('link', { name: 'Groups' })[0]!);
    await screen.findByRole('heading', { name: 'Groups', level: 1 });
    await user.click(screen.getAllByRole('link', { name: 'Overview' })[0]!);
    await screen.findByRole('list', { name: 'Devices on the Stage' });
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('dropping on clusters', () => {
  it('moves a device to another cluster with addGroupMembers, and Undo puts it back', async () => {
    const { user } = await arrange();
    drag('Hall lamp', 'Bedroom');
    expect(members('Bedroom')).toEqual(['Bed lamp', 'Hall lamp', 'Porch lamp']);
    expect(members('Kitchen')).toEqual([]);
    expect(live()).toBe('Moved Hall lamp to Bedroom. Undo available.');
    const t = await toast('Moved Hall lamp to Bedroom');
    expect(sent('POST', `/groups/${BEDROOM}/members`)[0]!.body).toEqual({ deviceIds: [HALL] });
    await user.click(within(t).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(members('Kitchen')).toEqual(['Hall lamp']));
    await waitFor(() =>
      expect(sent('POST', `/groups/${KITCHEN}/members`)[0]?.body).toEqual({ deviceIds: [HALL] }),
    );
  });

  it('removes a device with removeGroupMember when dropped on Ungrouped', async () => {
    await arrange();
    drag('Hall lamp', 'Ungrouped');
    expect(members('Ungrouped')).toEqual(['Desk lamp', 'Hall lamp']);
    await toast('Removed Hall lamp from Kitchen');
    expect(sent('DELETE', `/groups/${KITCHEN}/members/${HALL}`)).toHaveLength(1);
  });

  it('carries a selection, marks the cluster under it and says where it is leaving', async () => {
    const { user } = await arrange();
    await user.click(screen.getByRole('checkbox', { name: 'Select Bed lamp' }));
    fireEvent.click(object('Porch lamp'), { ctrlKey: true });
    expect(screen.getByRole('checkbox', { name: 'Select Porch lamp' })).toBeChecked();
    zone('Attic').getBoundingClientRect = () =>
      ({ left: 1, right: 99, top: 100, bottom: 400 }) as DOMRect;
    fireEvent.pointerDown(object('Bed lamp').closest('li')!, at(150));
    fireEvent.pointerMove(window, at(50));
    expect(document.querySelector('.dnd-ghost')).toHaveTextContent('Bed lamp+1');
    expect(zone('Attic')).toHaveAttribute('data-over', 'true');
    expect(zone('Bedroom')).toHaveTextContent('Leaving Bedroom');
    fireEvent.pointerUp(window, at(50));
    expect(members('Attic')).toEqual(['Bed lamp', 'Porch lamp']);
    await waitFor(() =>
      expect(sent('POST', `/groups/${ATTIC}/members`)[0]?.body).toEqual({
        deviceIds: [BED, PORCH],
      }),
    );
  });

  it('selects a range with Shift-click', async () => {
    await arrange();
    fireEvent.click(object('Bed lamp'), { metaKey: true });
    fireEvent.click(object('Hall lamp'), { shiftKey: true });
    for (const n of ['Bed lamp', 'Porch lamp', 'Hall lamp']) {
      expect(screen.getByRole('checkbox', { name: `Select ${n}` })).toBeChecked();
    }
    expect(screen.getByRole('checkbox', { name: 'Select Desk lamp' })).not.toBeChecked();
  });

  it('creates a group from a drop on New group; Escape cancels the name, not the mode', async () => {
    const { user } = await arrange();
    drag('Desk lamp', 'New group');
    expect(screen.getByRole('textbox', { name: 'Group name' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Group name' })).not.toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    expect(sent('POST', '/api/v1/groups')).toHaveLength(0);

    drag('Desk lamp', 'New group');
    await user.type(screen.getByRole('textbox', { name: 'Group name' }), 'a Office{Enter}');
    await waitFor(() =>
      expect(sent('POST', '/api/v1/groups')[0]?.body).toEqual({
        name: 'a Office',
        deviceIds: [DESK],
      }),
    );
    await toast('Moved Desk lamp to a Office');
    expect(members('a Office')).toEqual(['Desk lamp']);
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
  });

  it('rolls back a refused move and shows why in the cluster', async () => {
    await arrange();
    server.use(
      http.post(api('/groups/:id/members'), () =>
        HttpResponse.json(fixture('ErrorResponse.validation'), { status: 400 }),
      ),
    );
    drag('Hall lamp', 'Bedroom');
    await waitFor(() => expect(members('Kitchen')).toEqual(['Hall lamp']));
    expect(await within(zone('Bedroom')).findByRole('alert')).toHaveTextContent('Could not move');
    expect(object('Hall lamp').closest('li')).toHaveAttribute('data-error', 'true');
  });
});

describe('keyboard', () => {
  it('moves with Space and arrows, announcing each step, and keeps focus on the Object', async () => {
    const { user } = await arrange();
    object('Hall lamp').focus();
    await user.keyboard(' ');
    expect(live()).toBe(
      'Picked up Hall lamp. In Kitchen. Use arrow keys to choose a group, Space to drop, Escape to cancel.',
    );
    await user.keyboard('{ArrowLeft}');
    expect(live()).toBe('Over Bedroom, 2 devices');
    // A does not end the mode in the middle of a move.
    await user.keyboard('a');
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard(' ');
    expect(live()).toBe('Moved Hall lamp to Bedroom. Undo available.');
    expect(members('Bedroom')).toContain('Hall lamp');
    await waitFor(() => expect(object('Hall lamp')).toHaveFocus());
    await waitFor(() => expect(sent('POST', `/groups/${BEDROOM}/members`)).toHaveLength(1));
  });

  it('Escape cancels the drag first and leaves the mode on the next press', async () => {
    const { user } = await arrange();
    object('Hall lamp').focus();
    await user.keyboard('{Enter}{ArrowRight}{Escape}');
    expect(live()).toBe('Cancelled. Hall lamp stays in Kitchen.');
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    expect(sent('POST', '/members')).toHaveLength(0);
    await user.keyboard('{Escape}');
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('landing-spot preview (20.1)', () => {
  const slot = () => stageRow().querySelector<HTMLElement>('[data-landing-slot]');
  const rowOf = (name: string) =>
    [...zone(name).querySelectorAll('.cluster__row > li')].map(
      (li) => li.querySelector('.stage__name, .stage__landing-name')?.textContent,
    );
  /** Picks `name` up with the mouse and hovers it over `to`, without releasing. */
  function hover(name: string, to: keyof typeof COLUMN) {
    for (const [label, x] of Object.entries(COLUMN)) {
      zone(label).getBoundingClientRect = () =>
        ({ left: x + 1, right: x + 99, top: 100, bottom: 400 }) as DOMRect;
    }
    fireEvent.pointerDown(object(name).closest('li')!, at(50));
    fireEvent.pointerMove(window, at(60));
    fireEvent.pointerMove(window, at(COLUMN[to] + 50));
  }

  it('opens by name under the pointer, keeps the source place, and closes on leaving', async () => {
    await arrange();
    hover('Hall lamp', 'Bedroom');
    expect(rowOf('Bedroom')).toEqual(['Bed lamp', 'Hall lamp', 'Porch lamp']);
    expect(slot()).toHaveAttribute('aria-hidden', 'true');
    expect(zone('Kitchen').querySelector('li[data-dragging]')).not.toBeNull();
    expect(zone('Bedroom').querySelector('.cluster__count')).toHaveTextContent('2 devices');

    fireEvent.pointerMove(window, at(COLUMN.Attic + 50));
    expect(rowOf('Bedroom')).toEqual(['Bed lamp', 'Porch lamp']);
    expect(rowOf('Attic')).toEqual(['Hall lamp']);
    expect(zone('Attic')).not.toHaveTextContent('Drop devices here');

    // Back on its own cluster: nothing to preview.
    fireEvent.pointerMove(window, at(COLUMN.Kitchen + 50));
    expect(slot()).toBeNull();
    // Off every cluster.
    fireEvent.pointerMove(window, at(900));
    expect(slot()).toBeNull();
    expect(zone('Attic')).toHaveTextContent('Drop devices here');
    fireEvent.pointerUp(window, at(900));
  });

  it('goes away on Escape and on drop', async () => {
    await arrange();
    hover('Hall lamp', 'Bedroom');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(slot()).toBeNull();
    fireEvent.pointerUp(window, at(COLUMN.Bedroom + 50));

    hover('Hall lamp', 'Bedroom');
    fireEvent.pointerUp(window, at(COLUMN.Bedroom + 50));
    expect(slot()).toBeNull();
    expect(members('Bedroom')).toEqual(['Bed lamp', 'Hall lamp', 'Porch lamp']);
    await waitFor(() => expect(sent('POST', `/groups/${BEDROOM}/members`)).toHaveLength(1));
  });

  it('stacks a selection into one slot, in the New group cluster too', async () => {
    const { user } = await arrange();
    await user.click(screen.getByRole('checkbox', { name: 'Select Porch lamp' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Desk lamp' }));
    hover('Porch lamp', 'Kitchen');
    expect(rowOf('Kitchen')).toEqual(['Desk lamp', 'Hall lamp']);
    expect(slot()).toHaveTextContent('+1');
    // Both sources keep their places.
    expect(stageRow().querySelectorAll('li[data-dragging]')).toHaveLength(2);
    // Over a cluster that has one of them already, only the other one arrives.
    fireEvent.pointerMove(window, at(COLUMN.Bedroom + 50));
    expect(rowOf('Bedroom')).toEqual(['Bed lamp', 'Desk lamp', 'Porch lamp']);
    expect(slot()).not.toHaveTextContent('+');
    fireEvent.pointerMove(window, at(COLUMN['New group'] + 50));
    expect(slot()!.closest('.cluster')).toBe(zone('New group'));
    expect(slot()).toHaveTextContent('Desk lamp');
    expect(slot()).toHaveTextContent('+1');
    fireEvent.pointerMove(window, at(900));
    expect(slot()).toBeNull();
    expect(zone('New group')).toHaveTextContent('Drop devices here to start a group');
    fireEvent.pointerUp(window, at(900));
  });

  it('follows keyboard moves', async () => {
    const { user } = await arrange();
    object('Hall lamp').focus();
    await user.keyboard(' ');
    expect(slot()).toBeNull();
    await user.keyboard('{ArrowLeft}');
    expect(rowOf('Bedroom')).toEqual(['Bed lamp', 'Hall lamp', 'Porch lamp']);
    await user.keyboard('{ArrowLeft}');
    expect(rowOf('Attic')).toEqual(['Hall lamp']);
    expect(rowOf('Bedroom')).toEqual(['Bed lamp', 'Porch lamp']);
    await user.keyboard('{Escape}');
    expect(slot()).toBeNull();
  });
});
