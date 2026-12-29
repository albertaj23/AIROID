// Drag-and-drop membership on the Groups board (docs/design/AIROID_DESIGN.md 19.1-19.3, ADR-0012):
// pointer, keyboard, menu, multi-select, New group, Undo and rollback.
import type { Device, Group } from '@nexus/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { devId, lightDevice } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const BEDROOM = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001';
const KITCHEN = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0003';
const OFFICE = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0004';
const BED = devId(1);
const PORCH = devId(5);
const HALL = devId(6);
const DESK = devId(7);

const sent = (method: string, suffix: string) =>
  requests.filter((r) => r.method === method && r.path.endsWith(suffix));

/** A small stateful hub: Bedroom (Bed lamp, Porch lamp), Kitchen (Hall lamp), Desk ungrouped. */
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
    { ...base, id: BEDROOM, name: 'Bedroom', deviceIds: [BED, PORCH] },
    { ...base, id: KITCHEN, name: 'Kitchen', deviceIds: [HALL] },
  ];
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

/** jsdom has no layout: give each zone a column of its own. */
const COLUMN: Record<string, number> = {
  Bedroom: 0,
  Kitchen: 100,
  Ungrouped: 200,
  'New group': 300,
};
function layout() {
  for (const zone of document.querySelectorAll<HTMLElement>('[data-dnd-zone]')) {
    const x = COLUMN[zone.getAttribute('aria-label')!] ?? 400;
    zone.getBoundingClientRect = () =>
      ({ left: x + 1, right: x + 99, top: 100, bottom: 400 }) as DOMRect;
  }
}

const at = (x: number) => ({
  clientX: x,
  clientY: 200,
  pointerId: 1,
  button: 0,
  pointerType: 'mouse',
});

function drag(name: string, zone: keyof typeof COLUMN) {
  layout();
  const chip = screen.getByRole('button', { name: `Drag ${name}` }).closest('li')!;
  fireEvent.pointerDown(chip, at(50));
  fireEvent.pointerMove(window, at(60));
  fireEvent.pointerMove(window, at(COLUMN[zone]! + 50));
  fireEvent.pointerUp(window, at(COLUMN[zone]! + 50));
}

const members = (zone: string) =>
  within(screen.getByRole('group', { name: zone }))
    .queryAllByRole('link')
    .map((a) => a.textContent);
const live = () => document.querySelector('[data-dnd-live]')!.textContent;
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
  const view = renderApp('/groups');
  await connectRealtime();
  await screen.findByRole('button', { name: 'Drag Hall lamp' });
  return view;
}

