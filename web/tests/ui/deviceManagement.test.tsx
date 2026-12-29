// UI7-01: rename in place, "Add devices" inside a group, keyboard selection and Delete.
import type { Device, Group } from '@nexus/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { devId, lightDevice } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, slideConfirm } from './harness';

installMockApi();

const BEDROOM = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001';
const KITCHEN = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0003';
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
  for (const d of devices) {
    d.groupIds = groups.filter((g) => g.deviceIds.includes(d.id)).map((g) => g.id);
  }
  server.use(
    http.get(api('/devices'), () => HttpResponse.json({ items: devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: groups })),
    http.patch(api('/devices/:id'), async ({ params, request }) => {
      const d = devices.find((x) => x.id === params['id'])!;
      const body = (await request.json()) as { name: string };
      Object.assign(d, { name: body.name, rev: d.rev + 1 });
      return HttpResponse.json(d);
    }),
    http.post(api('/groups/:id/members'), async ({ params, request }) => {
      const group = groups.find((g) => g.id === params['id'])!;
      const body = (await request.json()) as { deviceIds: string[] };
      const moved = body.deviceIds.map((deviceId) => {
        const from = groups.find((g) => g.deviceIds.includes(deviceId));
        if (from) from.deviceIds = from.deviceIds.filter((x) => x !== deviceId);
        group.deviceIds = [...group.deviceIds, deviceId];
        return { deviceId, toGroupId: group.id, ...(from ? { fromGroupId: from.id } : {}) };
      });
      return HttpResponse.json({ group, moved });
    }),
  );
}

async function openBoard() {
  hub();
  const view = renderApp('/groups');
  await connectRealtime();
  await screen.findByRole('button', { name: 'Drag Hall lamp' });
  return view;
}

