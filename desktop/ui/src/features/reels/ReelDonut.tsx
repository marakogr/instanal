import { useMemo, useState, type KeyboardEvent } from 'react';

import type { ReelShareCount } from '../../data/native';
import { useI18n } from '../../i18n';
import { buildDonutParts } from './labels';

const COLORS = ['#0095f6', '#f5a524', '#3ddc97', '#c084fc', '#6b6b73'];

interface ReelDonutProps {
  shares: ReelShareCount[];
  onOpenTopic: (topic: string) => void;
}

function activate(event: KeyboardEvent, action: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

export function ReelDonut({ shares, onOpenTopic }: ReelDonutProps) {
  const { t } = useI18n();
  const { parts, total } = useMemo(() => buildDonutParts(shares), [shares]);
  const [hovered, setHovered] = useState<string | null>(null);
  const radius = 60;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  if (parts.length === 0 || total === 0) {
    return <p className="history-note">{t('reels.donut.empty')}</p>;
  }

  return (
    <div className="reel-donut">
      <svg
        className="reel-donut-svg"
        viewBox="0 0 160 160"
        width="160"
        height="160"
        role="group"
        aria-label={t('reels.donut.group')}
      >
        {parts.map((part, index) => {
          const length = (circumference * part.count) / total;
          const dashOffset = -offset;
          offset += length;
          const color = COLORS[index % COLORS.length];
          const percent = Math.round((part.count / total) * 100);
          const label = part.isRest ? t('reels.donut.rest') : part.label;
          const open = () => onOpenTopic(part.topic);
          const dimmed = hovered !== null && hovered !== part.key;
          return (
            <circle
              key={part.key}
              className="reel-donut-segment"
              cx="80"
              cy="80"
              r={radius}
              fill="none"
              stroke={color}
              strokeDasharray={`${Math.max(length - 2, 0)} ${circumference - length + 2}`}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 80 80)"
              tabIndex={0}
              role="button"
              aria-label={t('reels.donut.segmentLabel', {
                label,
                count: part.count,
                percent,
                hint: t('reels.openTopicTooltip'),
              })}
              style={{ opacity: dimmed ? 0.35 : 1 }}
              onMouseEnter={() => setHovered(part.key)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(part.key)}
              onBlur={() => setHovered(null)}
              onClick={open}
              onKeyDown={(event) => activate(event, open)}
            >
              <title>
                {t('reels.donut.segmentLabel', {
                  label,
                  count: part.count,
                  percent,
                  hint: t('reels.openTopicTooltip'),
                })}
              </title>
            </circle>
          );
        })}
      </svg>
      <div
        className="reel-donut-legend"
        role="group"
        aria-label={t('reels.donut.legend')}
      >
        {parts.map((part, index) => {
          const percent = Math.round((part.count / total) * 100);
          const color = COLORS[index % COLORS.length];
          const label = part.isRest ? t('reels.donut.rest') : part.label;
          const dimmed = hovered !== null && hovered !== part.key;
          const open = () => onOpenTopic(part.topic);
          return (
            <button
              key={part.key}
              type="button"
              className="reel-donut-legend-row"
              style={{ opacity: dimmed ? 0.82 : 1 }}
              title={t('reels.openTopicTooltip')}
              aria-label={t('reels.donut.segmentLabel', {
                label,
                count: part.count,
                percent,
                hint: t('reels.openTopicTooltip'),
              })}
              onMouseEnter={() => setHovered(part.key)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(part.key)}
              onBlur={() => setHovered(null)}
              onClick={open}
              onKeyDown={(event) => activate(event, open)}
            >
              <span
                className="reel-donut-dot"
                style={{ background: color }}
                aria-hidden="true"
              />
              <span className="reel-donut-label">{label}</span>
              <span className="reel-donut-value">{percent}%</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
