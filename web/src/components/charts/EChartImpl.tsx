import { useEffect, useRef } from 'react';
import { useMotionPreference } from '../../lib/themeCore';
import { echarts, type ChartInstance, type ChartOption } from './echartsCore';
import { mergeWithTheme, useChartTheme } from './theme';

export interface EChartImplProps {
  option: ChartOption;
  className?: string;
  /** Names the canvas for assistive tech; the ChartFrame supplies the real summary. */
  label?: string;
}

export default function EChartImpl({ option, className }: EChartImplProps) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartInstance | null>(null);
  const { reduced } = useMotionPreference();
  const theme = useChartTheme();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chart.current = instance;
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => instance.resize());
      ro.observe(el);
    }
    return () => {
      ro?.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const merged = mergeWithTheme(theme.base, option as Record<string, unknown>);
    if (reduced) merged['animation'] = false;
    chart.current?.setOption(merged, { notMerge: false, lazyUpdate: true });
  }, [option, theme, reduced]);

  return <div ref={host} className={className ?? 'chart-canvas'} />;
}
