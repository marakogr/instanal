import { lazy, Suspense } from 'react';
import { Spinner } from '@fluentui/react-components';
import type {
  ComparisonEntry,
  ComparisonReelProfile,
  Granularity,
} from '../../data/native';
import { PagedDataTable } from '../../components/PagedDataTable';
import { sortComparisonWidgets, type ComparisonWidgetId } from './catalog';
import { bucketLabel } from '../dashboard/buckets';

const ActivityChart = lazy(() =>
  import('../dashboard/ActivityChart').then((module) => ({
    default: module.ActivityChart,
  })),
);

const ComparisonTopicRadar = lazy(() =>
  import('./ComparisonTopicRadar').then((module) => ({
    default: module.ComparisonTopicRadar,
  })),
);

interface ComparisonGridProps {
  entries: readonly ComparisonEntry[];
  profiles: readonly ComparisonReelProfile[];
  widgets: readonly ComparisonWidgetId[];
  loading: boolean;
  granularity: Granularity;
}

function formatDate(timestamp: number | null): string {
  if (timestamp === null) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(timestamp));
}

function percent(value: number | null | undefined): number {
  return value == null ? 0 : Math.round(value * 100);
}

function weekendShare(entry: ComparisonEntry): number {
  const weekdays = entry.dashboard.weekdays;
  if (!weekdays || weekdays.length === 0) return 0;
  const total = weekdays.reduce((sum, day) => sum + day.sent + day.received, 0);
  if (total === 0) return 0;
  const weekend = weekdays
    .filter((day) => day.weekday === 'Sat' || day.weekday === 'Sun')
    .reduce((sum, day) => sum + day.sent + day.received, 0);
  return Math.round((weekend / total) * 100);
}

function comparisonChart(
  id: ComparisonWidgetId,
  entries: readonly ComparisonEntry[],
): { title: string; series: { name: string; values: number[] }[] } | null {
  switch (id) {
    case 'compare.reels':
      return {
        title: 'Reels по друзьям',
        series: [
          {
            name: 'Вы отправили',
            values: entries.map((entry) => entry.dashboard.totals.sent),
          },
          {
            name: 'Друг отправил',
            values: entries.map((entry) => entry.dashboard.totals.received),
          },
        ],
      };
    case 'compare.reactions':
      return {
        title: 'Отклик на ваши Reels',
        series: [
          {
            name: 'Отклик, %',
            values: entries.map((entry) =>
              percent(entry.dashboard.totals.reaction_rate),
            ),
          },
        ],
      };
    case 'compare.incoming':
      return {
        title: 'Отклик на входящие',
        series: [
          {
            name: 'Отклик, %',
            values: entries.map((entry) =>
              percent(entry.dashboard.totals.reaction_rate_incoming),
            ),
          },
        ],
      };
    case 'compare.avg':
      return {
        title: 'Среднее в активный день',
        series: [
          {
            name: 'Reels в день',
            values: entries.map(
              (entry) => entry.dashboard.totals.avg_per_active_day ?? 0,
            ),
          },
        ],
      };
    case 'compare.peak':
      return {
        title: 'Пиковый день',
        series: [
          {
            name: 'Reels за день',
            values: entries.map(
              (entry) => entry.dashboard.peak_day?.total ?? 0,
            ),
          },
        ],
      };
    case 'compare.weekend':
      return {
        title: 'Доля выходных',
        series: [
          {
            name: 'Выходные, %',
            values: entries.map(weekendShare),
          },
        ],
      };
    case 'compare.texts':
      return {
        title: 'Текстовые сообщения',
        series: [
          {
            name: 'Текстов',
            values: entries.map((entry) => entry.dashboard.text_messages),
          },
        ],
      };
    case 'compare.records':
      return {
        title: 'Записей в разговоре',
        series: [
          {
            name: 'Записей',
            values: entries.map((entry) => entry.dashboard.records),
          },
        ],
      };
    default:
      return null;
  }
}

