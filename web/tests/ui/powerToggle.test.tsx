import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../../src/app/AppProviders';
import { PowerSwitch, PowerToggle, hasWritablePower } from '../../src/components/ui/PowerToggle';
import { PowerToggleGallery } from '../../src/components/ui/PowerToggleGallery';
import { fixture } from '../mocks/fixtures';
import { lightDevice, sensorDevice } from '../mocks/factories';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { makeServices } from './harness';

installMockApi();

const LABEL = 'Power, Bedroom Light';

function mount(device = lightDevice()) {
  const services = makeServices();
  const user = userEvent.setup();
  const view = render(
    createElement(AppProviders, { services, children: createElement(PowerToggle, { device }) }),
  );
  return { services, user, ...view };
}

const posts = () => requests.filter((r) => r.method === 'POST' && r.path.endsWith('/commands'));

beforeEach(() => {
  requests.length = 0;
});

describe('PowerToggle (UI7-03)', () => {
  it('shows on and off through aria-checked and data-on', () => {
    const { unmount } = mount();
    const on = screen.getByRole('switch', { name: LABEL });
    expect(on).toHaveAttribute('aria-checked', 'true');
    expect(on).toHaveAttribute('data-on', 'true');
    unmount();
    const d = lightDevice();
    mount({ ...d, state: { ...d.state!, reported: { power: false } } });
    const off = screen.getByRole('switch', { name: LABEL });
    expect(off).toHaveAttribute('aria-checked', 'false');
    expect(off).toHaveAttribute('data-on', 'false');
  });

  it('renders nothing without a writable boolean power', () => {
    expect(hasWritablePower(sensorDevice())).toBe(false);
    const d = lightDevice();
    const readOnly = {
      ...d,
      capabilities: d.capabilities.map((c) => ({ ...c, writable: false })),
    };
    mount(readOnly);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('toggles by click, Space and Enter through the set-power command', async () => {
    const { user } = mount();
    const sw = screen.getByRole('switch', { name: LABEL });
    for (const [i, press] of [
      () => user.click(sw),
      () => user.keyboard(' '),
      () => user.keyboard('{Enter}'),
    ].entries()) {
      sw.focus();
      await press();
      await waitFor(() => expect(posts()).toHaveLength(i + 1));
      await waitFor(() => expect(sw).not.toHaveAttribute('data-pending'));
      expect(posts()[i]!.body).toMatchObject({ type: 'set', capability: 'power', value: false });
    }
  });

  it('pulses until the final result and keeps the old state meanwhile', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    server.use(
      http.post(api('/devices/:id/commands'), async () => {
        await gate;
        return HttpResponse.json(fixture('CommandRecord.succeeded') as object);
      }),
    );
    const { user } = mount();
    const sw = screen.getByRole('switch', { name: LABEL });
    await user.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute('data-pending', 'true'));
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveAttribute('aria-busy', 'true');
    await user.click(sw);
    expect(posts()).toHaveLength(1);
    release();
    await waitFor(() => expect(sw).not.toHaveAttribute('data-pending'));
  });

  it('flashes and keeps the old state when the command fails', async () => {
    server.use(
      http.post(api('/devices/:id/commands'), () =>
        HttpResponse.json(fixture('CommandRecord.timed_out') as object),
      ),
    );
    const { user } = mount();
    const sw = screen.getByRole('switch', { name: LABEL });
    await user.click(sw);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(sw).toHaveAttribute('data-error', 'true');
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });

  it('is focusable but inert while the device is offline', async () => {
    const { user } = mount(lightDevice({ status: 'offline' }));
    const sw = screen.getByRole('switch', { name: LABEL });
    expect(sw).toHaveAttribute('aria-disabled', 'true');
    await user.click(sw);
    expect(posts()).toHaveLength(0);
  });

  it('never lets the pointer, click or activation keys reach what it sits on', async () => {
    const seen = vi.fn();
    const escape = vi.fn();
    const user = userEvent.setup();
    render(
      <div
        onPointerDown={seen}
        onClick={seen}
        onKeyDown={(e) => (e.key === 'Escape' ? escape() : seen())}
      >
        <PowerSwitch deviceName="Lamp" on onToggle={() => {}} />
      </div>,
    );
    const sw = screen.getByRole('switch');
    fireEvent.pointerDown(sw);
    await user.click(sw);
    await user.keyboard(' {Enter}');
    expect(seen).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(escape).toHaveBeenCalled();
    expect(sw.closest('[data-dnd-nodrag]')).not.toBeNull();
  });

  it('marks reduced motion, which the stylesheet uses to stop the pulse', () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      mount();
      expect(screen.getByRole('switch').closest('.ptoggle')).toHaveAttribute(
        'data-reduced',
        'true',
      );
    } finally {
      window.matchMedia = original;
    }
  });

  it('has a gallery section with sample states', () => {
    render(<PowerToggleGallery />);
    expect(screen.getAllByRole('switch')).toHaveLength(5);
  });
});
