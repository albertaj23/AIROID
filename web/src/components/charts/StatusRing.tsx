import { useMemo } from 'react';
import { statusCounts } from './aggregate';
import { ChartFrame } from './ChartFrame';
import { EChart } from './EChart';
import { useChartTheme } from './theme';

interface RingDevice {
  status: string;
}

export function StatusRing({ devices }: { devices: readonly RingDevice[] }) {
  const theme = useChartTheme();
  const c = useMemo(() => statusCounts(devices), [devices]);
  const rows = useMemo(
    () =>
      [
        { key: 'online', label: 'Online', n: c.online, color: theme.colors.ok, css: 'var(--ok)' },
        {
          key: 'offline',
          label: 'Offline',
          n: c.offline,
          color: theme.colors.unknown,
          css: 'var(--unknown)',
        },
        {
          key: 'unknown',
          label: 'Unknown',
          n: c.unknown,
          color: theme.colors.muted,
          css: 'var(--text-muted)',
        },
      ] as const,
    [c, theme],
  );

  const option = useMemo(
    () => ({
      tooltip: { trigger: 'item', formatter: '{b}: {c}' },
      series: [
        {
          type: 'pie',
          radius: ['78%', '92%'],
          avoidLabelOverlap: false,
          padAngle: 2,
          itemStyle: { borderRadius: 7 }, // rounded caps on a 14 px ring
          label: { show: false },
          labelLine: { show: false },
          emphasis: { scale: false },
          data: rows
            .filter((r) => r.n > 0)
            .map((r) => ({ name: r.label, value: r.n, itemStyle: { color: r.color } })),
        },
      ],
    }),
    [rows],
  );

  const summary = `${c.total} devices: ${c.online} online, ${c.offline} offline, ${c.unknown} unknown`;
  return (
    <ChartFrame
      title="Devices by status"
      coverage={`${c.total} ${c.total === 1 ? 'device' : 'devices'} registered`}
      summary={summary}
      table={{
        caption: 'Devices by status',
        head: ['Status', 'Devices'],
        rows: rows.map((r) => [r.label, r.n]),
      }}
      empty={c.total === 0 ? 'No devices yet. Add one to see its status here.' : undefined}
      aside={
        <ul className="chart-legend">
          {rows.map((r) => (
            <li key={r.key}>
              <span
                className="chart-legend__dot"
                style={{ background: r.css }}
                aria-hidden="true"
              />
              {r.label}
              <span className="chart-legend__n">{r.n}</span>
            </li>
          ))}
        </ul>
      }
    >
      <div className="chart-ring">
        <EChart option={option} className="chart-canvas chart-canvas--ring" />
        <div className="chart-ring__total" aria-hidden="true">
          <span className="chart-ring__n">{c.total}</span>
          <span className="chart-ring__unit">devices</span>
        </div>
      </div>
    </ChartFrame>
  );
}
