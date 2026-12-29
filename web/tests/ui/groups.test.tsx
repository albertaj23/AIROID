import type { CommandRecord, Device, Group } from '@nexus/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IDEMPOTENCY_KEY_PATTERN } from '../../src/lib/idempotency';
import {
  GROUP_ID,
  LIGHT_ID,
  SENSOR_ID,
  devId,
  envelope,
  lightDevice,
  listDevices,
} from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, serverPush, slideConfirm } from './harness';

installMockApi();

const sent = (method: string, suffix: string) =>
  requests.filter((r) => r.method === method && r.path.endsWith(suffix));

const PORCH = devId(5);
const KITCHEN_ID = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0003';

/** Bedroom: two lights and a sensor. Kitchen: one light. Porch light is in Bedroom too. */
function hub(extraLights = 0) {
  const base = listDevices();
  const light2 = {
    ...lightDevice(),
    id: PORCH,
    name: 'Porch light',
    groupIds: [GROUP_ID],
  } as Device;
  const kitchenLight = {
    ...lightDevice(),
    id: devId(6),
    name: 'Hall light',
    groupIds: [KITCHEN_ID],
  } as Device;
  const more = Array.from({ length: extraLights }, (_, i) => ({
    ...lightDevice(),
    id: devId(20 + i),
    name: `Extra ${i}`,
    groupIds: [GROUP_ID],
  })) as Device[];
  const devices = [...base, light2, kitchenLight, ...more];
  const bedroom: Group = {
    ...fixture<{ items: Group[] }>('GroupListResponse.basic').items[0]!,
    deviceIds: [LIGHT_ID, PORCH, ...more.map((d) => d.id)],
  };
  const kitchen: Group = {
    ...bedroom,
    id: KITCHEN_ID,
    name: 'Kitchen',
    deviceIds: [devId(6)],
  };
  server.use(
    http.get(api('/devices'), () => HttpResponse.json({ items: devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: [bedroom, kitchen] })),
  );
  return { devices, bedroom, kitchen };
}

const cmd = (n: number, deviceId: string, status: CommandRecord['status'] = 'pending') =>
  ({
    id: `cmd_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`,
    deviceId,
    request: { type: 'set', capability: 'power', value: false },
    status,
    createdAt: '2026-12-25T10:00:00.000Z',
    ...(status === 'rejected'
      ? { error: { code: 'VALIDATION_FAILED', message: 'Not allowed' } }
      : {}),
  }) as CommandRecord;

