import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../../src/app/AppProviders';
import { AppRoutes } from '../../src/app/AppRoutes';
import { pulseBus, type PulseEvent } from '../../src/components/ambient/pulseBus';
import { irisBus } from '../../src/components/brand/irisBus';
import { MOTION_KEY } from '../../src/lib/themeCore';
import { devId, lightDevice, LIGHT_ID, SENSOR_ID } from '../mocks/factories';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { makeServices, renderApp } from './harness';

installMockApi();

/** Captures IntersectionObserver callbacks so a test can say "the Stage left the viewport". */
class FakeIO {
  static all: FakeIO[] = [];
  constructor(readonly cb: IntersectionObserverCallback) {
    FakeIO.all.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    FakeIO.all = FakeIO.all.filter((o) => o !== this);
  }
  takeRecords() {
    return [];
  }
}
const stageOut = (out: boolean) =>
  act(() => {
    for (const io of FakeIO.all)
      io.cb(
        [
          {
            isIntersecting: !out,
            boundingClientRect: { bottom: out ? -20 : 400 },
          } as IntersectionObserverEntry,
        ],
        io as unknown as IntersectionObserver,
      );
  });

beforeEach(() => {
  FakeIO.all = [];
  vi.stubGlobal('IntersectionObserver', FakeIO);
  window.scrollTo = vi.fn();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const manyLamps = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    lightDevice({ id: devId(i + 10), name: `Lamp ${String.fromCharCode(65 + i)}` }),
  );
const serve = (items: unknown[]) =>
  server.use(http.get(api('/devices'), () => HttpResponse.json({ items })));

const stageButtons = async () =>
  within(await screen.findByRole('list', { name: 'Devices on the Stage' })).findAllByRole('button');

describe('Overview Stage (UI2-06)', () => {
  it('[UI2-06] draws an Object for each real store device, with name and state captions', async () => {
    renderApp('/');
    const list = await screen.findByRole('list', { name: 'Devices on the Stage' });
    const light = within(list).getByRole('button', { name: /^Bedroom Light, On · 40 %$/ });
    expect(
      within(light).getByRole('img', { name: /^Bedroom Light, online, on/ }),
    ).toBeInTheDocument();
    expect(within(light).getByText('On · 40 %')).toBeInTheDocument();
    const sensor = within(list).getByRole('button', { name: /^Hall Sensor, Offline$/ });
    expect(sensor.querySelector('[data-object-id]')).toHaveAttribute('data-object-id', SENSOR_ID);
  });

  it('[UI2-06] shows 8 Objects and a "+n more" button for the rest', async () => {
    serve(manyLamps(11));
    renderApp('/');
    const buttons = await stageButtons();
    // 8 Objects plus the "more" button.
    expect(buttons.filter((b) => b.hasAttribute('data-focus-id'))).toHaveLength(8);
    const more = within(screen.getByRole('list', { name: 'Devices on the Stage' })).getByRole(
      'button',
      { name: '+3 more' },
    );
    expect(more).toBeInTheDocument();
  });

  it('[UI2-06] says how many devices are online and offline, from the store', async () => {
    renderApp('/');
    expect(await screen.findByText('2 devices · 1 online · 1 offline')).toBeInTheDocument();
  });

  it('[UI2-06] an empty hub still shows a Stage: silhouettes and two actions', async () => {
    serve([]);
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Add your first device' })).toHaveAttribute(
      'href',
      '/devices/new',
    );
    expect(screen.getByRole('link', { name: 'Scan the network' })).toHaveAttribute(
      'href',
      '/devices/new#add-discovery',
    );
    expect(screen.getByText('No devices yet', { selector: '.stage__summary' })).toBeInTheDocument();
    expect(document.querySelectorAll('.stage__ghost')).toHaveLength(2);
  });

  it('[UI2-06] the Overview keeps its explorer: groups toggle and cards still work', async () => {
    const { user } = renderApp('/');
    await screen.findByRole('region', { name: 'Lights' });
    await user.click(screen.getByRole('button', { name: 'Group' }));
    expect(screen.getByRole('button', { name: 'Group' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Devices', level: 1 })).toBeInTheDocument();
  });
});

describe('Iris host rule (UI2-06)', () => {
  it('[UI2-06] exactly one Iris on Overview, and it is the Stage one', async () => {
    renderApp('/');
    await screen.findByRole('list', { name: 'Devices on the Stage' });
    const anchors = document.querySelectorAll('[data-iris-anchor]');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.closest('.stage')).not.toBeNull();
    expect(anchors[0]).toHaveClass('iris--lg');
    // The Rail brand shows the wordmark alone.
    const brand = screen.getByRole('link', { name: 'AIROID home' });
    expect(brand.querySelector('[data-iris-anchor]')).toBeNull();
    expect(brand).toHaveTextContent('AIROID');
  });

  it('[UI2-06] exactly one Iris on another route, and it is the Rail one', async () => {
    renderApp('/groups');
    await screen.findByRole('heading', { name: 'Groups', level: 1 });
    const anchors = document.querySelectorAll('[data-iris-anchor]');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toHaveClass('iris--sm');
    expect(screen.getByRole('link', { name: 'AIROID home' }).contains(anchors[0]!)).toBe(true);
  });

  it('[UI2-06] navigating Overview -> Groups -> Overview never mounts two', async () => {
    const { user } = renderApp('/');
    await screen.findByRole('list', { name: 'Devices on the Stage' });
    await user.click(screen.getByRole('link', { name: 'Groups' }));
    await screen.findByRole('heading', { name: 'Groups', level: 1 });
    expect(document.querySelectorAll('[data-iris-anchor]')).toHaveLength(1);
    await user.click(screen.getByRole('link', { name: 'Overview' }));
    await screen.findByRole('list', { name: 'Devices on the Stage' });
    await waitFor(() => expect(document.querySelectorAll('[data-iris-anchor]')).toHaveLength(1));
    expect(document.querySelector('[data-iris-anchor]')!.closest('.stage')).not.toBeNull();
  });
});

describe('Dock (UI2-06)', () => {
  it('[UI2-06] reduced motion: a plain sticky Dock appears once the Stage is out of view, with no scroll transforms', async () => {
    renderApp('/');
    await stageButtons();
    // OS reduced motion (the test setup): no scroll effects are wired.
    expect(document.querySelector('.hero')).toHaveAttribute('data-scroll-fx', 'off');
    const stage = document.querySelector<HTMLElement>('.stage')!;
    expect(stage.style.height).toBe('');
    expect(document.querySelector<HTMLElement>('.stage__row')!.style.transform).toBe('');
    expect(screen.queryByRole('toolbar', { name: 'Devices' })).not.toBeInTheDocument();

    await stageOut(true);
    const dock = await screen.findByRole('toolbar', { name: 'Devices' });
    expect(dock.closest('.dock-slot')).not.toBeNull();
    expect(within(dock).getAllByRole('button', { name: /Bedroom Light|Hall Sensor/ })).toHaveLength(
      2,
    );
    expect(within(dock).getByText('2 devices · 1 online · 1 offline')).toBeInTheDocument();
    // One Iris at a time: the Stage's has gone, the Dock's is `sm`.
    const anchors = document.querySelectorAll('[data-iris-anchor]');
    expect(anchors).toHaveLength(1);
    expect(dock.contains(anchors[0]!)).toBe(true);
    expect(anchors[0]).toHaveClass('iris--sm');

    await stageOut(false);
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Devices' })).toBeNull());
    expect(document.querySelector('[data-iris-anchor]')).toHaveClass('iris--lg');
  });

  it('[UI2-06] full motion wires the scroll transforms', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    renderApp('/');
    await stageButtons();
    expect(document.querySelector('.hero')).toHaveAttribute('data-scroll-fx', 'on');
    // At the top of the page: the resting look (nothing hidden, nothing shrunk).
    expect(document.querySelector<HTMLElement>('.stage')!.style.height).toBe('100%');
    expect(document.querySelector('.stage__hello')).not.toHaveStyle({ opacity: '0' });
  });

  it('[UI2-06] chips use roving focus: arrows move, Enter opens the Focus sheet, "up" scrolls to the top', async () => {
    const { user } = renderApp('/');
    await stageButtons();
    await stageOut(true);
    const dock = await screen.findByRole('toolbar', { name: 'Devices' });
    const chips = within(dock).getAllByRole('button', { name: /Bedroom Light|Hall Sensor/ });
    expect(chips.map((c) => c.getAttribute('tabindex'))).toEqual(['0', '-1']);
    chips[0]!.focus();
    await user.keyboard('{ArrowRight}');
    expect(chips[1]).toHaveFocus();
    expect(chips.map((c) => c.getAttribute('tabindex'))).toEqual(['-1', '0']);
    await user.keyboard('{ArrowRight}');
    expect(chips[0]).toHaveFocus();
    await user.keyboard('{End}');
    expect(chips[1]).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Hall Sensor' });
    expect(dialog).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(chips[1]).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Back to the Stage' }));
    expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  });
});

/** The app with a probe for the router's location and a way to go Back. */
function renderWithProbe(route: string) {
  FakeWebSocket.reset();
  const services = makeServices();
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
      services,
      // `.app-root` is what App.tsx wraps the router in; the sheet makes it inert.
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

describe('Focus sheet (UI2-06)', () => {
  it('[UI2-06] opens from a Stage Object as a labelled modal dialog and puts the URL in ?focus=', async () => {
    const { user, probe } = renderWithProbe('/');
    const buttons = await stageButtons();
    await user.click(buttons.find((b) => /^Bedroom Light/.test(b.getAttribute('aria-label')!))!);
    const dialog = await screen.findByRole('dialog', { name: 'Bedroom Light' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(probe.search).toBe(`?focus=${LIGHT_ID}`);
    // The Object is interactive, the labelled controls and the history are beside it.
    expect(within(dialog).getByRole('img', { name: /Bedroom Light, online/ })).toHaveAttribute(
      'data-interactive',
      'true',
    );
    expect(within(dialog).getByRole('switch', { name: 'Power' })).toBeInTheDocument();
    expect(within(dialog).getByRole('table')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open device page' })).toHaveAttribute(
      'href',
      `/devices/${LIGHT_ID}`,
    );
    expect(
      await within(dialog).findAllByText(/Set brightness|Toggle power|Set power/i),
    ).not.toHaveLength(0);
    // The page behind is inert.
    expect(document.querySelector('.app-root')).toHaveAttribute('inert');
  });

  it('[UI2-06] Back closes it; the sheet is linkable', async () => {
    const { user, probe } = renderWithProbe('/');
    const buttons = await stageButtons();
    await user.click(buttons[0]!);
    await screen.findByRole('dialog');
    await act(async () => {
      probe.back();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(probe.search).toBe('');
    expect(document.querySelector('.app-root')).not.toHaveAttribute('inert');
  });

  it('[UI2-06] a shared ?focus= link opens straight away; a stale one is dropped', async () => {
    const first = renderWithProbe(`/?focus=${SENSOR_ID}`);
    expect(await screen.findByRole('dialog', { name: 'Hall Sensor' })).toBeInTheDocument();
    expect(first.probe.search).toBe(`?focus=${SENSOR_ID}`);
    cleanup();
    const second = renderWithProbe('/?focus=dev_missing');
    await stageButtons();
    await waitFor(() => expect(second.probe.search).toBe(''));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('[UI2-06] traps Tab inside, closes on Escape and returns focus to the opener', async () => {
    const { user } = renderWithProbe('/');
    const buttons = await stageButtons();
    const opener = buttons.find((b) => /^Bedroom Light/.test(b.getAttribute('aria-label')!))!;
    opener.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Bedroom Light' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (let i = 0; i < 30; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 30; i++) {
      await user.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('[UI2-06] opens from a device card too, and focus returns to that card button', async () => {
    const { user } = renderWithProbe('/');
    const quick = await screen.findByRole('button', { name: 'Quick view: Bedroom Light' });
    await user.click(quick);
    await screen.findByRole('dialog', { name: 'Bedroom Light' });
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(quick).toHaveFocus());
  });

  it('[UI2-06][FR-CMD-03] the interactive Object sends the real command, and the Pulse and Iris hear the result', async () => {
    const events: PulseEvent[] = [];
    const off = pulseBus.subscribe((e) => events.push(e));
    const rect = {
      x: 10,
      y: 10,
      left: 10,
      top: 10,
      right: 60,
      bottom: 60,
      width: 50,
      height: 50,
      toJSON: () => ({}),
    } as DOMRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    irisBus.commandResult('fail', 1); // a stale mark: it must be replaced by the real outcome
    try {
      const { user } = renderWithProbe(`/?focus=${LIGHT_ID}`);
      const dialog = await screen.findByRole('dialog', { name: 'Bedroom Light' });
      const obj = within(dialog).getByRole('img', { name: /Bedroom Light, online/ });
      obj.focus();
      requests.length = 0;
      await user.keyboard('{Enter}'); // toggles power through the Object's keyboard control
      await waitFor(() =>
        expect(
          requests.some(
            (r) => r.method === 'POST' && r.path === `/api/v1/devices/${LIGHT_ID}/commands`,
          ),
        ).toBe(true),
      );
      const post = requests.find((r) => r.method === 'POST' && r.path.endsWith('/commands'))!;
      expect(post.body).toMatchObject({ type: 'set', capability: 'power', value: false });
      await waitFor(() => expect(events.map((e) => e.kind)).toEqual(['send', 'resolve']));
      const [send, resolve] = events;
      expect(send).toMatchObject({
        kind: 'send',
        commandId: (post.body as { idempotencyKey: string }).idempotencyKey,
      });
      expect(resolve).toMatchObject({ kind: 'resolve', result: 'ok' });
      expect(irisBus.getLast()?.result).toBe('ok');
    } finally {
      off();
      spy.mockRestore();
    }
  });

  it('[UI2-06] a rejected command from the sheet shows the server message', async () => {
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        HttpResponse.json(
          { error: { code: 'DEVICE_OFFLINE', message: 'Relay stuck', requestId: 'req_1' } },
          { status: 409 },
        ),
      ),
    );
    const { user } = renderWithProbe(`/?focus=${LIGHT_ID}`);
    const dialog = await screen.findByRole('dialog', { name: 'Bedroom Light' });
    await user.click(within(dialog).getByRole('switch', { name: 'Power' }));
    expect((await within(dialog).findAllByRole('alert'))[0]).toHaveTextContent(
      /Relay stuck|offline/i,
    );
    await waitFor(() => expect(irisBus.getLast()?.result).toBe('fail'));
  });
});
