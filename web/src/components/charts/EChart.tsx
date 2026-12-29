import { Suspense } from 'react';
import { lazyWithRetry } from '../../lib/lazyRetry';
import { ErrorBoundary } from '../ErrorBoundary';
import type { EChartImplProps } from './EChartImpl';

// ECharts and the renderer live in their own chunk, fetched only by screens that draw a chart.
const Impl = lazyWithRetry(
  () => import('./EChartImpl'),
  (m) => m.default,
);

export type EChartProps = EChartImplProps;

export function EChart(props: EChartProps) {
  return (
    <ErrorBoundary variant="chart">
      <Suspense
        fallback={<div className="chart-canvas chart-canvas--loading" aria-hidden="true" />}
      >
        <Impl {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
