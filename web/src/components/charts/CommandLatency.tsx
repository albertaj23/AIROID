import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useApi } from '../../app/hooks';
import { latencies } from './aggregate';
import { ChartFrame } from './ChartFrame';
import { EChart } from './EChart';
import { hhmm } from './timeFormat';
import { useChartTheme } from './theme';

export function CommandLatency({ deviceId }: { deviceId: string }) {
  const api = useApi();
  const theme = useChartTheme();
  const q = useQuery({
    queryKey: ['commands', deviceId, 'latest50'],
    queryFn: ({ signal }) => api.listDeviceCommands(deviceId, { limit: 50 }, { signal }),
  });
  const items = useMemo(() => latencies(q.data?.items ?? []), [q.data]);

  const option = useMemo(
    () => ({
      grid: { left: 8, right: 12, top: 28, bottom: 8, containLabel: true },
      tooltip: {
        trigger: 'item',
        formatter: (p: { data: { value: [number, number]; status: string } }) =>
          `${p.data.value[1]} ms · ${p.data.status.replace('_', ' ')}\n${hhmm(p.data.value[0])}`,
      },
      xAxis: {
        type: 'time',
        ...theme.axes.category,
        axisLabel: { ...(theme.axes.category['axisLabel'] as object), hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        name: 'ms',
        nameTextStyle: { color: theme.colors.muted },
        ...theme.axes.value,
      },
      series: [
        {
          type: 'scatter',
          symbolSize: 9,
          data: items.map((l) => ({
            value: [l.at, l.ms],
            status: l.status,
            itemStyle: { color: l.status === 'succeeded' ? theme.colors.ok : theme.colors.danger },
          })),
        },
      ],
    }),

    [items, theme],
  );
  const failed = items.filter((l) => l.status !== 'succeeded').length;
  const median = items.length
    ? [...items].sort((a, b) => a.ms - b.ms)[Math.floor(items.length / 2)]!.ms
    : 0;
  return (
    <ChartFrame
      title="Command response time"
      coverage={`Response time of the last ${items.length} commands`}
      summary={`${items.length} finished commands, median ${median} ms, ${failed} not succeeded`}
      table={{
        caption: 'Response time per command',
        head: ['Sent at', 'Response (ms)', 'Status'],
        rows: items.map((l) => [hhmm(l.at), l.ms, l.status.replace('_', ' ')]),
      }}
      empty={
        q.isError
          ? 'Could not load commands for this device.'
          : items.length === 0 && !q.isPending
            ? 'No commands yet for this device.'
            : q.isPending
              ? 'Loading commands…'
              : undefined
      }
    >
      <EChart option={option} />
    </ChartFrame>
  );
}
