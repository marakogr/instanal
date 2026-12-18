import { useMemo, useState, type KeyboardEvent } from 'react';

import type { ReelTopicResponse } from '../../data/native';
import { useI18n } from '../../i18n';
import {
  averageRate,
  buildResponseRows,
  humanizeTopic,
  responseRate,
} from './labels';

type Metric = 'reaction' | 'reply';

interface ReelResponseProps {
  rows: ReelTopicResponse[];
  friendName: string;
  onOpenTopic: (topic: string) => void;
}

function activate(event: KeyboardEvent, action: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

export function ReelResponse({
  rows,
  friendName,
  onOpenTopic,
}: ReelResponseProps) {
  const { t } = useI18n();
  const [metric, setMetric] = useState<Metric>('reaction');
  const [hovered, setHovered] = useState<string | null>(null);
  const items = useMemo(() => buildResponseRows(rows), [rows]);
  const friendLabel = friendName.trim() || t('reels.response.friendFallback');
  const groups = [...items]
    .filter((row) => {
      const side = metric === 'reaction' ? 'withReaction' : 'withReply';
      return row.you[side] + row.friend[side] > 0;
    })
    .sort(
      (left, right) =>
        (averageRate(right, metric) ?? -1) - (averageRate(left, metric) ?? -1) ||
        right.totalReels - left.totalReels ||
        left.topic.localeCompare(right.topic),
    );
  const top = groups[0];
  const topRate = top ? averageRate(top, metric) : null;
  const insight =
    top && topRate !== null
      ? t('reels.response.insight', {
          topic: humanizeTopic(top.topic),
          metric:
            metric === 'reaction'
              ? t('reels.response.metricReaction')
              : t('reels.response.metricReply'),
          rate: topRate,
        })
      : t('reels.response.empty');

  return (
    <section className="reel-card reel-response-card" aria-label={t('reels.response.title')}>
      <div className="reel-response-head">
        <div>
          <h3 className="reel-section-title">{t('reels.response.title')}</h3>
          <p className="history-note">{t('reels.response.subtitle')}</p>
          <p className="reel-hint">{t('reels.response.hint')}</p>
        </div>
        <div
          className="reel-seg"
          role="group"
          aria-label={t('reels.response.toggleLabel')}
        >
          <button
            type="button"
            className={metric === 'reaction' ? 'on' : ''}
            aria-pressed={metric === 'reaction'}
            onClick={() => setMetric('reaction')}
          >
            {t('reels.response.reactions')}
          </button>
          <button
            type="button"
            className={metric === 'reply' ? 'on' : ''}
            aria-pressed={metric === 'reply'}
            onClick={() => setMetric('reply')}
          >
            {t('reels.response.replies')}
          </button>
        </div>
      </div>
      <p className="reel-insight">{insight}</p>
      {groups.length === 0 ? (
        <p className="history-note">{t('reels.response.empty')}</p>
      ) : (
        <>
          <div className="reel-response-legend" aria-hidden="true">
            <span>
              <span className="reel-response-dot you" />
              {t('reels.response.you')}
            </span>
            <span>
              <span className="reel-response-dot friend" />
              {friendLabel}
            </span>
          </div>
          <div className="reel-response-chart">
            <div className="reel-response-yaxis" aria-hidden="true">
              {['100%', '75%', '50%', '25%', '0'].map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
            <div className="reel-response-scroll">
              <div
                className="reel-response-groups"
                role="group"
                aria-label={t('reels.response.chartLabel')}
              >
                {groups.map((row) => {
                  const youRate = responseRate(row, 'you', metric);
                  const friendRate = responseRate(row, 'friend', metric);
                  const label = humanizeTopic(row.topic);
                  const open = () => onOpenTopic(row.topic);
                  const dimmed = hovered !== null && hovered !== row.topic;
                  const description = t('reels.response.rowLabel', {
                    topic: label,
                    you:
                      youRate === null
                        ? t('reels.response.noData')
                        : `${youRate}%`,
                    friend:
                      friendRate === null
                        ? t('reels.response.noData')
                        : `${friendRate}%`,
                  });
                  return (
                    <button
                      key={row.topic}
                      type="button"
                      className="reel-response-group"
                      style={{ opacity: dimmed ? 0.65 : 1 }}
                      title={t('reels.openTopicTooltip')}
                      aria-label={`${description}. ${t('reels.openTopicTooltip')}`}
                      onMouseEnter={() => setHovered(row.topic)}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => setHovered(row.topic)}
                      onBlur={() => setHovered(null)}
                      onClick={open}
                      onKeyDown={(event) => activate(event, open)}
                    >
                      <span className="reel-response-bars">
                        {(['you', 'friend'] as const).map((sender) => {
                          const rate = sender === 'you' ? youRate : friendRate;
                          if (rate === null || rate <= 0) return null;
                          return (
                            <span
                              key={sender}
                              className="reel-response-column"
                            >
                              <span
                                className={`reel-response-bar ${sender}`}
                                style={{ height: `${Math.max(rate, 2)}%` }}
                              >
                                <span className="reel-response-bar-value">
                                  {rate}%
                                </span>
                              </span>
                            </span>
                          );
                        })}
                      </span>
                      <span
                        className="reel-response-xlabel"
                        title={label}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