export function ComparisonGrid({
  entries,
  profiles,
  widgets,
  loading,
  granularity,
}: ComparisonGridProps) {
  if (loading) return <Spinner size="small" label="Считаем сравнение" />;
  if (entries.length < 2)
    return (
      <p className="empty-note">
        Выберите минимум два разговора, чтобы сравнить их.
      </p>
    );
  if (widgets.length === 0)
    return (
      <p className="empty-note">
        Все сравнительные графики скрыты в настройках.
      </p>
    );

  const buckets = [
    ...new Set(
      entries.flatMap((entry) =>
        entry.dashboard.activity.map((item) => item.bucket),
      ),
    ),
  ].sort();

  return (
    <div className="dashboard-grid comparison-grid">
      {sortComparisonWidgets(widgets).map((id) => {
        if (id === 'compare.similarity') {
          return (
            <Suspense key={id} fallback={<Spinner size="tiny" />}>
              <ComparisonTopicRadar entries={entries} profiles={profiles} />
            </Suspense>
          );
        }

        if (id === 'compare.table') {
          return (
            <section className="chart-block wide" key={id}>
              <h2>Сводка</h2>
              <PagedDataTable
                rows={[...entries]}
                rowKey={(entry) => entry.id}
                caption="Сравнение разговоров"
                columns={[
                  {
                    key: 'name',
                    label: 'Друг',
                    render: (entry) => entry.name,
                  },
                  {
                    key: 'reels',
                    label: 'Reels',
                    numeric: true,
                    render: (entry) => entry.dashboard.totals.total,
                  },
                  {
                    key: 'sent',
                    label: 'Отправлено',
                    numeric: true,
                    render: (entry) => entry.dashboard.totals.sent,
                  },
                  {
                    key: 'received',
                    label: 'Получено',
                    numeric: true,
                    render: (entry) => entry.dashboard.totals.received,
                  },
                  {
                    key: 'rate',
                    label: 'Отклик',
                    numeric: true,
                    render: (entry) =>
                      entry.dashboard.totals.reaction_rate === null
                        ? '—'
                        : `${Math.round(
                            entry.dashboard.totals.reaction_rate * 100,
                          )}%`,
                  },
                  {
                    key: 'incoming',
                    label: 'Входящие',
                    numeric: true,
                    render: (entry) =>
                      entry.dashboard.totals.reaction_rate_incoming == null
                        ? '—'
                        : `${percent(
                            entry.dashboard.totals.reaction_rate_incoming,
                          )}%`,
                  },
                  {
                    key: 'active',
                    label: 'Активных дней',
                    numeric: true,
                    render: (entry) =>
                      entry.dashboard.totals.active_days ?? '—',
                  },
                  {
                    key: 'peak',
                    label: 'Пик дня',
                    numeric: true,
                    render: (entry) => entry.dashboard.peak_day?.total ?? '—',
                  },
                  {
                    key: 'records',
                    label: 'Записей',
                    numeric: true,
                    render: (entry) => entry.dashboard.records,
                  },
                  {
                    key: 'coverage',
                    label: 'История',
                    render: (entry) =>
                      `${formatDate(entry.dashboard.coverage.first_ms)} — ${formatDate(
                        entry.dashboard.coverage.last_ms,
                      )}`,
                  },
                ]}
              />
            </section>
          );
        }

        if (id === 'compare.timeline') {
          return (
            <section className="chart-block wide" key={id}>
              <h2>Динамика общения</h2>
              <Suspense fallback={<Spinner size="tiny" />}>
                <ActivityChart
                  title="Динамика общения"
                  labels={buckets.map((bucket) =>
                    bucketLabel(bucket, granularity),
                  )}
                  series={entries.map((entry) => ({
                    name: entry.name,
                    values: buckets.map((bucket) => {
                      const activity = entry.dashboard.activity.find(
                        (item) => item.bucket === bucket,
                      );
                      return activity ? activity.sent + activity.received : 0;
                    }),
                  }))}
                  type="line"
                />
              </Suspense>
            </section>
          );
        }

        const chart = comparisonChart(id, entries);
        if (!chart) return null;
        return (
          <section className="chart-block" key={id}>
            <h2>{chart.title}</h2>
            <Suspense fallback={<Spinner size="tiny" />}>
              <ActivityChart
                title={chart.title}
                labels={entries.map((entry) => entry.name)}
                series={chart.series}
                type="bar"
              />
            </Suspense>
          </section>
        );
      })}
    </div>
  );
}