describe('Groups page panels (ADR-0011, 18)', () => {
  it('shows each group as a zone with dock chips, a status line and an Ungrouped tray', async () => {
    hub();
    renderApp('/groups');
    await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    await waitFor(() => expect(bedroom.querySelectorAll('svg[data-size="dock"]').length).toBe(2));
    expect(within(bedroom).getByText('2 devices')).toBeInTheDocument();
    expect(within(bedroom).getByRole('group', { name: 'Actions for Bedroom' })).toBeInTheDocument();
    const kitchen = screen.getByRole('listitem', { name: 'Kitchen' });
    expect(within(kitchen).getByText('Hall light')).toBeInTheDocument();
    const ungrouped = screen.getByRole('region', { name: 'Ungrouped' });
    expect(within(ungrouped).getByText('Hall Sensor')).toBeInTheDocument();
    expect(within(ungrouped).queryByRole('button', { name: 'All on' })).not.toBeInTheDocument();
  });

  it('has no member editor: each zone is the editor', async () => {
    hub();
    renderApp('/groups');
    await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    expect(within(bedroom).getByRole('group', { name: 'Bedroom' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Members' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'New group' })).toHaveTextContent(
      'Drop devices here to start a group',
    );
    expect(screen.getByRole('button', { name: 'Drag Hall light' })).toHaveAccessibleDescription(
      /Space or Enter to pick up/,
    );
  });
});

describe('Group actions (18.3)', () => {
  it('sends one command with a fresh key and follows every member to its result, with a partial failure', async () => {
    hub();
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json(
          {
            groupId: GROUP_ID,
            items: [
              { deviceId: LIGHT_ID, outcome: 'submitted', command: cmd(1, LIGHT_ID) },
              { deviceId: PORCH, outcome: 'submitted', command: cmd(2, PORCH) },
            ],
          },
          { status: 202 },
        ),
      ),
    );
    const { user } = renderApp('/groups');
    const ws = await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    await user.click(within(bedroom).getByRole('button', { name: 'All off' }));

    const summary = () => bedroom.querySelector('.group-results__summary');
    await waitFor(() => expect(summary()).toHaveTextContent('Sending to 2…'));
    expect(summary()).not.toHaveTextContent(/done/);
    expect(sent('POST', `/groups/${GROUP_ID}/commands`)).toHaveLength(1);
    const body = sent('POST', `/groups/${GROUP_ID}/commands`)[0]!.body as {
      capability: string;
      value: boolean;
      idempotencyKey: string;
    };
    expect(body).toMatchObject({ capability: 'power', value: false });
    expect(body.idempotencyKey).toMatch(IDEMPOTENCY_KEY_PATTERN);
    expect(within(bedroom).getAllByText('Waiting…')).toHaveLength(2);

    await serverPush(
      ws,
      envelope<'command:result'>('CommandResultMessage.ok', 2, {
        command: cmd(1, LIGHT_ID, 'succeeded'),
      }),
    );
    await waitFor(() => expect(summary()).toHaveTextContent('1 of 2 finished · 1 waiting'));
    expect(summary()).not.toHaveTextContent('done');

    await serverPush(
      ws,
      envelope<'command:result'>('CommandResultMessage.ok', 3, {
        command: {
          ...cmd(2, PORCH, 'failed'),
          error: { code: 'DEVICE_OFFLINE', message: 'Device is offline' },
        } as never,
      }),
    );
    await waitFor(() =>
      expect(summary()).toHaveTextContent('1 of 2 done · 1 failed (Porch light: device offline)'),
    );
    expect(within(bedroom).getByText('Failed (device offline)')).toBeInTheDocument();
    await user.click(within(bedroom).getByRole('button', { name: 'Dismiss' }));
    expect(summary()).toBeNull();
  });

  it('shows skipped members with the reason and a rejected member as final', async () => {
    hub();
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json(
          {
            groupId: GROUP_ID,
            items: [
              { deviceId: LIGHT_ID, outcome: 'submitted', command: cmd(1, LIGHT_ID, 'succeeded') },
              { deviceId: PORCH, outcome: 'submitted', command: cmd(2, PORCH, 'rejected') },
              { deviceId: SENSOR_ID, outcome: 'skipped', reason: 'no_capability' },
            ],
          },
          { status: 202 },
        ),
      ),
    );
    const { user } = renderApp('/groups');
    await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    await user.click(within(bedroom).getByRole('button', { name: 'All on' }));
    await waitFor(() =>
      expect(bedroom.querySelector('.group-results__summary')).toHaveTextContent(
        '1 of 2 done · 1 failed (Porch light: not allowed) · 1 skipped',
      ),
    );
    expect(within(bedroom).getByText('Skipped (no power)')).toBeInTheDocument();
  });

  it('previews a brightness change and sends the slider value', async () => {
    hub();
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json({ groupId: GROUP_ID, items: [] }, { status: 202 }),
      ),
    );
    const { user } = renderApp('/groups');
    await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    const slider = within(bedroom).getByRole('slider', { name: 'Brightness for 2 lights' });
    fireEvent.change(slider, { target: { value: '60' } });
    expect(within(bedroom).getByText('Sets brightness to 60% on 2 lights.')).toBeInTheDocument();
    await user.click(within(bedroom).getByRole('button', { name: 'Apply brightness to 2 lights' }));
    await waitFor(() => expect(sent('POST', `/groups/${GROUP_ID}/commands`)).toHaveLength(1));
    expect(sent('POST', `/groups/${GROUP_ID}/commands`)[0]!.body).toMatchObject({
      capability: 'brightness',
    });
  });

  it('asks before acting on more than five devices', async () => {
    hub(4); // six lights in Bedroom
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json({ groupId: GROUP_ID, items: [] }, { status: 202 }),
      ),
    );
    const { user } = renderApp('/groups');
    await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    await user.click(within(bedroom).getByRole('button', { name: 'All off' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Turns off 6 lights.');
    expect(sent('POST', `/groups/${GROUP_ID}/commands`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(sent('POST', `/groups/${GROUP_ID}/commands`)).toHaveLength(0);
    await user.click(within(bedroom).getByRole('button', { name: 'All off' }));
    await slideConfirm(
      user,
      await screen.findByRole('button', { name: 'Slide to send to 6 lights' }),
    );
    await waitFor(() => expect(sent('POST', `/groups/${GROUP_ID}/commands`)).toHaveLength(1));
  });

  it('reports a failed request as nothing sent', async () => {
    hub();
    server.use(
      http.post(api('/groups/:id/commands'), () =>
        HttpResponse.json(fixture('ErrorResponse.validation'), { status: 400 }),
      ),
    );
    const { user } = renderApp('/groups');
    await connectRealtime();
    const bedroom = await screen.findByRole('listitem', { name: 'Bedroom' });
    await user.click(within(bedroom).getByRole('button', { name: 'All off' }));
    expect(await within(bedroom).findByRole('alert')).toHaveTextContent('Nothing was sent');
  });
});
