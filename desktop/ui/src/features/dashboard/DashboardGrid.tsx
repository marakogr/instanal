import { lazy, memo, Suspense } from 'react';
import { Spinner } from '@fluentui/react-components';
import type { DashboardData, Granularity } from '../../data/native';
import { sortWidgets, widgetCatalog, type WidgetId } from './catalog';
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
  if (widgets.length === 0)
    return <p className="empty-note">Виджеты скрыты в настройках карточки.</p>;

  const labels = data.activity.map((item) =>
    bucketLabel(item.bucket, granularity),
  );
  const stats = new Map<string, { value: string; caption: string }>([
    [
      'reels.total',
      {
        value: data.totals.total.toLocaleString('ru-RU'),
        caption: 'Reels за выбранный период',
      },
    ],
    [
      'reels.received',
      {
        value: data.totals.received.toLocaleString('ru-RU'),
        caption: 'Получено от друга',
      },
    ],
    [
      'messages.total',
      {
        value: data.records.toLocaleString('ru-RU'),
        caption: 'Сообщений и событий',
      },
    ],
    [
      'reels.reaction_rate',
      {
        value:
          data.totals.reaction_rate === null
            ? '—'
            : `${Math.round(data.totals.reaction_rate * 100)}%`,
        caption: 'Ваших Reels с реакцией друга',
      },
    ],
  ]);
  const pies = new Map<
    string,
    {
      data: { name: string; value: number }[];
      unit: string;
      nameLabel?: string;
      title?: string;
    }
  >([
    [
      'reels.share',
      {
        data: [
          { name: 'Вы', value: data.totals.sent },
          { name: friendName, value: data.totals.received },
        ],
        unit: 'Reels',
      },
    ],
    [
      'reactions.share',
      {
        data: [
          { name: 'Вы', value: data.totals.reactions_by_me },
          { name: friendName, value: data.totals.reactions_by_friend },
        ],
        unit: 'реакций',
      },
    ],
    [
      'reactions.types.me',
      {
        data: data.reactions_by_me_types.map((item) => ({
          name: item.emoji,
          value: item.count,
        })),
        unit: 'реакций',
        nameLabel: 'Реакция',
      },
    ],
    [
      'reactions.types.friend',
      {
        data: data.reactions_by_friend_types.map((item) => ({
          name: item.emoji,
          value: item.count,
        })),
        unit: 'реакций',
        nameLabel: 'Реакция',
        title: isGroup
          ? 'Реакции остальных участников по типам'
          : 'Реакции собеседника по типам',
      },
    ],
  ]);

  if (data.totals.total === 0) {
    return (
      <p className="empty-note">
        За выбранный период Reels не найдены. Записей всего:{' '}
        {data.records.toLocaleString('ru-RU')}.
      </p>
    );
  }

  return (
    <div className="dashboard-grid">
      {sortWidgets(widgets).map((id) => {
        const widget = widgetCatalog.find((item) => item.id === id);
        if (!widget) return null;

        if (widget.kind === 'stat') {
          const stat = stats.get(id);
          return (
            <div className="stat-block" key={id}>
              <span className="stat-caption">{stat?.caption}</span>
              <strong className="stat-value">{stat?.value}</strong>
            </div>
          );
        }

        if (widget.kind === 'pie') {
          const pie = pies.get(id);
          const title = pie?.title ?? widget.title;
          if (!pie || pie.data.every((point) => point.value === 0))
            return (
              <section className="chart-block pie-block" key={id}>
                <h2>{title}</h2>
                <p className="empty-note">Нет данных за выбранный период.</p>
              </section>
            );
          return (
            <section className="chart-block pie-block" key={id}>
              <h2>{title}</h2>
              <Suspense fallback={<Spinner size="tiny" />}>
                <SharePie
                  title={title}
                  data={pie.data}
                  unit={pie.unit}
                  nameLabel={pie.nameLabel}
                />
              </Suspense>
            </section>
          );
        }

        const balance = id === 'reels.sending_balance';
        const reactions = id === 'reactions.timeline';
        const unit =
          granularity === 'day'
            ? 'дням'
            : granularity === 'week'
              ? 'неделям'
              : 'месяцам';
        const title = reactions ? `Реакции по ${unit}` : widget.title;
        const series = balance
          ? [
              { name: 'Вы', values: [data.totals.sent] },
              { name: friendName, values: [data.totals.received] },
            ]
          : [
              {
                name: 'Вы',
                values: data.activity.map((item) =>
                  reactions ? item.reactions_by_me : item.sent,
                ),
              },
              {
                name: friendName,
                values: data.activity.map((item) =>
                  reactions ? item.reactions_by_friend : item.received,
                ),
              },
            ];

        return (
          <section
            className={`chart-block${id === 'reels.timeline' ? ' wide' : ''}`}
            key={id}
          >
            <h2>{title}</h2>
            <Suspense fallback={<Spinner size="tiny" />}>
              <ActivityChart
                title={title}
                labels={balance ? ['Итого'] : labels}
                series={series}
                type={balance ? 'bar' : 'line'}
              />
            </Suspense>
          </section>
        );
      })}
    </div>
  );
});
