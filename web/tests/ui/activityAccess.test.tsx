// Who sees activity (contract 2.4.0): what the app hides, shows and saves.
import type { NetworkMembership } from '@nexus/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LIGHT_ID } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { connectRealtime, renderApp, serverPush, slideConfirm } from './harness';
import {
  HOME,
  LAKE,
  accessFor,
  homeAdmin,
  hubError,
  lakeMember,
  member,
  world,
} from './networksWorld';

installMockApi();

const plain = member(HOME, 'Home');
type See = { canSeeActivity?: boolean; activityAccess?: string };

/** The account's networks as GET /networks answers; `set` changes the answer. */
function hub(list: NetworkMembership[], see: Record<string, See> = {}) {
  const w = world(list);
  let now = see;
  server.use(
    http.get(api('/networks'), () =>
      HttpResponse.json({
        items: list.map((n) => ({
          ...fixture<{ items: object[] }>('NetworkList.basic').items[0]!,
          ...n,
          ...now[n.id],
        })),
      }),
    ),
  );
  return {
    ...w,
    see(next: Record<string, See>) {
      now = next;
    },
  };
}
const calls = (path: RegExp, method = 'GET') =>
  requests.filter((r) => r.method === method && path.test(r.path));
const lines = () => [...document.querySelectorAll('.activity-line')];
const accessChanged = (ws: Parameters<typeof serverPush>[0], list: NetworkMembership[]) =>
  serverPush(ws, {
    ...fixture<object>('AccessChangedMessage.member'),
    data: { access: accessFor(list) },
  });

describe('[FR-AUTH-01] without access to activity', () => {
  it('a direct visit says so in one line and asks for no events', async () => {
    hub([plain], { [HOME]: { canSeeActivity: false } });
    renderApp('/events');
    await connectRealtime();
    expect(await screen.findByText(/Only some people can see activity/)).toBeInTheDocument();
    expect(calls(/\/events$/)).toHaveLength(0);
    expect(screen.queryByRole('link', { name: 'Activity' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'The last hour' })).toBeNull();
  });

  it('the Overview has no activity card and the device page no history', async () => {
    hub([plain], { [HOME]: { canSeeActivity: false } });
    const { unmount } = renderApp('/');
    await connectRealtime();
    await screen.findAllByText('Bedroom Light');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Activity' })).toBeNull());
    expect(screen.queryByRole('region', { name: 'Recent activity' })).toBeNull();
    expect(calls(/\/events$/)).toHaveLength(0);
    unmount();

    renderApp(`/devices/${LIGHT_ID}`);
    await connectRealtime();
    await screen.findByRole('heading', { name: 'Controls' });
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Activity' })).toBeNull());
    expect(screen.queryByRole('region', { name: 'Command history' })).toBeNull();
    expect(calls(/\/commands$/)).toHaveLength(0);
  });

  it('takes the page and the cached history away at once when access.changed says so', async () => {
    const w = hub([plain], { [HOME]: { canSeeActivity: true } });
    const { services } = renderApp('/events');
    const ws = await connectRealtime();
    await waitFor(() => expect(lines().length).toBeGreaterThan(0));
    w.see({ [HOME]: { canSeeActivity: false } });
    await accessChanged(ws, [plain]);
    expect(await screen.findByText(/Only some people can see activity/)).toBeInTheDocument();
    expect(lines()).toHaveLength(0);
    await waitFor(() =>
      expect(
        services.queryClient
          .getQueryCache()
          .findAll({ queryKey: ['events'] })
          .filter((q) => q.state.data !== undefined),
      ).toHaveLength(0),
    );
    // And gives them back.
    w.see({ [HOME]: { canSeeActivity: true } });
    await accessChanged(ws, [plain]);
    await waitFor(() => expect(lines().length).toBeGreaterThan(0));
    expect(screen.getByRole('link', { name: 'Activity' })).toBeInTheDocument();
  });

  it('with several networks, shows only the ones that allow it', async () => {
    hub([plain, lakeMember], { [HOME]: { canSeeActivity: false } });
    renderApp('/events');
    await connectRealtime();
    // The fixture's event is the light's, which is in Home.
    expect(await screen.findByText('Quiet so far')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Activity' })).toBeInTheDocument();
    expect(screen.queryByText(/What happened at Home/)).toBeNull();
    expect(lines()).toHaveLength(0);
    expect(LAKE).not.toBe(HOME);
  });
});

describe('[FR-AUTH-01] the label on the Activity page', () => {
  it('says who can see it, and links to the setting for an admin only', async () => {
    hub([homeAdmin], { [HOME]: { activityAccess: 'chosen' } });
    const { unmount } = renderApp('/events');
    await connectRealtime();
    expect(
      await screen.findByRole('link', { name: 'Chosen people in Home can see this' }),
    ).toHaveAttribute('href', `/networks/${HOME}`);
    unmount();

    hub([plain], { [HOME]: { activityAccess: 'members' } });
    renderApp('/events');
    await connectRealtime();
    expect(await screen.findByText('Everyone in Home can see this')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /can see this/ })).toBeNull();
  });
});

