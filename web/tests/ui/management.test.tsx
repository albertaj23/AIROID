import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixture } from '../mocks/fixtures';
import { EMPTY_GROUP_ID, GROUP_ID, LIGHT_ID, SENSOR_ID, lightDevice } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, slideConfirm } from './harness';

installMockApi();

const sent = (method: string, suffix: string) =>
  requests.filter((r) => r.method === method && r.path.endsWith(suffix)).at(-1);

describe('Add device (FR-DEV-01, FR-DISC-05)', () => {
  it('[FR-DEV-01] builds CreateDeviceRequest from a simulator profile and opens the new device', async () => {
    const { user } = renderApp('/devices/new');
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Simulated device' });
    expect(await within(panel).findByRole('combobox', { name: 'Device type' })).toHaveAttribute(
      'data-value',
      'light',
    );
    expect(within(panel).getByText('Capabilities: Power, Brightness')).toBeInTheDocument();
    await user.type(within(panel).getByRole('textbox', { name: 'Name' }), 'Desk Lamp');
    await user.click(within(panel).getByRole('radio', { name: 'Empty' }));
    await user.click(within(panel).getByRole('button', { name: 'Add device' }));
    expect(
      await screen.findByRole('heading', { name: 'Bedroom Light', level: 1 }),
    ).toBeInTheDocument();
    const profile = fixture<{ items: Record<string, unknown>[] }>('SimulatorProfileList.basic')
      .items[0]!;
    expect(sent('POST', '/api/v1/devices')?.body).toEqual({
      name: 'Desk Lamp',
      type: 'light',
      connection: 'simulator',
      capabilities: profile.capabilities,
      adapterConfig: { latencyMs: 50, failureRate: 0, profile: 'light' },
      initialState: { power: false, brightness: 0 },
      groupIds: [EMPTY_GROUP_ID],
    });
  });

  it('[FR-DEV-01] uses the profile default name and shows server errors inline', async () => {
    server.use(
      http.post(api('/devices'), () =>
        HttpResponse.json(fixture('ErrorResponse.validation'), { status: 400 }),
      ),
    );
    const { user } = renderApp('/devices/new');
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Simulated device' });
    await user.click(await within(panel).findByRole('button', { name: 'Add device' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Request body is invalid');
    expect((sent('POST', '/api/v1/devices')?.body as { name: string }).name).toBe(
      'Simulated Light',
    );
    expect(sent('POST', '/api/v1/devices')?.body as object).not.toHaveProperty('groupIds');
  });

  it('[FR-DISC-05] scan → approve with a rename and groups', async () => {
    const { user } = renderApp('/devices/new');
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Discovered devices' });
    await user.click(within(panel).getByRole('button', { name: 'Scan for devices' }));
    await waitFor(() => expect(sent('POST', '/discovery/scan')?.body).toEqual({}));
    const row = await within(panel).findByRole('listitem', { name: 'Kitchen Plug' });
    await user.click(within(row).getByRole('button', { name: 'Approve' }));
    const name = within(row).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Coffee Plug');
    await user.click(within(row).getByRole('radio', { name: 'Bedroom' }));
    await user.click(within(row).getByRole('button', { name: 'Confirm approval' }));
    await waitFor(() =>
      expect(sent('POST', '/approve')?.body).toEqual({ name: 'Coffee Plug', groupIds: [GROUP_ID] }),
    );
    expect(await screen.findByText('Bedroom Light was added.')).toBeInTheDocument();
  });

  it('[FR-DISC-05] reject a candidate', async () => {
    const { user } = renderApp('/devices/new');
    await connectRealtime();
    const row = await screen.findByRole('listitem', { name: 'Kitchen Plug' });
    server.use(http.get(api('/discovery/candidates'), () => HttpResponse.json({ items: [] })));
    await user.click(within(row).getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(
        sent('POST', '/discovery/candidates/cand_01JF8Z3W5Q9V2K7M4N6P8R0001/reject'),
      ).toBeDefined(),
    );
    expect(await screen.findByText(/No devices waiting for approval/)).toBeInTheDocument();
  });
});

describe('Edit and remove (FR-DEV-04/05)', () => {
  it('[FR-DEV-04] edits name, type, metadata and groups, sending only what changed', async () => {
    const updated = lightDevice({ rev: 3, name: 'Reading Lamp' });
    server.use(http.patch(api('/devices/:id'), () => HttpResponse.json(updated)));
    const { user } = renderApp(`/devices/${LIGHT_ID}/edit`);
    await connectRealtime();
    const name = await screen.findByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Reading Lamp');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'switch');
    // metadata: change floor, remove room, add a boolean
    const floor = screen.getByRole('spinbutton', { name: 'Metadata value 2' });
    await user.clear(floor);
    await user.type(floor, '2');
    await user.click(screen.getByRole('button', { name: 'Remove metadata entry 1' }));
    await user.click(screen.getByRole('button', { name: 'Add entry' }));
    await user.type(screen.getByRole('textbox', { name: 'Metadata key 2' }), 'dimmable');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Metadata type 2' }), 'boolean');
    await user.click(screen.getByRole('radio', { name: 'Empty' }));
    await user.click(await screen.findByRole('button', { name: 'Move' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByRole('heading', { name: 'Reading Lamp', level: 1 }),
    ).toBeInTheDocument();
    expect(sent('PATCH', `/devices/${LIGHT_ID}`)?.body).toEqual({
      name: 'Reading Lamp',
      type: 'switch',
      metadata: { floor: 2, dimmable: true },
      groupIds: [EMPTY_GROUP_ID],
    });
  });

  it('[FR-DEV-04] basic form checks: nothing changed, bad number, server error', async () => {
    server.use(
      http.patch(api('/devices/:id'), () =>
        HttpResponse.json(
          { error: { code: 'CONFLICT', message: 'Name already in use' } },
          { status: 409 },
        ),
      ),
    );
    const { user } = renderApp(`/devices/${LIGHT_ID}/edit`);
    await connectRealtime();
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing to save');
    await user.click(screen.getByRole('button', { name: 'Add entry' }));
    await user.type(screen.getByRole('textbox', { name: 'Metadata key 3' }), 'watts');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Metadata type 3' }), 'number');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Metadata "watts" must be a number.');
    await user.click(screen.getByRole('button', { name: 'Remove metadata entry 3' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.type(name, ' 2');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Name already in use');
  });

  it('[FR-DEV-05] remove asks for confirmation; cancel keeps the device', async () => {
    const { user } = renderApp(`/devices/${LIGHT_ID}`);
    await connectRealtime();
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Remove Bedroom Light?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await slideConfirm(user, screen.getByRole('button', { name: 'Slide to remove device' }));
    expect(await screen.findByRole('heading', { name: 'Devices' })).toBeInTheDocument();
    expect(sent('DELETE', `/devices/${LIGHT_ID}`)).toBeDefined();
    expect(screen.queryByRole('article', { name: 'Bedroom Light' })).not.toBeInTheDocument();
    expect(screen.getByText('Bedroom Light was removed.')).toBeInTheDocument();
  });

  it('[FR-SIM-05] takes a simulated device offline and brings it back', async () => {
    server.use(
      http.post(api('/simulator/devices/:id/connectivity'), () =>
        HttpResponse.json(
          lightDevice({
            status: 'offline',
            state: { ...fixture<object>('DeviceState.confirmed'), version: 9 } as never,
          }),
        ),
      ),
    );
    const { user } = renderApp(`/devices/${LIGHT_ID}`);
    await connectRealtime();
    await user.click(await screen.findByRole('button', { name: 'Take offline' }));
    expect(await screen.findByRole('button', { name: 'Bring online' })).toBeInTheDocument();
    expect(sent('POST', '/connectivity')?.body).toEqual({ online: false });
    expect(screen.getByRole('note')).toHaveTextContent('This device is offline');
  });

  it('[FR-SIM-05] shows a connectivity error inline', async () => {
    server.use(
      http.post(api('/simulator/devices/:id/connectivity'), () =>
        HttpResponse.json(
          { error: { code: 'NOT_FOUND', message: 'Not a simulated device' } },
          { status: 404 },
        ),
      ),
    );
    const { user } = renderApp(`/devices/${SENSOR_ID}`);
    await connectRealtime();
    await user.click(await screen.findByRole('button', { name: 'Bring online' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not a simulated device');
  });
});

describe('Groups page (FR-DEV-07)', () => {
  it('[FR-DEV-07] creates a group', async () => {
    const { user } = renderApp('/groups');
    await connectRealtime();
    const form = await screen.findByRole('form', { name: 'New group' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Bedroom');
    await user.type(
      within(form).getByRole('textbox', { name: 'Description (optional)' }),
      'Upstairs',
    );
    await user.click(within(form).getByRole('button', { name: 'Create group' }));
    await waitFor(() =>
      expect(sent('POST', '/api/v1/groups')?.body).toEqual({
        name: 'Bedroom',
        description: 'Upstairs',
      }),
    );
    await waitFor(() =>
      expect(within(form).getByRole('textbox', { name: 'Name' })).toHaveValue(''),
    );
  });

  it('[FR-DEV-07] renames and describes a group', async () => {
    server.use(
      http.patch(api('/groups/:id'), () =>
        HttpResponse.json({ ...fixture<object>('Group.bedroom'), name: 'Main bedroom' }),
      ),
    );
    const { user } = renderApp('/groups');
    await connectRealtime();
    const row = await screen.findByRole('listitem', { name: 'Bedroom' });
    await user.click(within(row).getByRole('button', { name: 'Rename' }));
    const name = within(row).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Main bedroom');
    await user.clear(within(row).getByRole('textbox', { name: 'Description' }));
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent('PATCH', `/groups/${GROUP_ID}`)?.body).toEqual({
        name: 'Main bedroom',
        description: '',
      }),
    );
    expect(await screen.findByRole('listitem', { name: 'Main bedroom' })).toBeInTheDocument();
  });

  it('[FR-DEV-07] sets members', async () => {
    server.use(
      http.post(api('/groups/:id/members'), () =>
        HttpResponse.json({
          group: { ...fixture<object>('Group.bedroom'), deviceIds: [LIGHT_ID, SENSOR_ID] },
          moved: [{ deviceId: SENSOR_ID, toGroupId: GROUP_ID }],
        }),
      ),
    );
    const { user } = renderApp('/groups');
    await connectRealtime();
    const row = await screen.findByRole('listitem', { name: 'Bedroom' });
    await user.click(await screen.findByRole('button', { name: 'Move Hall Sensor to…' }));
    await user.click(screen.getByRole('menuitem', { name: 'Bedroom' }));
    await waitFor(() =>
      expect(sent('POST', `/groups/${GROUP_ID}/members`)?.body).toEqual({
        deviceIds: [SENSOR_ID],
      }),
    );
    const members = within(row).getByRole('group', { name: 'Devices in Bedroom' });
    expect(within(members).getByRole('link', { name: 'Bedroom Light' })).toBeInTheDocument();
    expect(within(members).getByRole('link', { name: 'Hall Sensor' })).toBeInTheDocument();
  });

  it('[FR-DEV-07] deletes a group after confirmation', async () => {
    const { user } = renderApp('/groups');
    await connectRealtime();
    const row = await screen.findByRole('listitem', { name: 'Empty' });
    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    await slideConfirm(user, screen.getByRole('button', { name: 'Slide to delete group' }));
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: 'Empty' })).not.toBeInTheDocument(),
    );
    expect(sent('DELETE', `/groups/${EMPTY_GROUP_ID}`)).toBeDefined();
  });
});
