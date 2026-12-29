import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { isUnsupported } from '../../api/tolerant';
import { useDevice, useServices } from '../../app/hooks';
import { humanize } from '../../lib/format';
import { acquireLiveBuffer, getLiveBuffer } from './liveBuffer';
import { ChartFrame } from './ChartFrame';
import { EChart } from './EChart';
import { hhmm } from './timeFormat';
import { useChartTheme } from './theme';

export function LiveReadings({ deviceId, capability }: { deviceId: string; capability: string }) {
  const { store } = useServices();
  const device = useDevice(deviceId);
  const theme = useChartTheme();
  const buffer = getLiveBuffer(store);

  useEffect(() => acquireLiveBuffer(store).release, [store]);

  const series = useSyncExternalStore(
    buffer.subscribe,
    () => buffer.get(deviceId, capability),
    () => EMPTY,
  );

  const cap = device?.capabilities.find((c) => c.name === capability);
  const numeric = !!cap && !isUnsupported(cap) && (cap.type === 'integer' || cap.type === 'number');
  const unit = cap && !isUnsupported(cap) && 'unit' in cap ? (cap.unit ?? '') : '';
  const name = cap?.label ?? humanize(capability);

  const option = useMemo(
    () => ({
      grid: { left: 8, right: 12, top: 16, bottom: 8, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: theme.colors.border } },
      },
      xAxis: {
        type: 'time',
        splitNumber: 3,
        ...theme.axes.category,
        axisLabel: { ...(theme.axes.category['axisLabel'] as object), hideOverlap: true },
      },
      yAxis: { type: 'value', scale: true, ...theme.axes.value },
      series: [
        {
          type: 'line',
          name,
          showSymbol: series.points.length < 2,
          symbolSize: 6,
          lineStyle: { color: theme.colors.info, width: 2 },
          itemStyle: { color: theme.colors.info },
          data: series.points.map((p) => [p.at, p.value]),
        },
      ],
    }),
    [series, theme, name],
  );

  const pts = series.points;
  const last = pts[pts.length - 1];
  const since =
    series.since !== undefined
      ? `Live since ${hhmm(series.since)} · not stored`
      : 'Live · not stored';
  return (
    <ChartFrame
      title={`${name} (live)`}
      coverage={since}
      summary={
        last
          ? `${pts.length} live readings, latest ${last.value}${unit ? ` ${unit}` : ''} at ${hhmm(last.at)}`
          : 'No live readings yet'
      }
      table={{
        caption: `${name} readings received while this page was open`,
        head: ['Time', unit ? `Value (${unit})` : 'Value'],
        rows: pts.map((p) => [hhmm(p.at), p.value]),
      }}
      empty={
        !numeric
          ? 'This capability has no numeric readings to plot.'
          : pts.length < 2
            ? 'Waiting for readings. They appear here as the device reports them.'
            : undefined
      }
    >
      <EChart option={option} />
    </ChartFrame>
  );
}

const EMPTY = { points: [], since: undefined } as const;
