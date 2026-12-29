import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EventRecord } from '@nexus/contracts';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ServicesContext } from '../../src/app/hooks';
import type { AppServices } from '../../src/app/services';
import { NetworkScopeStore } from '../../src/app/networkScope';
import { AuthController } from '../../src/auth/authController';
import { CommandOutcomes } from '../../src/components/charts/CommandOutcomes';
import { EventsOverTime } from '../../src/components/charts/EventsOverTime';
import { LiveReadings } from '../../src/components/charts/LiveReadings';
import { StatusRing } from '../../src/components/charts/StatusRing';
import { DeviceStore } from '../../src/store/deviceStore';
import { ThemeCtx } from '../../src/lib/themeCore';
import { SENSOR_ID, sensorDevice, stateAt } from '../mocks/factories';

const fake = vi.hoisted(() => {
  const instance = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
  return { instance, init: vi.fn(() => instance) };
});
vi.mock('echarts/core', () => ({ init: fake.init, use: vi.fn() }));

const VARS: Record<string, string> = {
  '--text': '#111111',
  '--text-muted': '#222222',
  '--border': 'rgb(1 2 3 / 12%)',
  '--glass': 'rgb(4 5 6 / 50%)',
  '--ok': '#0a0a0a',
  '--warn': '#0b0b0b',
  '--danger': '#0c0c0c',
  '--info': '#0d0d0d',
  '--unknown': '#0e0e0e',
  '--action': '#0f0f0f',
  '--font-body': 'TestBody',
  '--font-mono': 'TestMono',
};
const setVars = (over: Record<string, string> = {}) => {
  for (const [k, v] of Object.entries({ ...VARS, ...over })) {
    document.documentElement.style.setProperty(k, v);
  }
};

const themeValue = (reduced: boolean) => ({
  theme: 'dark' as const,
  themeName: 'night' as const,
  toggle: () => undefined,
  setTheme: () => undefined,
  motion: 'system' as const,
  setMotion: () => undefined,
  reduced,
  calmField: false,
  setCalmField: () => undefined,
});

function wrap(ui: ReactNode, opts: { reduced?: boolean; store?: DeviceStore } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const services = {
    store: opts.store ?? new DeviceStore(),
    api: {},
    auth: new AuthController(),
    scope: new NetworkScopeStore(),
  } as unknown as AppServices;
  return (
    <ThemeCtx.Provider value={themeValue(opts.reduced ?? false)}>
      <ServicesContext.Provider value={services}>
        <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
      </ServicesContext.Provider>
    </ThemeCtx.Provider>
  );
}

const NOW = Date.parse('2026-12-25T12:00:00.000Z');
let n = 0;
const ev = (type: EventRecord['type'], minsAgo: number, payload = {}): EventRecord =>
  ({
    id: `evt_${n++}`,
    type,
    payload,
    timestamp: new Date(NOW - minsAgo * 60_000).toISOString(),
  }) as EventRecord;

type D = { value: number; itemStyle: { color: string } };
type Opt = {
  tooltip: { backgroundColor: string; textStyle: { fontFamily: string } };
  textStyle: { fontFamily: string };
  series: { data: D[]; radius?: string[]; itemStyle?: { borderRadius: number[] } }[];
  animation?: boolean;
  animationDuration: number;
};
const lastOption = () => fake.instance.setOption.mock.calls.at(-1)![0] as Opt;

beforeEach(() => {
  fake.init.mockClear();
  fake.instance.setOption.mockClear();
  fake.instance.dispose.mockClear();
  document.documentElement.removeAttribute('style');
  document.documentElement.className = '';
  setVars();
});

