import { useContext, useEffect, useMemo, useRef } from 'react';
import { RadarChart } from 'echarts/charts';
import {
  LegendComponent,
  RadarComponent,
  TooltipComponent,
} from 'echarts/components';
import { init, use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { PagedDataTable } from '../../components/PagedDataTable';
import { ChartThemeContext } from '../../app/theme';
import type { ComparisonEntry, ComparisonReelProfile } from '../../data/native';
import { useI18n } from '../../i18n';
import { buildTopicSimilarity } from './similarity';

use([
  RadarChart,
  RadarComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

interface ComparisonTopicRadarProps {
  entries: readonly ComparisonEntry[];
  profiles: readonly ComparisonReelProfile[];
}

export function ComparisonTopicRadar({
  entries,
  profiles,
}: ComparisonTopicRadarProps) {
  const container = useRef<HTMLDivElement>(null);
  const theme = useContext(ChartThemeContext);
  const { t } = useI18n();
  const restLabel = t('compare.similarity.rest');
  const model = useMemo(
    () => buildTopicSimilarity(entries, profiles, restLabel),
    [entries, profiles, restLabel],
  );

  useEffect(() => {
    if (!container.current || model.series.length === 0) return;
    const chart = init(container.current);
    const option: EChartsCoreOption = {
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      color: model.series.map((item) => item.color),
      textStyle: {
        fontFamily: theme.fontFamilyBase,
        color: theme.colorNeutralForeground2,
      },
      tooltip: {
        trigger: 'item',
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
      radar: {
        center: ['50%', '55%'],
        radius: '62%',
        splitNumber: 4,
        indicator: model.axes.map((axis) => ({
          name: axis.label,
          max: model.axisMax,
        })),
        axisName: {
          color: theme.colorNeutralForeground2,
          fontSize: 11,
          width: 92,
          overflow: 'break',
          lineHeight: 14,
        },
        splitLine: { lineStyle: { color: theme.colorNeutralStroke2 } },
        splitArea: {
          areaStyle: {
            color: ['rgba(255,255,255,0.015)', 'rgba(255,255,255,0.03)'],
          },
        },
        axisLine: { lineStyle: { color: theme.colorNeutralStroke2 } },
      },
      series: [
        {
          type: 'radar',
          symbol: 'circle',
          symbolSize: 5,
          lineStyle: { width: 2 },
          areaStyle: { opacity: 0.18 },
          emphasis: {
            lineStyle: { width: 3 },
            areaStyle: { opacity: 0.28 },
          },
          data: model.series.map((item) => ({
            name: item.name,
            value: item.values,
          })),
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
  }, [model, theme]);

  const rows = model.axes.map((axis, index) => ({
    id: axis.key,
    label: axis.label,
    values: model.series.map((item) => item.values[index] ?? 0),
  }));

  return (
    <section
      className="chart-block wide comparison-similarity"
      aria-label={t('compare.similarity.title')}
    >
      <h2>{t('compare.similarity.title')}</h2>
      {model.series.length === 0 ? (
        <p className="empty-note">{t('compare.similarity.empty')}</p>
      ) : (
        <>
          <p className="comparison-similarity-note">
            {t('compare.similarity.subtitle', { max: model.axisMax })}
          </p>
          <div className="comparison-similarity-layout">
            <div className="comparison-similarity-chart-wrap">
              <div
                className="comparison-radar-chart"
                ref={container}
                aria-hidden="true"
              />
              <details className="chart-data">
                <summary>{t('chart.data')}</summary>
                <PagedDataTable
                  rows={rows}
                  rowKey={(row) => row.id}
                  caption={t('compare.similarity.title')}
                  columns={[
                    {
                      key: 'topic',
                      label: t('compare.similarity.topic'),
                      render: (row) => row.label,
                    },
                    ...model.series.map((item, index) => ({
                      key: item.id,
                      label: item.name,
                      numeric: true,
                      render: (row: (typeof rows)[number]) =>
                        `${row.values[index]?.toFixed(1) ?? '0.0'}%`,
                    })),
                  ]}
                />
              </details>
            </div>
            <aside
              className="comparison-similarity-pairs"
              aria-label={t('compare.similarity.pairs')}
            >
              <h3>{t('compare.similarity.pairs')}</h3>
              {model.pairs.length === 0 ? (
                <p className="comparison-similarity-hint">
                  {t('compare.similarity.noPairs')}
                </p>
              ) : (
                <div className="comparison-similarity-pair-list">
                  {model.pairs.map((pair) => (
                    <div
                      className="comparison-similarity-pair"
                      key={`${pair.leftId}-${pair.rightId}`}
                    >
                      <div className="comparison-similarity-pair-head">
                        <span className="comparison-similarity-pair-names">
                          <span
                            className="comparison-similarity-dot"
                            style={{ background: pair.leftColor }}
                            aria-hidden="true"
                          />
                          {pair.leftName}
                          <span aria-hidden="true"> ↔ </span>
                          <span
                            className="comparison-similarity-dot"
                            style={{ background: pair.rightColor }}
                            aria-hidden="true"
                          />
                          {pair.rightName}
                        </span>
                        <strong>{pair.percent}%</strong>
                      </div>
                      <div
                        className="comparison-similarity-track"
                        aria-hidden="true"
                      >
                        <span
                          style={{
                            width: `${pair.percent}%`,
                            background: `linear-gradient(90deg, ${pair.leftColor}, ${pair.rightColor})`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p className="comparison-similarity-method">
                {t('compare.similarity.method')}
              </p>
            </aside>
          </div>
        </>
      )}
      {model.missing.length > 0 && (
        <p className="comparison-similarity-missing">
          {t('compare.similarity.missing', {
            names: model.missing.map((item) => item.name).join(', '),
          })}
        </p>
      )}
    </section>
  );
}
