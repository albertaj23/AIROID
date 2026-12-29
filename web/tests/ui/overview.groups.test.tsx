import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../../src/app/AppProviders';
import { AppRoutes } from '../../src/app/AppRoutes';
import { devId, groups as fixtureGroups, lightDevice } from '../mocks/factories';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { api, http, HttpResponse } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { makeServices, renderApp } from './harness';

installMockApi();

const GA = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0011';
const GB = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0012';
const GC = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0013';
const GD = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0014';

const grp = (id: string, name: string, description?: string) => ({
  ...fixtureGroups()[0]!,
  id,
  name,
  ...(description ? { description } : {}),
  deviceIds: [],
});
const lamp = (n: number, name: string, groupIds: string[], power = true, status = 'online') => {
  const base = lightDevice({ id: devId(n), name, groupIds });
  return {
    ...base,
    status,
    state: { ...base.state!, deviceId: devId(n), reported: { ...base.state!.reported, power } },
  };
};

function serve(devices: unknown[], groups: unknown[]) {
  server.use(
    http.get(api('/devices'), () => HttpResponse.json({ items: devices })),
    http.get(api('/groups'), () => HttpResponse.json({ items: groups })),
  );
}

/** Kitchen (3: two on, one offline), Den (1), and one loose lamp. */
function kitchenDenLoose() {
  serve(
    [
      lamp(21, 'Counter lamp', [GA]),
      lamp(22, 'Sink lamp', [GA]),
      lamp(23, 'Pantry lamp', [GA], false, 'offline'),
      lamp(24, 'Desk lamp', [GB]),
      lamp(25, 'Loose lamp', []),
    ],
    [grp(GA, 'Kitchen', 'Where the food is'), grp(GB, 'Den'), grp(GC, 'Empty room')],
  );
}

const setWidth = (w: number) =>
  act(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
    window.dispatchEvent(new Event('resize'));
  });

class FakeIO {
  constructor(readonly cb: IntersectionObserverCallback) {
    FakeIO.all.push(this);
  }
  static all: FakeIO[] = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
const stageOut = () =>
  act(() => {
    for (const io of FakeIO.all)
      io.cb(
        [
          {
            isIntersecting: false,
            boundingClientRect: { bottom: -20 },
          } as IntersectionObserverEntry,
        ],
        io as unknown as IntersectionObserver,
      );
  });

const realWidth = window.innerWidth;
beforeEach(() => {
  FakeIO.all = [];
  vi.stubGlobal('IntersectionObserver', FakeIO);
  window.scrollTo = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: realWidth,
  });
});

const stage = async () => screen.findByRole('list', { name: 'Devices on the Stage' });