describe('charts', () => {
  it('empty states render a sentence and never initialise ECharts', async () => {
    render(
      wrap(
        <>
          <StatusRing devices={[]} />
          <EventsOverTime events={[]} now={NOW} />
          <CommandOutcomes events={[ev('device.state_changed', 1)]} />
        </>,
      ),
    );
    expect(screen.getByText(/No devices yet/)).toBeInTheDocument();
    expect(screen.getByText(/No events yet/)).toBeInTheDocument();
    expect(screen.getByText(/No commands yet/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.init).not.toHaveBeenCalled();
  });

  it('passes the CSS-variable colours to setOption and mirrors the numbers in a data table', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <CommandOutcomes
          events={[
            ev('command.succeeded', 5),
            ev('command.succeeded', 4),
            ev('command.failed', 3, { status: 'timed_out' }),
          ]}
        />,
      ),
    );
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    const o = lastOption();
    expect(o.tooltip.backgroundColor).toBe('rgba(4, 5, 6, 0.5)');
    expect(o.tooltip.textStyle.fontFamily).toBe('TestMono');
    expect(o.textStyle.fontFamily).toBe('TestBody');
    expect(o.series[0]!.data.map((d: D) => [d.value, d.itemStyle.color])).toEqual([
      [2, '#0a0a0a'],
      [0, '#0c0c0c'],
      [1, '#0c0c0c'],
      [0, '#0c0c0c'],
    ]);
    expect(fake.instance.setOption.mock.calls.at(-1)![1]).toEqual({
      notMerge: false,
      lazyUpdate: true,
    });
    const plot = screen.getByRole('img', {
      name: '2 succeeded, 0 failed, 1 timed out, 0 rejected',
    });
    expect(plot).toBeInTheDocument();
    expect(screen.getByText('Outcomes of the last 3 commands')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: 'Show data' });
    await user.click(btn);
    expect(btn).toHaveTextContent('Hide data');
    const table = screen.getByRole('table');
    expect(within(table).getByRole('row', { name: /Succeeded 2/ })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Timed out 1/ })).toBeInTheDocument();
  });

  it('draws the status ring with counts as text beside it', async () => {
    render(
      wrap(
        <StatusRing
          devices={[{ status: 'online' }, { status: 'online' }, { status: 'offline' }]}
        />,
      ),
    );
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'Devices by status' })).toBeInTheDocument();
    expect(screen.getByText('3 devices registered')).toBeInTheDocument();
    const pie = lastOption().series[0]!;
    expect(pie.data.map((d: D) => d.value)).toEqual([2, 1]);
    expect(pie.radius).toEqual(['78%', '92%']);
  });

  it('bars get a 4 px top radius and the events label states its coverage', async () => {
    render(
      wrap(
        <EventsOverTime
          events={[ev('command.succeeded', 90), ev('device.state_changed', 10)]}
          now={NOW}
        />,
      ),
    );
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(lastOption().series[0]!.itemStyle!.borderRadius).toEqual([4, 4, 0, 0]);
    expect(screen.getByText(/^Last 2 events · since /)).toBeInTheDocument();
  });

  it('disposes the instance on unmount', async () => {
    const { unmount } = render(wrap(<CommandOutcomes events={[ev('command.succeeded', 1)]} />));
    await waitFor(() => expect(fake.init).toHaveBeenCalledTimes(1));
    unmount();
    expect(fake.instance.dispose).toHaveBeenCalledTimes(1);
  });

  it('turns animation off under reduced motion and leaves it on otherwise', async () => {
    const a = render(
      wrap(<CommandOutcomes events={[ev('command.succeeded', 1)]} />, { reduced: true }),
    );
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(lastOption().animation).toBe(false);
    a.unmount();
    fake.instance.setOption.mockClear();
    render(wrap(<CommandOutcomes events={[ev('command.succeeded', 1)]} />, { reduced: false }));
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(lastOption().animation).toBeUndefined();
    expect(lastOption().animationDuration).toBe(600);
  });

  it('re-renders with new colours when the <html> class changes', async () => {
    render(wrap(<CommandOutcomes events={[ev('command.succeeded', 1)]} />));
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(lastOption().series[0]!.data[0]!.itemStyle.color).toBe('#0a0a0a');
    fake.instance.setOption.mockClear();
    await act(async () => {
      setVars({ '--ok': '#abcdef' });
      document.documentElement.classList.add('light');
    });
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(lastOption().series[0]!.data[0]!.itemStyle.color).toBe('#abcdef');
  });

  it('live readings show the since label only after real updates, and list them in the table', async () => {
    const store = new DeviceStore();
    const dev = sensorDevice();
    store.applySnapshot(store.beginSnapshot(), [
      { ...dev, state: stateAt(SENSOR_ID, 1, { temperature_c: 20.5 }) },
    ]);
    const cap = dev.capabilities.find((c) => c.type === 'number' || c.type === 'integer')!;
    render(wrap(<LiveReadings deviceId={SENSOR_ID} capability={cap.name} />, { store }));
    expect(screen.getByText(/Waiting for readings/)).toBeInTheDocument();
    expect(fake.init).not.toHaveBeenCalled();
    act(() => {
      store.applyState(stateAt(SENSOR_ID, 2, { [cap.name]: 21 }));
      store.applyState(stateAt(SENSOR_ID, 3, { [cap.name]: 22 }));
    });
    await waitFor(() => expect(fake.instance.setOption).toHaveBeenCalled());
    expect(screen.getByText(/^Live since \d\d:\d\d · not stored$/)).toBeInTheDocument();
    expect(lastOption().series[0]!.data.map((p) => (p as unknown as number[])[1])).toEqual([
      21, 22,
    ]);
  });
});
