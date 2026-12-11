import { useContext, useEffect, useRef } from 'react';
import { BarChart, LineChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import { init, use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { PagedDataTable } from '../../components/PagedDataTable';
import { ChartThemeContext, chartColors } from '../../app/theme';

use([
  BarChart,
  LineChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export interface ChartSeries {
  name: string;
  values: number[];
}

interface ActivityChartProps {
  title: string;
  labels: string[];
  series: ChartSeries[];
  type: 'line' | 'bar';
}

export function ActivityChart({
  title,
  labels,
  series,
  type,
}: ActivityChartProps) {
  const container = useRef<HTMLDivElement>(null);
  const theme = useContext(ChartThemeContext);

  useEffect(() => {
    if (!container.current) return;
    const chart = init(container.current);
    const option: EChartsCoreOption = {
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      color: [...chartColors],
      textStyle: {
        fontFamily: theme.fontFamilyBase,
        color: theme.colorNeutralForeground2,
      },
      tooltip: {
        trigger: 'axis',
        renderMode: 'richText',
        backgroundColor: '#262626',
        textStyle: { color: '#f5f5f5' },
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 10,
        icon: 'circle',
        textStyle: { color: theme.colorNeutralForeground2, fontSize: 12 },
      },
      grid: { left: 36, right: 8, top: 36, bottom: 24 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: theme.colorNeutralForeground3, fontSize: 11 },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.colorNeutralStroke2 } },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        axisLabel: { color: theme.colorNeutralForeground3, fontSize: 11 },
        splitLine: { lineStyle: { color: theme.colorNeutralStroke2 } },
      },
      series: series.map((item) => ({
        name: item.name,
        type,
        data: item.values,
        ...(type === 'line'
          ? { smooth: false, showSymbol: false, lineStyle: { width: 2 } }
          : { barMaxWidth: 22, itemStyle: { borderRadius: [2, 2, 0, 0] } }),
      })),
    };
    chart.setOption(option);
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, [labels, series, type, theme]);

  const rows = labels.map((label, index) => ({
    id: `${label}-${index}`,
    label,
    values: series.map((item) => item.values[index] ?? 0),
  }));

  return (
    <>
      <div className="activity-chart" ref={container} aria-hidden="true" />
      <details className="chart-data">
        <summary>Данные графика</summary>
        <PagedDataTable
          rows={rows}
          rowKey={(row) => row.id}
          caption={title}
          columns={[
            {
              key: 'label',
              label: 'Период',
              render: (row) => row.label,
            },
            ...series.map((item, index) => ({
              key: item.name,
              label: item.name,
              numeric: true,
              render: (row: (typeof rows)[number]) => row.values[index],
            })),
          ]}
        />
      </details>
    </>
  );
}
