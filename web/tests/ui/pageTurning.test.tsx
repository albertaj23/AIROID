/** UI8-01: page turning (design 22.2): rail direction, and previous/next device in a group. */
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { railIndex } from '../../src/components/shell/nav';
import { MOTION_KEY } from '../../src/lib/themeCore';
import { devId, lightDevice } from '../mocks/factories';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { renderApp } from './harness';

installMockApi();

const ids = [devId(21), devId(22), devId(23)] as const;
const lamps = () =>
  ['Lamp A', 'Lamp B', 'Lamp C'].map((name, i) => lightDevice({ id: ids[i]!, name, groupIds: [] }));
const title = (name: string) => screen.findByRole('heading', { name, level: 1 });
const route = () => document.querySelector<HTMLElement>('[data-route-transition]:last-of-type')!;
const rail = () => screen.findByRole('complementary', { name: 'Primary' });

beforeEach(() => {
  window.scrollTo = vi.fn();
  localStorage.clear();
  server.use(http.get(api('/devices'), () => HttpResponse.json({ items: lamps() })));
});

describe('Previous and next device (UI8-01)', () => {
  it('[FR-UI-04] the buttons walk the group by name and stop at both ends', async () => {
    const { user } = renderApp(`/devices/${ids[0]}`);
    await title('Lamp A');
    expect(screen.getByRole('button', { name: 'Previous device' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next device: Lamp B' }));
    await title('Lamp B');
    // The keyboard stays on the button it used.
    expect(screen.getByRole('button', { name: 'Next device: Lamp C' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Next device: Lamp C' }));
    await title('Lamp C');
    expect(screen.getByRole('button', { name: 'Next device' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous device: Lamp B' })).toHaveFocus();
  });

  it('[FR-UI-04] [ and ] turn the page, but not with a modifier or while typing', async () => {
    const { user } = renderApp(`/devices/${ids[1]}`);
    await title('Lamp B');
    await user.keyboard(']');
    await title('Lamp C');
    await user.keyboard('[[');
    await title('Lamp B');
    await user.keyboard('{Control>}]{/Control}{Meta>}]{/Meta}{Alt>}]{/Alt}');
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Lamp B');
    await user.click(document.querySelector<HTMLElement>('.rename__name')!);
    const field = screen.getByRole('textbox', { name: 'Name of Lamp B' });
    await user.type(field, ']');
    expect((field as HTMLInputElement).value).toContain(']');
    expect(screen.queryByRole('heading', { name: 'Lamp C' })).not.toBeInTheDocument();
  });

  it('[FR-UI-04] a next device slides in from the right, a previous one from the left', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    const { user } = renderApp(`/devices/${ids[0]}`);
    await title('Lamp A');
    await user.keyboard(']');
    await title('Lamp B');
    expect(route()).toHaveAttribute('data-turn', 'x');
    expect(route()).toHaveAttribute('data-from', '32');
    await user.keyboard('[[');
    await title('Lamp A');
    expect(route()).toHaveAttribute('data-from', '-32');
  });
});

describe('Rail direction (UI8-01)', () => {
  it('[FR-UI-01] the order is the navigation order, and device pages count as Devices', () => {
    const at = (pathname: string, hash = '') => railIndex({ pathname, hash });
    expect(at('/')).toBeLessThan(at('/', '#devices'));
    expect(at('/groups')).toBeLessThan(at('/events'));
    expect(at('/account')).toBeLessThan(at('/admin/users'));
    expect(at(`/devices/${ids[0]}`)).toBe(at('/', '#devices'));
    expect(at('/devices/new')).toBe(at('/', '#devices'));
  });

  it('[FR-UI-01] a later page slides in from below, an earlier one from above', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    const { user } = renderApp('/');
    await screen.findByRole('heading', { name: 'Devices' });
    const links = within(await rail());
    await user.click(links.getByRole('link', { name: 'Activity' }));
    await screen.findByRole('heading', { name: 'Activity', level: 1 });
    await waitFor(() => expect(route()).toHaveAttribute('data-from', '24'));
    expect(route()).toHaveAttribute('data-turn', 'y');
    expect(route().style.opacity).not.toBe('0');
    await user.click(links.getByRole('link', { name: 'Groups' }));
    await screen.findByRole('heading', { name: 'Groups', level: 1 });
    await waitFor(() => expect(route()).toHaveAttribute('data-from', '-24'));
  });
});