describe('dragging between groups', () => {
  it('moves a device at once, without a confirmation, and Undo puts it back', async () => {
    const { user } = await open();
    drag('Hall lamp', 'Bedroom');
    // Optimistic: already there before the hub has answered.
    expect(members('Bedroom')).toEqual(['Bed lamp', 'Hall lamp', 'Porch lamp']);
    expect(members('Kitchen')).toEqual([]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(live()).toBe('Moved Hall lamp to Bedroom. Undo available.');
    const t = await toast('Moved Hall lamp to Bedroom');
    expect(sent('POST', `/groups/${BEDROOM}/members`)[0]!.body).toEqual({ deviceIds: [HALL] });
    expect(t.querySelector('strong')).toHaveTextContent('Hall lamp');

    await user.click(within(t).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(members('Kitchen')).toEqual(['Hall lamp']));
    await waitFor(() =>
      expect(sent('POST', `/groups/${KITCHEN}/members`)[0]?.body).toEqual({ deviceIds: [HALL] }),
    );
  });

  it('removes a device by dropping it on Ungrouped, and Undo adds it back', async () => {
    const { user } = await open();
    drag('Hall lamp', 'Ungrouped');
    expect(members('Ungrouped')).toEqual(['Desk lamp', 'Hall lamp']);
    expect(live()).toBe('Removed Hall lamp from Kitchen. Undo available.');
    const t = await toast('Removed Hall lamp from Kitchen');
    expect(sent('DELETE', `/groups/${KITCHEN}/members/${HALL}`)).toHaveLength(1);
    await user.click(within(t).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(members('Kitchen')).toEqual(['Hall lamp']));
  });

  it('carries a multi-selection in one call', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('checkbox', { name: 'Select Bed lamp' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Desk lamp' }));
    layout();
    const chip = screen.getByRole('button', { name: 'Drag Bed lamp' }).closest('li')!;
    fireEvent.pointerDown(chip, at(50));
    fireEvent.pointerMove(window, at(150));
    expect(document.querySelector('.dnd-ghost')).toHaveTextContent('Bed lamp+1');
    expect(screen.getByRole('group', { name: 'Bedroom' })).toHaveTextContent('Leaving Bedroom');
    fireEvent.pointerUp(window, at(150));
    expect(members('Kitchen')).toEqual(['Bed lamp', 'Desk lamp', 'Hall lamp']);
    await toast('Moved 2 devices to Kitchen');
    expect(sent('POST', `/groups/${KITCHEN}/members`)).toHaveLength(1);
    expect(sent('POST', `/groups/${KITCHEN}/members`)[0]!.body).toEqual({
      deviceIds: [BED, DESK],
    });
  });

  it('selects a range with Shift-click and toggles with Ctrl-click', async () => {
    await open();
    const box = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}` });
    fireEvent.click(screen.getByRole('button', { name: 'Drag Bed lamp' }), { ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Drag Hall lamp' }), { shiftKey: true });
    for (const n of ['Bed lamp', 'Porch lamp', 'Hall lamp']) expect(box(n)).toBeChecked();
    expect(box('Desk lamp')).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Drag Porch lamp' }), { metaKey: true });
    expect(box('Porch lamp')).not.toBeChecked();
  });

  it('creates a group from a drop on New group; Escape puts the devices back', async () => {
    const { user } = await open();
    drag('Desk lamp', 'New group');
    const field = screen.getByRole('textbox', { name: 'Group name' });
    expect(field).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Group name' })).not.toBeInTheDocument();
    expect(members('Ungrouped')).toEqual(['Desk lamp']);
    expect(sent('POST', '/api/v1/groups')).toHaveLength(0);

    drag('Desk lamp', 'New group');
    await user.type(screen.getByRole('textbox', { name: 'Group name' }), 'Office{Enter}');
    await waitFor(() =>
      expect(sent('POST', '/api/v1/groups')[0]?.body).toEqual({
        name: 'Office',
        deviceIds: [DESK],
      }),
    );
    await toast('Moved Desk lamp to Office');
    expect(members('Office')).toEqual(['Desk lamp']);
    expect(screen.getAllByRole('listitem', { name: 'Office' })).toHaveLength(1);
  });

  it('rolls back a refused move and shows why in the zone', async () => {
    await open();
    server.use(
      http.post(api('/groups/:id/members'), () =>
        HttpResponse.json(fixture('ErrorResponse.validation'), { status: 400 }),
      ),
    );
    drag('Hall lamp', 'Bedroom');
    await waitFor(() => expect(members('Kitchen')).toEqual(['Hall lamp']));
    expect(members('Bedroom')).toEqual(['Bed lamp', 'Porch lamp']);
    const bedroom = screen.getByRole('group', { name: 'Bedroom' });
    expect(await within(bedroom).findByRole('alert')).toHaveTextContent('Could not move');
    expect(
      screen.getByRole('button', { name: 'Drag Hall lamp' }).closest('.chip__body'),
    ).toHaveAttribute('data-error', 'true');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});

describe('keyboard and menu', () => {
  it('moves with Space and arrows, announcing each step, and keeps focus on the chip', async () => {
    const { user } = await open();
    screen.getByRole('button', { name: 'Drag Hall lamp' }).focus();
    await user.keyboard(' ');
    expect(live()).toBe(
      'Picked up Hall lamp. In Kitchen. Use arrow keys to choose a group, Space to drop, Escape to cancel.',
    );
    await user.keyboard('{ArrowLeft}');
    expect(live()).toBe('Over Bedroom, 2 devices');
    await user.keyboard(' ');
    expect(live()).toBe('Moved Hall lamp to Bedroom. Undo available.');
    expect(members('Bedroom')).toContain('Hall lamp');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Drag Hall lamp' })).toHaveFocus(),
    );
    await waitFor(() => expect(sent('POST', `/groups/${BEDROOM}/members`)).toHaveLength(1));
  });

  it('cancels with Escape', async () => {
    const { user } = await open();
    screen.getByRole('button', { name: 'Drag Hall lamp' }).focus();
    await user.keyboard('{Enter}{ArrowRight}{Escape}');
    expect(live()).toBe('Cancelled. Hall lamp stays in Kitchen.');
    expect(members('Kitchen')).toEqual(['Hall lamp']);
    expect(sent('POST', '/members')).toHaveLength(0);
  });

  it('offers "Move to…" with arrow keys, Ungrouped and New group', async () => {
    const { user } = await open();
    const button = screen.getByRole('button', { name: 'Move Hall lamp to…' });
    await user.click(button);
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(['Bedroom', 'Ungrouped', 'New group…', 'Rename']);
    expect(screen.getByRole('menuitem', { name: 'Bedroom' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Ungrouped' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: 'New group…' }));
    expect(screen.getByRole('textbox', { name: 'Group name' })).toBeInTheDocument();
  });
});
