import { useMemo, useState, type KeyboardEvent } from 'react';

import { useI18n } from '../../i18n';
import {
  buildTrendSeries,
  formatWeekShort,
  humanizeTopic,
  type TrendBucket,
} from './labels';

const COLORS = ['#0095f6', '#f5a524', '#3ddc97', '#c084fc', '#ff6b8b'];

interface ReelTopicTrendProps {
  rows: TrendBucket[];
  periods: string[];
  partialPeriods: Set<string>;
  locale: string;
  onOpenTopic: (topic: string) => void;
}

function activate(event: KeyboardEvent, action: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

export function ReelTopicTrend({
  rows,
  periods,
  partialPeriods,
  locale,
  onOpenTopic,
}: ReelTopicTrendProps) {
  const { t } = useI18n();
  const series = useMemo(
    () => buildTrendSeries(rows, periods, 5),
    [rows, periods],
  );
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hovered, setHovered] = useState<string | null>(null);

  if (series.length === 0 || periods.length === 0) {
    return <p className="history-note">{t('reels.trend.empty')}</p>;
  }

  const maxValue = Math.max(1, ...series.flatMap((item) => item.values));
  const step = Math.max(1, Math.ceil(maxValue / 3));
  const maxY = step * 3;
  const x0 = 36;
  const x1 = 626;
  const y0 = 206;
  const y1 = 16;
  const x = (index: number) =>
    periods.length <= 1
      ? (x0 + x1) / 2
      : x0 + ((x1 - x0) * index) / (periods.length - 1);
  const y = (value: number) => y0 - ((y0 - y1) * value) / maxY;
  const labelStep = Math.max(1, Math.ceil(periods.length / 8));

  const toggle = (topic: string) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(topic)) next.delete(topic);
      else next.add(topic);
      return next;
    });
  };

  return (
    <div className="reel-trend">
      <div
        className="reel-trend-chips"
        role="group"
        aria-label={t('reels.trend.chipsLabel')}
      >
        {series.map((item, index) => {
          const visible = !hidden.has(item.topic);
          return (
            <button
              key={item.topic}
              type="button"
              className={`reel-trend-chip${visible ? ' on' : ''}`}
              aria-pressed={visible}
              title={t('reels.trend.chipTooltip')}
              onClick={() => toggle(item.topic)}
              onMouseEnter={() => setHovered(item.topic)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(item.topic)}
              onBlur={() => setHovered(null)}
            >
              <span
                className="reel-trend-dot"
                style={{ background: COLORS[index % COLORS.length] }}
                aria-hidden="true"
              />
              {humanizeTopic(item.topic)}
            </button>
          );
        })}
      </div>
      <svg
        className="reel-trend-svg"
        viewBox="0 0 640 240"
        width="100%"
        role="group"
        aria-label={t('reels.trend.group')}
      >
        {[0, step, step * 2, maxY].map((tick) => (
          <g key={tick} aria-hidden="true">
            <line
              x1={x0}
              x2={x1}
              y1={y(tick)}
              y2={y(tick)}
              stroke="#2a2a2e"
            />
            <text x={x0 - 8} y={y(tick) + 4} textAnchor="end">
              {tick}
            </text>
          </g>
        ))}
        {periods.map((period, index) =>
          index % labelStep === 0 || index === periods.length - 1 ? (
            <text
              key={period}
              x={x(index)}
              y={226}
              textAnchor="middle"
              aria-hidden="true"
            >
              {formatWeekShort(period, locale)}
            </text>
          ) : null,
        )}
        {series.map((item, seriesIndex) => {
          if (hidden.has(item.topic)) return null;
          const color = COLORS[seriesIndex % COLORS.length];
          const label = humanizeTopic(item.topic);
          const dimmed = hovered !== null && hovered !== item.topic;
          const tooltip = `${label}: ${item.values
            .map(
              (value, index) =>
                `${formatWeekShort(periods[index] ?? '', locale)} — ${value}`,
            )
            .join(', ')}. ${t('reels.openTopicTooltip')}`;
          const open = () => onOpenTopic(item.topic);
          return (
            <g
              key={item.topic}
              className="reel-trend-series"
              style={{ opacity: dimmed ? 0.4 : 1 }}
            >
              {periods.length > 1 &&
                item.values.slice(1).map((value, index) => {
                  const pointIndex = index + 1;
                  const dashed =
                    partialPeriods.has(periods[pointIndex] ?? '') ||
                    partialPeriods.has(periods[pointIndex - 1] ?? '');
                  return (
                    <line
                      key={`${item.topic}-${pointIndex}`}
                      x1={x(pointIndex - 1)}
                      y1={y(item.values[pointIndex - 1] ?? 0)}
                      x2={x(pointIndex)}
                      y2={y(value)}
                      stroke={color}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeDasharray={dashed ? '5 5' : undefined}
                      aria-hidden="true"
                    />
                  );
                })}
              {item.values.map((value, index) => (
                <circle
                  key={`${item.topic}-${periods[index]}`}
                  cx={x(index)}
                  cy={y(value)}
                  r={periods.length === 1 ? 4 : 2.5}
                  fill={color}
                  aria-hidden="true"
                />
              ))}
              {periods.length > 1 ? (
                <polyline
                  className="reel-trend-hit"
                  points={item.values
                    .map((value, index) => `${x(index)},${y(value)}`)
                    .join(' ')}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  tabIndex={0}
                  role="button"
                  aria-label={`${label}. ${t('reels.trend.openTopic')}`}
                  onClick={open}
                  onKeyDown={(event) => activate(event, open)}
                  onMouseEnter={() => setHovered(item.topic)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(item.topic)}
                  onBlur={() => setHovered(null)}
                >
                  <title>{tooltip}</title>
                </polyline>
              ) : (
                <circle
                  className="reel-trend-hit"
                  cx={x(0)}
                  cy={y(item.values[0] ?? 0)}
                  r={18}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${label}. ${t('reels.trend.openTopic')}`}
                  onClick={open}
                  onKeyDown={(event) => activate(event, open)}
                  onMouseEnter={() => setHovered(item.topic)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(item.topic)}
                  onBlur={() => setHovered(null)}
                >
                  <title>{tooltip}</title>
                </circle>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