const box = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}` });
const announced = () => document.querySelector('[data-selection-live]')!.textContent;
const zone = (name: string) => screen.getByRole('group', { name });
const chipNames = (name: string) =>
  within(zone(name))
    .queryAllByRole('link')
    .map((a) => a.textContent);

beforeEach(() => {
  window.scrollTo = vi.fn();
  localStorage.clear();
});

describe('renaming in place', () => {
  it('F2 on a chip opens the field; Enter saves with PATCH and returns focus', async () => {
    const { user } = await openBoard();
    box('Hall lamp').focus();
    await user.keyboard('{F2}');
    const field = screen.getByRole('textbox', { name: 'Name of Hall lamp' });
    expect(field).toHaveFocus();
    await user.keyboard('Stair lamp{Enter}');
    await screen.findByRole('link', { name: 'Stair lamp' });
    expect(sent('PATCH', `/devices/${HALL}`).map((r) => r.body)).toEqual([{ name: 'Stair lamp' }]);
    await waitFor(() => expect(box('Stair lamp')).toHaveFocus());
  });

  it('Escape and an unchanged name send nothing; an empty name is refused', async () => {
    const { user } = await openBoard();
    box('Hall lamp').focus();
    await user.keyboard('{F2}Other{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Name of Hall lamp' })).not.toBeInTheDocument();
    await user.keyboard('{F2}{Enter}');
    await user.keyboard('{F2}{Backspace}{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('1 to 64 characters');
    // The field stays open, and Backspace in it never asks to delete anything.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Name of Hall lamp' })).toBeInTheDocument();
    expect(sent('PATCH', `/devices/${HALL}`)).toHaveLength(0);
  });

  it('takes the new name back when the hub refuses it', async () => {
    const { user } = await openBoard();
    server.use(
      http.patch(api('/devices/:id'), () =>
        HttpResponse.json(
          { error: { code: 'CONFLICT', message: 'Name already used', requestId: 'r1' } },
          { status: 409 },
        ),
      ),
    );
    box('Hall lamp').focus();
    await user.keyboard('{F2}Bed lamp{Enter}');
    await screen.findAllByText(/Could not rename/);
    expect(chipNames('Kitchen')).toEqual(['Hall lamp']);
  });

  it('is offered in the chip menu, and by clicking the name of the selected chip', async () => {
    const { user } = await openBoard();
    await user.click(screen.getByRole('button', { name: 'Move Hall lamp to…' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByRole('textbox', { name: 'Name of Hall lamp' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await user.click(box('Hall lamp'));
    await user.click(screen.getByRole('link', { name: 'Hall lamp' }));
    expect(screen.getByRole('textbox', { name: 'Name of Hall lamp' })).toBeInTheDocument();
  });

  it('works on the device page header', async () => {
    hub();
    const { user } = renderApp(`/devices/${HALL}`);
    await connectRealtime();
    const heading = await screen.findByRole('heading', { level: 1, name: 'Hall lamp' });
    await user.click(within(heading).getByRole('button', { name: 'Hall lamp' }));
    await user.keyboard('Stair lamp{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: 'Stair lamp' })).toBeVisible();
    await user.keyboard('{F2}');
    expect(screen.getByRole('textbox', { name: 'Name of Stair lamp' })).toHaveFocus();
  });

  it('works in the Focus sheet, where Escape leaves the sheet open', async () => {
    hub();
    const { user } = renderApp(`/?focus=${HALL}`);
    await connectRealtime();
    const dialog = await screen.findByRole('dialog', { name: 'Hall lamp' });
    await user.keyboard('{F2}x{Escape}');
    expect(dialog).toBeInTheDocument();
    await user.keyboard('{F2}Stair lamp{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Stair lamp' })).toBeInTheDocument();
  });
});

describe('adding devices from inside a group', () => {
  it('lists the other devices with their group, searches, adds and offers Undo', async () => {
    const { user } = await openBoard();
    await user.click(screen.getByRole('button', { name: 'Add devices to Kitchen' }));
    const dialog = screen.getByRole('dialog', { name: 'Add devices to Kitchen' });
    const rows = () =>
      within(dialog)
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(rows()).toEqual(['Bed lampin Bedroom', 'Desk lampUngrouped', 'Porch lampin Bedroom']);
    expect(within(dialog).getByRole('button', { name: 'Add 0 devices' })).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /Bed lamp/ }));
    await user.type(within(dialog).getByRole('searchbox'), 'desk');
    expect(rows()).toEqual(['Desk lampUngrouped']);
    await user.click(within(dialog).getByRole('checkbox', { name: /Desk lamp/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add 2 devices' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(chipNames('Kitchen')).toEqual(['Bed lamp', 'Desk lamp', 'Hall lamp']),
    );
    expect(sent('POST', `/groups/${KITCHEN}/members`)[0]!.body).toEqual({
      deviceIds: [BED, DESK],
    });
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('opens from the group Focus sheet; Escape closes only the picker', async () => {
    hub();
    const { user } = renderApp(`/?focus=group:${KITCHEN}`);
    await connectRealtime();
    const sheet = await screen.findByRole('dialog', { name: 'Kitchen' });
    await user.click(within(sheet).getByRole('button', { name: 'Add devices to Kitchen' }));
    const picker = screen.getByRole('dialog', { name: 'Add devices to Kitchen' });
    expect(within(picker).getByRole('searchbox')).toHaveFocus();
    await user.tab();
    expect(picker).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard('{Escape}');
    expect(picker).not.toBeInTheDocument();
    expect(sheet).toBeInTheDocument();
  });
});

describe('keyboard selection and Delete', () => {
  it('announces the selection; arrows move it, Ctrl+A takes the zone, Escape clears', async () => {
    const { user } = await openBoard();
    box('Bed lamp').focus();
    await user.keyboard('{Control>}a{/Control}');
    expect(box('Porch lamp')).toBeChecked();
    expect(box('Hall lamp')).not.toBeChecked();
    expect(announced()).toBe('2 devices selected');
    await user.keyboard('{Escape}');
    expect(box('Bed lamp')).not.toBeChecked();
    expect(announced()).toBe('Selection cleared');

    await user.keyboard('{ArrowRight}');
    expect(box('Porch lamp')).toHaveFocus();
    expect(box('Porch lamp')).toBeChecked();
    expect(announced()).toBe('1 device selected');
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(box('Hall lamp')).toBeChecked();
    expect(box('Porch lamp')).toBeChecked();
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(box('Hall lamp')).not.toBeChecked();
  });

  it('a plain click on a chip selects only it', async () => {
    const { user } = await openBoard();
    await user.click(box('Bed lamp'));
    fireEvent.click(screen.getByRole('button', { name: 'Drag Hall lamp' }));
    expect(box('Hall lamp')).toBeChecked();
    expect(box('Bed lamp')).not.toBeChecked();
  });

  it('Delete asks first; Cancel keeps the devices, confirm deletes each', async () => {
    const { user } = await openBoard();
    await user.click(box('Bed lamp'));
    await user.click(box('Hall lamp'));
    await user.keyboard('{Delete}');
    let dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 devices?' });
    expect(within(dialog).getByRole('list')).toHaveTextContent('Bed lampHall lamp');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);

    box('Hall lamp').focus();
    await user.keyboard('{Backspace}');
    dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 devices?' });
    await slideConfirm(user, within(dialog).getByRole('button', { name: /Slide to delete 2/ }));
    await waitFor(() => expect(chipNames('Kitchen')).toEqual([]));
    expect(chipNames('Bedroom')).toEqual(['Porch lamp']);
    expect(sent('DELETE', `/devices/${BED}`)).toHaveLength(1);
    expect(sent('DELETE', `/devices/${HALL}`)).toHaveLength(1);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('reports each device when some cannot be deleted, and retries only those', async () => {
    const { user } = await openBoard();
    server.use(
      http.delete(api('/devices/:id'), ({ params }) =>
        params['id'] === HALL
          ? HttpResponse.json(
              { error: { code: 'INTERNAL', message: 'Disk full', requestId: 'r2' } },
              { status: 500 },
            )
          : new HttpResponse(null, { status: 204 }),
      ),
    );
    await user.click(box('Bed lamp'));
    await user.click(box('Hall lamp'));
    await user.keyboard('{Delete}');
    await slideConfirm(user, await screen.findByRole('button', { name: /Slide to delete 2/ }));
    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByText('Failed: Disk full');
    expect(within(dialog).getByText('Deleted')).toBeInTheDocument();
    requests.length = 0;
    await slideConfirm(user, within(dialog).getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(1));
  });

  it('Enter opens the device', async () => {
    const { user } = await openBoard();
    box('Hall lamp').focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: 'Hall lamp' })).toBeVisible();
  });

  it('never fires while typing in a field', async () => {
    const { user } = await openBoard();
    await user.click(box('Bed lamp'));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.type(name, 'ab{Backspace}{Delete}?{F2}{Control>}a{/Control}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(box('Porch lamp')).not.toBeChecked();
  });

  it('shows the shortcuts with ?', async () => {
    const { user } = await openBoard();
    await user.keyboard('?');
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(help).toHaveTextContent('Delete or Backspace');
    await user.keyboard('{Escape}');
    expect(help).not.toBeInTheDocument();
  });

  it('selects explorer cards, renames with F2 and deletes them', async () => {
    hub();
    const { user } = renderApp('/');
    await connectRealtime();
    const choose = (name: string) => screen.getByRole('checkbox', { name: `Choose ${name}` });
    await screen.findByRole('checkbox', { name: 'Choose Hall lamp' });
    choose('Hall lamp').focus();
    await user.keyboard('{F2}Stair lamp{Enter}');
    await screen.findByRole('checkbox', { name: 'Choose Stair lamp' });
    fireEvent.click(choose('Stair lamp').closest('article')!);
    fireEvent.click(choose('Desk lamp').closest('article')!, { ctrlKey: true });
    expect(choose('Desk lamp')).toBeChecked();
    expect(choose('Stair lamp')).toBeChecked();
    await user.keyboard('{Delete}');
    await slideConfirm(user, await screen.findByRole('button', { name: /Slide to delete 2/ }));
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: 'Choose Desk lamp' })).not.toBeInTheDocument(),
    );
    expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(2);
  });

  it('in Arrange mode Escape clears the selection first and leaves on the next press', async () => {
    hub();
    const { user } = renderApp('/');
    await connectRealtime();
    const toggle = await screen.findByRole('button', { name: 'Arrange' });
    await user.click(toggle);
    await user.click(box('Bed lamp'));
    await user.keyboard('{Delete}');
    expect(
      await screen.findByRole('alertdialog', { name: 'Delete 1 device?' }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    expect(box('Bed lamp')).not.toBeChecked();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});