describe('[FR-AUTH-01] the setting on the network page', () => {
  const people = [
    { userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001', username: 'nia', role: 'admin' },
    { userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0002', username: 'sam', role: 'member' },
  ].map((p) => ({
    ...p,
    status: 'active',
    joinedAt: '2026-12-28T10:15:30.123Z',
    canSeeActivity: false,
  }));
  async function openSetting(see: See) {
    const w = hub([homeAdmin], { [HOME]: see });
    server.use(http.get(api('/networks/:id/members'), () => HttpResponse.json({ items: people })));
    const view = renderApp(`/networks/${HOME}`);
    await connectRealtime();
    const panel = await screen.findByRole('region', { name: 'Who can see activity' });
    return { ...w, ...view, panel: within(panel) };
  }

  it('saves a choice at once', async () => {
    const { user, panel, see } = await openSetting({ activityAccess: 'members' });
    expect(panel.getByRole('radio', { name: 'Everyone in Home' })).toBeChecked();
    expect(await panel.findByText('All 2 people in Home can see activity.')).toBeInTheDocument();
    see({ [HOME]: { activityAccess: 'admins' } });
    await user.click(panel.getByRole('radio', { name: 'Only admins' }));
    await waitFor(() =>
      expect(calls(/\/networks\/[^/]+$/, 'PATCH').at(-1)?.body).toEqual({
        activityAccess: 'admins',
      }),
    );
    await waitFor(() => expect(panel.getByRole('radio', { name: 'Only admins' })).toBeChecked());
    expect(panel.getByText('Only admins can see activity.')).toBeInTheDocument();
  });

  it('puts the choice back and says why when it is refused', async () => {
    const { user, panel } = await openSetting({ activityAccess: 'members' });
    server.use(http.patch(api('/networks/:id'), () => hubError(403, 'FORBIDDEN', 'Admins only')));
    await user.click(panel.getByRole('radio', { name: 'Only admins' }));
    expect(await panel.findByRole('alert')).toHaveTextContent('Not saved.');
    expect(panel.getByRole('radio', { name: 'Everyone in Home' })).toBeChecked();
  });

  it('has a switch per member who is not an admin, and rolls a failed one back', async () => {
    const { user, panel } = await openSetting({ activityAccess: 'chosen' });
    const sam = await panel.findByRole('switch', { name: 'sam' });
    expect(panel.queryByRole('switch', { name: 'nia' })).toBeNull();
    expect(sam).not.toBeChecked();
    await user.click(sam);
    await waitFor(() =>
      expect(calls(/\/members\//, 'PATCH').at(-1)?.body).toEqual({ canSeeActivity: true }),
    );
    server.use(
      http.patch(api('/networks/:id/members/:userId'), () =>
        hubError(500, 'INTERNAL', 'Database is busy'),
      ),
    );
    await waitFor(() => expect(sam).toBeEnabled());
    await user.click(sam);
    expect(await panel.findByRole('alert')).toHaveTextContent('sam was not changed.');
    expect(sam).not.toBeChecked();
  });
});

describe('[FR-CMD-05] Try again on a failed command', () => {
  const failed = (capability: string, value: unknown) => ({
    items: [
      {
        id: 'evt_01JF8Z3W5Q9V2K7M4N6P8R0007',
        type: 'command.failed',
        deviceId: LIGHT_ID,
        payload: {
          commandId: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0001',
          commandType: 'set',
          capability,
          value,
          status: 'timed_out',
          error: { code: 'ADAPTER_TIMEOUT', message: 'Device did not answer' },
        },
        timestamp: '2026-12-23T10:15:00.000Z',
      },
    ],
  });
  const sent = () => calls(/\/commands$/, 'POST').map((r) => r.body as Record<string, unknown>);

  it('sends a new command with a new key, and keeps technical words under Details', async () => {
    server.use(http.get(api('/events'), () => HttpResponse.json(failed('brightness', 40))));
    const { user } = renderApp('/events');
    await connectRealtime();
    const again = await screen.findByRole('button', { name: 'Try again: Bedroom Light' });
    expect(screen.queryByText(/ADAPTER_TIMEOUT/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText(/Error code: ADAPTER_TIMEOUT/)).toBeInTheDocument();
    await user.click(again);
    await waitFor(() => expect(sent()).toHaveLength(1));
    await waitFor(() => expect(again).toBeEnabled());
    await user.click(again);
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[0]).toMatchObject({ type: 'set', capability: 'brightness', value: 40 });
    expect(sent()[0]!.idempotencyKey).not.toBe(sent()[1]!.idempotencyKey);
  });

  it('never unlocks without the slide', async () => {
    const lock = {
      ...fixture<{ items: Record<string, unknown>[] }>('DeviceListResponse.with_state').items[0]!,
      capabilities: [{ name: 'locked', type: 'boolean', writable: true, label: 'Lock' }],
      state: undefined,
    };
    delete lock.state;
    server.use(
      http.get(api('/devices'), () => HttpResponse.json({ items: [lock] })),
      http.get(api('/events'), () => HttpResponse.json(failed('locked', false))),
    );
    const { user } = renderApp('/events');
    await connectRealtime();
    await user.click(await screen.findByRole('button', { name: /^Try again/ }));
    expect(sent()).toHaveLength(0);
    await slideConfirm(user, screen.getByRole('button', { name: 'Slide to unlock' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ capability: 'locked', value: false });
  });
});
