import type { EventRecord, EventType } from '@nexus/contracts';
import { useMemo } from 'react';
import { useServices } from '../../app/hooks';
import { HUB_KEY, UNGROUPED_KEY, laneKeyOf } from '../journey/journeyModel';
import { useJourneyNames } from '../journey/useJourneyData';
import { bucketEvents } from './aggregate';
import { ChartFrame } from './ChartFrame';
import { EChart } from './EChart';
import { dayLabel, hhmm, whenLabel } from './timeFormat';
import { useChartTheme } from './theme';

type Group = 'ok' | 'danger' | 'info' | 'warn' | 'unknown';
const GROUPS: { id: Group; label: string; types: readonly EventType[] }[] = [
  { id: 'ok', label: 'Commands done', types: ['command.succeeded'] },
  { id: 'danger', label: 'Failures', types: ['command.failed', 'connection.failure'] },
  { id: 'info', label: 'State changes', types: ['device.state_changed'] },
  { id: 'warn', label: 'Status changes', types: ['device.status_changed'] },
  {
    id: 'unknown',
    label: 'Other',
    types: [
      'device.registered',
      'device.updated',
      'device.removed',
      'device.moved',
      'discovery.approved',
      'server.started',
    ],
  },
];

/** What the stacked bars split by: event type, or each device's current group (design 18.6). */
export type EventsBreakdown = 'type' | 'group';

export function EventsOverTime({
  events,
  now,
  by = 'type',
}: {
  events: readonly EventRecord[];
  now?: number;
  by?: EventsBreakdown;
}) {
  const theme = useChartTheme();
  const names = useJourneyNames();
  const clock = useServices().now;
  const at = now ?? clock();
  const b = useMemo(() => bucketEvents(events, at), [events, at]);

  const byType = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        data: b.buckets.map((k) => g.types.reduce((n, t) => n + (k.counts[t] ?? 0), 0)),
      })),
    [b],
  );
  // By group: one series per lane that has events, bucketed like the type view.
  const byGroup = useMemo(() => {
    if (by !== 'group') return [];
    const keys = [...names.index.groups.map((g) => g.id), UNGROUPED_KEY, HUB_KEY];
    const palette = [
      theme.colors.info,
      theme.colors.ok,
      theme.colors.warn,
      theme.colors.action,
      theme.colors.unknown,
    ];
    const starts = b.buckets.map((k) => k.start);
    const counts = new Map<string, number[]>();
    for (const e of events) {
      const t = Date.parse(e.timestamp);
      let i = starts.length - 1;
      while (i > 0 && starts[i]! > t) i--;
      const key = laneKeyOf(e, names.index);
      const row = counts.get(key) ?? starts.map(() => 0);
      row[i] = (row[i] ?? 0) + 1;
      counts.set(key, row);
    }
    return keys
      .filter((k) => counts.has(k))
      .map((k, i) => ({
        id: k,
        label:
          k === HUB_KEY
            ? 'Hub'
            : k === UNGROUPED_KEY
              ? 'Ungrouped'
              : (names.groupNames.get(k) ?? 'Group'),
        color: palette[i % palette.length]!,
        data: counts.get(k)!,
      }));
  }, [by, events, names, b, theme]);
  const per: { id: string; label: string; data: number[]; color?: string }[] =
    by === 'group' ? byGroup : byType;
  const labels = b.buckets.map((k) =>
    b.granularity === 'hour'
      ? `${hhmm(k.start)}${new Date(k.start).getHours() === 0 ? ` ${dayLabel(k.start)}` : ''}`
      : dayLabel(k.start),
  );

  const option = useMemo(
    () => ({
      grid: { left: 8, right: 8, top: 48, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0, icon: 'circle', itemWidth: 8, itemHeight: 8 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'none' } },
      xAxis: { type: 'category', data: labels, ...theme.axes.category },
      yAxis: { type: 'value', minInterval: 1, ...theme.axes.value },
      // More groups than distinct colours: patterns (decals) keep the stacks tellable apart.
      ...(by === 'group' && per.length > 5
        ? { aria: { enabled: true, decal: { show: true } } }
        : {}),
      series: per.map((g) => ({
        name: g.label,
        type: 'bar',
        stack: 'events',
        barMaxWidth: 28,
        itemStyle: {
          color: g.color ?? theme.colors[g.id as Group],
          borderRadius: [4, 4, 0, 0],
        },
        data: g.data,
      })),
    }),
    [labels, per, theme, by],
  );

  const coverage =
    b.total === 0
      ? 'No events'
      : `Last ${b.total} events · since ${whenLabel(b.span.from, at)}${
          by === 'group' ? " · grouped by each device's current group" : ''
        }`;
  const unit = b.granularity === 'hour' ? 'hour' : 'day';
  return (
    <ChartFrame
      title="Events over time"
      coverage={coverage}
      summary={`${b.total} events per ${unit}: ${per
        .map((g) => `${g.data.reduce((a, n) => a + n, 0)} ${g.label.toLowerCase()}`)
        .join(', ')}`}
      table={{
        caption: `Events per ${unit}`,
        head: [b.granularity === 'hour' ? 'Hour starting' : 'Day', ...per.map((g) => g.label)],
        rows: b.buckets.map((k, i) => [
          b.granularity === 'hour' ? whenLabel(k.start, at) : dayLabel(k.start),
          ...per.map((g) => g.data[i]!),
        ]),
      }}
      empty={b.total === 0 ? 'No events yet. Activity shows up here as devices change.' : undefined}
    >
      <EChart option={option} />
    </ChartFrame>
  );
}
