import { lazy, memo, Suspense } from 'react';
import { Spinner } from '@fluentui/react-components';
import { formatDay } from '../../data/date';
import type { DashboardData, Granularity } from '../../data/native';
import { useI18n } from '../../i18n';
import { sortWidgets, type WidgetId } from './catalog';
import { buildWidgetModels, type ChartWidgetModel } from './model';
import { bucketLabel } from './buckets';

const ActivityChart = lazy(() =>
  import('./ActivityChart').then((module) => ({
    default: module.ActivityChart,
  })),
);
const SharePie = lazy(() =>
  import('./SharePie').then((module) => ({ default: module.SharePie })),
);

interface DashboardGridProps {
  friendName: string;
  data: DashboardData;
  widgets: readonly WidgetId[];
  granularity: Granularity;
  isGroup?: boolean;
}

export const DashboardGrid = memo(function DashboardGrid({
  friendName,
  data,
  widgets,
  granularity,
  isGroup = false,
}: DashboardGridProps) {
  const { t, locale } = useI18n();

  if (widgets.length === 0)
    return <p className="empty-note">{t('widget.hidden')}</p>;

  if (data.totals.total === 0) {
    return (
      <p className="empty-note">
        {t('widget.noReels', {
          count: data.records.toLocaleString(locale),
        })}
      </p>
    );
  }

  const models = new Map(
    buildWidgetModels({ friendName, data, granularity, isGroup }).map(
      (model) => [model.id, model],
    ),
  );
  const you = t('common.you');

  const titleFor = (id: WidgetId): string => {
    switch (id) {
      case 'reels.total':
        return t('widget.reels.total');
      case 'reels.received':
        return t('widget.reels.received');
      case 'messages.total':
        return t('widget.messages.total');
      case 'reels.reaction_rate':
        return t('widget.reels.reaction_rate');
      case 'reactions.incoming':
        return t('widget.reactions.incoming');
      case 'reels.peak_day':
        return t('widget.reels.peak_day');
      case 'reels.active_days':
        return t('widget.reels.active_days');
      case 'reels.avg_day':
        return t('widget.reels.avg_day');
      case 'reels.share':
        return t('widget.reels.share');
      case 'reactions.share':
        return t('widget.reactions.share');
      case 'reactions.types.me':
        return t('widget.reactions.types.me');
      case 'reactions.types.friend':
        return t(
          isGroup
            ? 'widget.reactions.types.others'
            : 'widget.reactions.types.friend',
        );
      case 'reels.timeline':
        return t('widget.reels.timeline');
      case 'reels.sending_balance':
        return t('widget.reels.sending_balance');
      case 'reactions.timeline':
        return t('widget.reactions.timeline', {
          unit: t(`unit.${granularity}`),
        });
      case 'rhythm.weekdays':
        return t('widget.rhythm.weekdays');
      case 'rhythm.hours':
        return t('widget.rhythm.hours');
    }
  };

  const captionFor = (id: WidgetId): string => {
    switch (id) {
      case 'reels.total':
        return t('stats.totalNote');
      case 'reels.received':
        return t('stats.receivedNote');
      case 'messages.total':
        return t('stats.messagesNote');
      case 'reels.reaction_rate':
        return t('stats.reactionRateNote');
      case 'reactions.incoming':
        return t('stats.incomingNote');
      case 'reels.peak_day':
        return data.peak_day
          ? `${formatDay(data.peak_day.date, locale)} · ${data.peak_day.sent} / ${data.peak_day.received}`
          : t('common.noData');
      case 'reels.active_days':
        return data.totals.covered_days
          ? t('stats.activeDaysNote', {
              count: data.totals.covered_days.toLocaleString(locale),
            })
          : t('stats.activeDaysShort');
      case 'reels.avg_day':
        return t('stats.avgNote');
      default:
        return '';
    }
  };

  const labelsFor = (model: ChartWidgetModel): string[] => {
    if (model.id === 'rhythm.weekdays')
      return [
        t('weekday.mon'),
        t('weekday.tue'),
        t('weekday.wed'),
        t('weekday.thu'),
        t('weekday.fri'),
        t('weekday.sat'),
        t('weekday.sun'),
      ];
    if (model.id === 'reels.sending_balance') return [t('chart.total')];
    if (model.id === 'rhythm.hours') return model.labels;
    return data.activity.map((item) =>
      bucketLabel(item.bucket, granularity, locale),
    );
  };

  const seriesFor = (model: ChartWidgetModel) =>
    model.series.map((series) =>
      series.name === 'Вы' ? { ...series, name: you } : series,
    );

  return (
    <div className="dashboard-grid">
      {sortWidgets(widgets).map((id) => {
        const model = models.get(id);
        if (!model) return null;

        if (model.kind === 'stat') {
          return (
            <div className="stat-block" key={id}>
              <span className="stat-caption">{captionFor(id)}</span>
              <strong className="stat-value">{model.value}</strong>
            </div>
          );
        }

        const title = titleFor(id);

        if (model.kind === 'pie') {
          if (model.data.every((point) => point.value === 0))
            return (
              <section className="chart-block pie-block" key={id}>
                <h2>{title}</h2>
                <p className="empty-note">{t('widget.noData')}</p>
              </section>
            );
          const reactive = id.startsWith('reactions.');
          return (
            <section className="chart-block pie-block" key={id}>
              <h2>{title}</h2>
              <Suspense fallback={<Spinner size="tiny" />}>
                <SharePie
                  title={title}
                  data={model.data.map((point) =>
                    point.name === 'Вы' ? { ...point, name: you } : point,
                  )}
                  unit={t(reactive ? 'unit.reactions' : 'unit.reels')}
                  nameLabel={reactive ? t('common.reaction') : t('chart.who')}
                />
              </Suspense>
            </section>
          );
        }

        const empty =
          model.labels.length === 0 ||
          model.series.every((series) => series.values.length === 0);
        if (empty)
          return (
            <section className="chart-block" key={id}>
              <h2>{title}</h2>
              <p className="empty-note">{t('widget.noData')}</p>
            </section>
          );
        return (
          <section
            className={`chart-block${model.wide ? ' wide' : ''}`}
            key={id}
          >
            <h2>{title}</h2>
            <Suspense fallback={<Spinner size="tiny" />}>
              <ActivityChart
                title={title}
                labels={labelsFor(model)}
                series={seriesFor(model)}
                type={model.type}
              />
            </Suspense>
          </section>
        );
      })}
    </div>
  );
});
