import { act, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { AppProviders } from '../../src/app/AppProviders';
import { AppRoutes } from '../../src/app/AppRoutes';
import { createServices, type ServicesOptions } from '../../src/app/services';
import { CHARGE_MS } from '../../src/components/ui/SlideToConfirm';
import type { RealtimeEnv } from '../../src/realtime/RealtimeClient';
import { BOOT_A, hello } from '../mocks/factories';
import { FakeWebSocket } from '../mocks/fakeWebSocket';
import { testFetch } from '../mocks/server';

/** "Now" for relative times in UI tests: 30 s after the newest fixture timestamps. */
export const NOW = Date.parse('2026-12-23T10:16:11.123Z');

export const quietEnv: RealtimeEnv = {
  isOnline: () => true,
  onOnline: () => () => {},
  onOffline: () => () => {},
  onVisible: () => () => {},
};

export function makeServices(o: ServicesOptions = {}) {
  return createServices({
    fetch: testFetch,
    WebSocket: FakeWebSocket,
    env: quietEnv,
    random: () => 0.5,
    retry: false,
    now: () => NOW,
    location: { protocol: 'http:', host: 'localhost:3000' },
    ...o,
  });
}

/** Renders the whole app (providers + routes) at `route`, against the MSW mock API. */
export function renderApp(route = '/', o: ServicesOptions = {}) {
  FakeWebSocket.reset();
  const services = makeServices(o);
  const user = userEvent.setup();
  const view = render(
    createElement(AppProviders, {
      services,
      children: createElement(MemoryRouter, { initialEntries: [route] }, createElement(AppRoutes)),
    }),
  );
  return { services, user, ...view };
}

/** Completes the realtime handshake on the latest socket (hello → subscribe → snapshot). */
export async function connectRealtime(bootId = BOOT_A): Promise<FakeWebSocket> {
  // The socket opens once GET /auth/me has confirmed the session.
  await waitFor(() => {
    if (FakeWebSocket.instances.length === 0) throw new Error('no socket yet');
  });
  const ws = FakeWebSocket.last();
  await act(async () => {
    ws.open();
    ws.serverSend(hello(1, bootId));
  });
  return ws;
}

/** Sends a server message on the socket inside act(). */
export async function serverPush(ws: FakeWebSocket, msg: unknown): Promise<void> {
  await act(async () => {
    ws.serverSend(msg);
  });
}

/** Confirms a SlideToConfirm by keyboard: focus it and hold Enter past the charge. */
export async function slideConfirm(
  user: ReturnType<typeof userEvent.setup>,
  slide: HTMLElement,
): Promise<void> {
  act(() => slide.focus());
  await user.keyboard('{Enter>}');
  await act(() => new Promise((done) => setTimeout(done, CHARGE_MS + 50)));
  await user.keyboard('{/Enter}');
}
