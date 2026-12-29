import type { EventRecord } from '@nexus/contracts';
import { useMemo } from 'react';
import { outcomeCounts } from './aggregate';
import { ChartFrame } from './ChartFrame';
import { EChart } from './EChart';
import { useChartTheme } from './theme';

export function CommandOutcomes({ events }: { events: readonly EventRecord[] }) {
  const theme = useChartTheme();
  const c = useMemo(() => outcomeCounts(events), [events]);
  const rows = useMemo(
    () => [
      { label: 'Succeeded', n: c.succeeded, color: theme.colors.ok },
      { label: 'Failed', n: c.failed, color: theme.colors.danger },
      { label: 'Timed out', n: c.timed_out, color: theme.colors.danger },
      { label: 'Rejected', n: c.rejected, color: theme.colors.danger },
    ],
    [c, theme],
  );
  const option = useMemo(
    () => ({
      grid: { left: 8, right: 36, top: 8, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'none' } },
      xAxis: { type: 'value', minInterval: 1, ...theme.axes.value },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => r.label),
        ...theme.axes.category,
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          label: {
            show: true,
            position: 'right',
            color: theme.colors.text,
            fontFamily: theme.fontMono,
          },
          data: rows.map((r) => ({
            value: r.n,
            itemStyle: { color: r.color, borderRadius: [0, 4, 4, 0] },
          })),
        },
      ],
    }),
    [rows, theme],
  );
  return (
    <ChartFrame
      title="Command outcomes"
      coverage={`Outcomes of the last ${c.total} commands`}
      summary={`${c.succeeded} succeeded, ${c.failed} failed, ${c.timed_out} timed out, ${c.rejected} rejected`}
      table={{
        caption: 'Command outcomes',
        head: ['Outcome', 'Commands'],
        rows: rows.map((r) => [r.label, r.n]),
      }}
      empty={
        c.total === 0 ? 'No commands yet. Outcomes appear after the first command.' : undefined
      }
    >
      <EChart option={option} />
    </ChartFrame>
  );
}