describe('Overview clusters (UI3-02, 18.1)', () => {
  it('[UI3-02] draws one cluster per group with name, count and status summary; Ungrouped last; empty groups skipped', async () => {
    kitchenDenLoose();
    renderApp('/');
    const list = await stage();
    const frames = Array.from(list.querySelectorAll<HTMLElement>(':scope > .cluster'));
    expect(frames.map((f) => f.dataset.cluster)).toEqual([GB, GA, '_none']);
    const kitchen = frames[1]!;
    expect(within(kitchen).getByRole('heading', { name: 'Kitchen' })).toBeInTheDocument();
    expect(within(kitchen).getByText('3 devices')).toBeInTheDocument();
    expect(within(kitchen).getByText('2 on · 1 offline')).toBeInTheDocument();
    const members = within(within(kitchen).getByRole('list', { name: 'Kitchen devices' }));
    expect(members.getAllByRole('button')).toHaveLength(3);
    const loose = frames[2]!;
    expect(within(loose).getByRole('heading', { name: 'Ungrouped' })).toBeInTheDocument();
    expect(within(loose).queryByRole('button', { name: 'Ungrouped' })).toBeNull();
    expect(within(loose).getByText('1 device')).toBeInTheDocument();
    // Every cluster has its own floor line.
    expect(list.querySelectorAll('.cluster__floor')).toHaveLength(3);
  });

  it('[UI3-02] no Ungrouped cluster when every device has a group', async () => {
    serve([lamp(21, 'Counter lamp', [GA])], [grp(GA, 'Kitchen')]);
    renderApp('/');
    const list = await stage();
    expect(list.querySelectorAll(':scope > .cluster')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Ungrouped' })).toBeNull();
  });

  it('[UI3-02] the layout follows the viewport: side by side, 2 per row, stacked; recomputed on resize', async () => {
    kitchenDenLoose();
    await setWidth(1440);
    renderApp('/');
    const list = await stage();
    expect(list).toHaveAttribute('data-mode', 'side');
    expect(list).toHaveAttribute('data-cols', '3');
    // Widths are proportional to the member count (3, 1, 1 -> --w).
    const w = Array.from(list.querySelectorAll<HTMLElement>(':scope > .cluster')).map((c) =>
      c.style.getPropertyValue('--w'),
    );
    expect(w).toEqual(['1', '3', '1']);
    await setWidth(800);
    await waitFor(() => expect(list).toHaveAttribute('data-mode', 'grid'));
    expect(list).toHaveAttribute('data-cols', '2');
    await setWidth(390);
    await waitFor(() => expect(list).toHaveAttribute('data-mode', 'stack'));
    expect(list).toHaveAttribute('data-breakpoint', 'phone');
  });

  it('[UI3-02] four to six clusters become a 3-column grid of card Objects', async () => {
    const gs = [GA, GB, GC, GD];
    serve(
      gs.map((g, i) => lamp(30 + i, `Lamp ${i}`, [g])),
      gs.map((g, i) => grp(g, `Room ${i}`)),
    );
    await setWidth(1440);
    renderApp('/');
    const list = await stage();
    expect(list).toHaveAttribute('data-mode', 'grid');
    expect(list).toHaveAttribute('data-cols', '3');
    expect(list).toHaveAttribute('data-size', 'card');
    expect(list.querySelector('.stage__obj .obj')).toHaveAttribute('data-size', 'card');
  });

  it('[UI3-02] seven clusters show up to 4 Objects and a "+n" that opens the group', async () => {
    const ids = Array.from({ length: 7 }, (_, i) => `grp_01JF8Z3W5Q9V2K7M4N6P8R00${40 + i}`);
    const devices = ids.flatMap((g, gi) =>
      Array.from({ length: gi === 0 ? 6 : 1 }, (_, k) =>
        lamp(100 + gi * 10 + k, `L${gi}-${k}`, [g]),
      ),
    );
    serve(
      devices,
      ids.map((g, i) => grp(g, `Room ${i}`)),
    );
    await setWidth(1440);
    const { user } = renderApp('/');
    const list = await stage();
    const first = list.querySelector<HTMLElement>(`[data-cluster="${ids[0]}"]`)!;
    expect(within(first).getAllByRole('button', { name: /^L0-/ })).toHaveLength(4);
    await user.click(within(first).getByRole('button', { name: '+2 more' }));
    expect(await screen.findByRole('dialog', { name: 'Room 0' })).toBeInTheDocument();
  });

  it('[UI3-02] phone with seven clusters: headers only until one is expanded', async () => {
    const ids = Array.from({ length: 7 }, (_, i) => `grp_01JF8Z3W5Q9V2K7M4N6P8R00${40 + i}`);
    serve(
      ids.map((g, i) => lamp(100 + i, `Lamp ${i}`, [g])),
      ids.map((g, i) => grp(g, `Room ${i}`)),
    );
    await setWidth(390);
    const { user } = renderApp('/');
    const list = await stage();
    expect(within(list).queryAllByRole('button', { name: /^Lamp/ })).toHaveLength(0);
    await user.click(within(list).getByRole('button', { name: 'Show devices in Room 2' }));
    expect(within(list).getAllByRole('button', { name: /^Lamp 2/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Hide devices in Room 2' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('[UI3-02] keeps exactly one Iris (the Stage one), and a header button for each group cluster', async () => {
    kitchenDenLoose();
    renderApp('/');
    await stage();
    expect(document.querySelectorAll('[data-iris-anchor]')).toHaveLength(1);
    expect(document.querySelector('[data-iris-anchor]')!.closest('.stage')).not.toBeNull();
    const list = await stage();
    expect(within(list).getAllByRole('button', { name: /^(Kitchen|Den)$/ })).toHaveLength(2);
  });

  it('[UI3-02] group clusters carry the compact group actions; Ungrouped has none', async () => {
    kitchenDenLoose();
    renderApp('/');
    const list = await stage();
    const kitchen = list.querySelector<HTMLElement>(`[data-cluster="${GA}"]`)!;
    expect(within(kitchen).getByRole('group', { name: 'Actions for Kitchen' })).toBeInTheDocument();
    expect(within(kitchen).getByRole('button', { name: 'All off' })).toBeInTheDocument();
    const loose = list.querySelector<HTMLElement>('[data-cluster="_none"]')!;
    expect(within(loose).queryByRole('group')).toBeNull();
  });
});

describe('Grouped Dock (UI3-02)', () => {
  it('[UI3-02] chips are grouped by cluster with a label and a divider', async () => {
    kitchenDenLoose();
    renderApp('/');
    await stage();
    await stageOut();
    const dock = await screen.findByRole('toolbar', { name: 'Devices' });
    const groups = within(dock).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Den',
      'Kitchen',
      'Ungrouped',
    ]);
    expect(within(groups[1]!).getAllByRole('button')).toHaveLength(3);
    expect(within(groups[1]!).getByText('Kitchen')).toBeInTheDocument();
    expect(dock.querySelectorAll('.odock__divider')).toHaveLength(2);
  });

  describe('when the chips do not fit', () => {
    let resize: (() => void) | undefined;
    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            resize = cb;
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(220);
    });
    afterEach(() => vi.restoreAllMocks());

    it('[UI3-02] each group collapses to a group chip; it expands on focus; arrows walk across; Enter opens the group', async () => {
      kitchenDenLoose();
      const { user } = renderApp('/');
      await stage();
      await stageOut();
      const dock = await screen.findByRole('toolbar', { name: 'Devices' });
      expect(resize).toBeDefined();
      const chips = within(dock).getAllByRole('button');
      const names = chips.map((c) => c.getAttribute('aria-label'));
      expect(names.slice(0, 3)).toEqual([
        'Den, 1 device',
        'Kitchen, 3 devices',
        'Ungrouped, 1 device',
      ]);
      expect(within(dock).queryByRole('button', { name: 'Counter lamp' })).toBeNull();
      const kitchen = within(dock).getByRole('button', { name: 'Kitchen, 3 devices' });
      expect(kitchen.querySelectorAll('.odock__mini').length).toBe(3);
      expect(kitchen).toHaveTextContent('3');

      // Roving: one tab stop; arrows move across group chips.
      const den = within(dock).getByRole('button', { name: 'Den, 1 device' });
      act(() => den.focus());
      expect(den).toHaveAttribute('tabindex', '0');
      expect(kitchen).toHaveAttribute('tabindex', '-1');
      // Focus expands the group in place: its device chip follows the group chip.
      expect(den).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard('{ArrowRight}');
      expect(within(dock).getByRole('button', { name: 'Desk lamp' })).toHaveFocus();
      await user.keyboard('{ArrowRight}');
      expect(kitchen).toHaveFocus();
      expect(kitchen).toHaveAttribute('aria-expanded', 'true');
      const counter = within(dock).getByRole('button', { name: 'Counter lamp' });
      await user.keyboard('{ArrowRight}');
      expect(counter).toHaveFocus();
      await user.keyboard('{End}');
      expect(within(dock).getByRole('button', { name: 'Ungrouped, 1 device' })).toHaveFocus();
      await waitFor(() =>
        expect(within(dock).queryByRole('button', { name: 'Counter lamp' })).toBeNull(),
      );

      // Enter on a group chip opens the group Focus sheet; Escape returns focus to the chip.
      await user.keyboard('{Home}{ArrowRight}{ArrowRight}');
      expect(kitchen).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(await screen.findByRole('dialog', { name: 'Kitchen' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(kitchen).toHaveFocus());
    });

    it('[UI3-02] hover expands a group, and leaving collapses it again', async () => {
      kitchenDenLoose();
      const { user } = renderApp('/');
      await stage();
      await stageOut();
      const dock = await screen.findByRole('toolbar', { name: 'Devices' });
      await user.hover(within(dock).getByRole('button', { name: 'Kitchen, 3 devices' }));
      expect(await within(dock).findByRole('button', { name: 'Sink lamp' })).toBeInTheDocument();
      await user.unhover(within(dock).getByRole('button', { name: 'Kitchen, 3 devices' }));
      await waitFor(() =>
        expect(within(dock).queryByRole('button', { name: 'Sink lamp' })).toBeNull(),
      );
    });
  });
});

/** The app with a probe for the router's location and a way to go Back. */
function renderWithProbe(route: string) {
  FakeWebSocket.reset();
  const probe = { search: '', back: () => undefined as unknown };
  function Probe() {
    const loc = useLocation();
    const nav = useNavigate();
    probe.search = loc.search;
    probe.back = () => nav(-1);
    return null;
  }
  const user = userEvent.setup();
  render(
    createElement(AppProviders, {
      services: makeServices(),
      children: createElement(
        'div',
        { className: 'app-root' },
        createElement(
          MemoryRouter,
          { initialEntries: [route] },
          createElement(Probe),
          createElement(AppRoutes),
        ),
      ),
    }),
  );
  return { user, probe };
}

describe('Focus sheet, group mode (UI3-02, 18.2)', () => {
  it('[UI3-02] opens from a cluster header with name, description, count, summary and member Objects', async () => {
    kitchenDenLoose();
    const { user, probe } = renderWithProbe('/');
    await user.click(within(await stage()).getByRole('button', { name: 'Kitchen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kitchen' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(decodeURIComponent(probe.search)).toBe(`?focus=group:${GA}`);
    expect(within(dialog).getByText('Where the food is')).toBeInTheDocument();
    expect(within(dialog).getByText('3 devices')).toBeInTheDocument();
    expect(within(dialog).getByText('2 on · 1 offline')).toBeInTheDocument();
    const grid = within(dialog).getByRole('list', { name: 'Kitchen members' });
    const objs = within(grid).getAllByRole('img');
    expect(objs).toHaveLength(3);
    for (const o of objs) {
      expect(o).toHaveAttribute('data-interactive', 'true');
      expect(o).toHaveAttribute('data-size', 'card');
    }
    // Full group actions (not the compact toggle) live in the sheet.
    expect(within(dialog).getByRole('group', { name: 'Actions for Kitchen' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'All on' })).toBeInTheDocument();
    expect(document.querySelector('.app-root')).toHaveAttribute('inert');
  });

  it('[UI3-02] is linkable, drops a stale group id, and also opens for an empty group', async () => {
    kitchenDenLoose();
    const first = renderWithProbe(`/?focus=group:${GA}`);
    expect(await screen.findByRole('dialog', { name: 'Kitchen' })).toBeInTheDocument();
    expect(decodeURIComponent(first.probe.search)).toBe(`?focus=group:${GA}`);
    cleanup();
    const empty = renderWithProbe(`/?focus=group:${GC}`);
    const dlg = await screen.findByRole('dialog', { name: 'Empty room' });
    expect(within(dlg).getByText('0 devices')).toBeInTheDocument();
    expect(decodeURIComponent(empty.probe.search)).toBe(`?focus=group:${GC}`);
    cleanup();
    const stale = renderWithProbe('/?focus=group:grp_01JF8Z3W5Q9V2K7M4N6P8R0099');
    await stage();
    await waitFor(() => expect(stale.probe.search).toBe(''));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('[UI3-02] tapping a member switches to that device with a back arrow to the group', async () => {
    kitchenDenLoose();
    const { user, probe } = renderWithProbe(`/?focus=group:${GA}`);
    const group = await screen.findByRole('dialog', { name: 'Kitchen' });
    await user.click(within(group).getByRole('button', { name: 'Open Sink lamp' }));
    const device = await screen.findByRole('dialog', { name: 'Sink lamp' });
    expect(probe.search).toBe(`?focus=${devId(22)}&from=${GA}`);
    await user.click(within(device).getByRole('button', { name: 'Back to Kitchen' }));
    expect(await screen.findByRole('dialog', { name: 'Kitchen' })).toBeInTheDocument();
    expect(decodeURIComponent(probe.search)).toBe(`?focus=group:${GA}`);
  });

  it('[UI3-02] Back and Escape close it in one step even after switching to a member', async () => {
    kitchenDenLoose();
    const { user, probe } = renderWithProbe('/');
    await user.click(within(await stage()).getByRole('button', { name: 'Kitchen' }));
    const group = await screen.findByRole('dialog', { name: 'Kitchen' });
    await user.click(within(group).getByRole('button', { name: 'Open Counter lamp' }));
    await screen.findByRole('dialog', { name: 'Counter lamp' });
    await act(async () => {
      probe.back();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(probe.search).toBe('');
  });

  it('[UI3-02] traps Tab inside, closes on Escape and returns focus to the cluster header', async () => {
    kitchenDenLoose();
    const { user } = renderWithProbe('/');
    const opener = within(await stage()).getByRole('button', { name: 'Kitchen' });
    opener.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Kitchen' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (let i = 0; i < 20; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 20; i++) {
      await user.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
    expect(document.querySelector('.app-root')).not.toHaveAttribute('inert');
  });
});
