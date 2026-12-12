import { lazy, memo, Suspense } from 'react';
import { Spinner } from '@fluentui/react-components';
import type { DashboardData, Granularity } from '../../data/native';
import { sortWidgets, type WidgetId } from './catalog';
import { buildWidgetModels } from './model';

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

  if (data.totals.total === 0) {
    return (
      <p className="empty-note">
        За выбранный период Reels не найдены. Записей всего:{' '}
        {data.records.toLocaleString('ru-RU')}.
      </p>
    );
  }

  const models = new Map(
    buildWidgetModels({ friendName, data, granularity, isGroup }).map(
      (model) => [model.id, model],
    ),
  );

  return (
    <div className="dashboard-grid">
      {sortWidgets(widgets).map((id) => {
        const model = models.get(id);
        if (!model) return null;

        if (model.kind === 'stat') {
          return (
            <div className="stat-block" key={id}>
              <span className="stat-caption">{model.caption}</span>
              <strong className="stat-value">{model.value}</strong>
            </div>
          );
        }

        if (model.kind === 'pie') {
          if (model.data.every((point) => point.value === 0))
            return (
              <section className="chart-block pie-block" key={id}>
                <h2>{model.title}</h2>
                <p className="empty-note">Нет данных за выбранный период.</p>
              </section>
            );
          return (
            <section className="chart-block pie-block" key={id}>
              <h2>{model.title}</h2>
              <Suspense fallback={<Spinner size="tiny" />}>
                <SharePie
                  title={model.title}
                  data={model.data}
                  unit={model.unit}
                  nameLabel={model.nameLabel}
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
              <h2>{model.title}</h2>
              <p className="empty-note">Нет данных за выбранный период.</p>
            </section>
          );
        return (
          <section
            className={`chart-block${model.wide ? ' wide' : ''}`}
            key={id}
          >
            <h2>{model.title}</h2>
            <Suspense fallback={<Spinner size="tiny" />}>
              <ActivityChart
                title={model.title}
                labels={model.labels}
                series={model.series}
                type={model.type}
              />
            </Suspense>
          </section>
        );
      })}
    </div>
  );
});
