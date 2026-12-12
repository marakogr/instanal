import { useContext, useEffect, useRef } from 'react';
import { PieChart } from 'echarts/charts';
import { LegendComponent, TooltipComponent } from 'echarts/components';
import { init, use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { PagedDataTable } from '../../components/PagedDataTable';
import { ChartThemeContext, chartColors } from '../../app/theme';
import { useI18n } from '../../i18n';

use([PieChart, LegendComponent, TooltipComponent, CanvasRenderer]);

export interface PiePoint {
  name: string;
  value: number;
}

interface SharePieProps {
  title: string;
  data: PiePoint[];
  unit: string;
  nameLabel?: string;
}

export function SharePie({
  title,
  data,
  unit,
  nameLabel = 'Кто',
}: SharePieProps) {
  const container = useRef<HTMLDivElement>(null);
  const theme = useContext(ChartThemeContext);
  const { t } = useI18n();
  const latest = useRef(data);
  latest.current = data;
  const dataKey = data
    .map((item) => `${item.name}\u0002${item.value}`)
    .join('\u0001');

  useEffect(() => {
    if (!container.current) return;
    const data = latest.current;
    const chart = init(container.current);
    const option: EChartsCoreOption = {
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      color: [...chartColors],
      textStyle: {
        fontFamily: theme.fontFamilyBase,
        color: theme.colorNeutralForeground2,
      },
      tooltip: {
        trigger: 'item',
        renderMode: 'richText',
        backgroundColor: '#262626',
        textStyle: { color: '#f5f5f5' },
        valueFormatter: (value: number) => `${value} ${unit}`,
      },
      legend: {
        bottom: 0,
        icon: 'circle',
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: theme.colorNeutralForeground2, fontSize: 12 },
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '72%'],
          center: ['50%', '43%'],
          avoidLabelOverlap: true,
          label: {
            color: theme.colorNeutralForeground2,
            fontSize: 11,
            formatter: '{d}%',
          },
          labelLine: {
            lineStyle: { color: theme.colorNeutralStroke1 },
            length: 8,
            length2: 6,
          },
          data,
        },
      ],
    };
    chart.setOption(option);
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, [dataKey, theme, unit]);

  const total = data.reduce((sum, item) => sum + item.value, 0);

  return (
    <>
      <div
        className="activity-chart pie-chart"
        ref={container}
        aria-hidden="true"
      />
      <details className="chart-data">
        <summary>{t('chart.pieData')}</summary>
        <PagedDataTable
          rows={data}
          rowKey={(row) => row.name}
          caption={title}
          columns={[
            { key: 'name', label: nameLabel, render: (row) => row.name },
            {
              key: 'value',
              label: unit,
              numeric: true,
              render: (row) => row.value,
            },
            {
              key: 'share',
              label: t('chart.share'),
              numeric: true,
              render: (row) =>
                total === 0 ? '—' : `${Math.round((row.value / total) * 100)}%`,
            },
          ]}
        />
      </details>
    </>
  );
}
