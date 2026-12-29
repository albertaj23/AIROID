import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EMPTY_GROUP_ID, GROUP_ID, LIGHT_ID, lightDevice } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const patch = () => requests.filter((r) => r.method === 'PATCH').at(-1);

describe('Single-choice group picker (18.4)', () => {
  it('offers radios with "No group" and asks before moving a device', async () => {
    server.use(
      http.patch(api('/devices/:id'), () =>
        HttpResponse.json(lightDevice({ rev: 3, groupIds: [EMPTY_GROUP_ID] })),
      ),
    );
    const { user } = renderApp(`/devices/${LIGHT_ID}/edit`);
    await connectRealtime();
    const picker = await screen.findByRole('group', { name: 'Group' });
    expect(
      within(picker)
        .getAllByRole('radio')
        .map((r) => r.getAttribute('type')),
    ).toEqual(['radio', 'radio', 'radio']);
    expect(within(picker).getByRole('radio', { name: 'Bedroom' })).toBeChecked();

    await user.click(within(picker).getByRole('radio', { name: 'Empty' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Move Bedroom Light from Bedroom to Empty?');
    // Cancel keeps the old choice, and nothing is saved.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(picker).getByRole('radio', { name: 'Bedroom' })).toBeChecked();

    await user.click(within(picker).getByRole('radio', { name: 'Empty' }));
    await user.click(await screen.findByRole('button', { name: 'Move' }));
    expect(within(picker).getByRole('radio', { name: 'Empty' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patch()?.body).toEqual({ groupIds: [EMPTY_GROUP_ID] }));
  });

  it('"No group" removes the device from its group without asking', async () => {
    server.use(
      http.patch(api('/devices/:id'), () =>
        HttpResponse.json(lightDevice({ rev: 3, groupIds: [] })),
      ),
    );
    const { user } = renderApp(`/devices/${LIGHT_ID}/edit`);
    await connectRealtime();
    const picker = await screen.findByRole('group', { name: 'Group' });
    await user.click(within(picker).getByRole('radio', { name: 'No group' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patch()?.body).toEqual({ groupIds: [] }));
    expect(GROUP_ID).toBeTruthy();
  });

  it('adding a device picks one group with no move question', async () => {
    const { user } = renderApp('/devices/new');
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Simulated device' });
    const picker = await within(panel).findByRole('group', { name: 'Group (optional)' });
    expect(within(picker).getByRole('radio', { name: 'No group' })).toBeChecked();
    await user.click(within(picker).getByRole('radio', { name: 'Bedroom' }));
    await user.click(within(picker).getByRole('radio', { name: 'Empty' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(within(picker).getByRole('radio', { name: 'Bedroom' })).not.toBeChecked();
  });
});
