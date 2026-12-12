import { formatDay } from '../../data/date';
import type { DashboardData, Granularity } from '../../data/native';
import { bucketLabel } from './buckets';
import { type WidgetId, widgetCatalog } from './catalog';

export interface StatWidgetModel {
  kind: 'stat';
  id: WidgetId;
  title: string;
  value: string;
  caption: string;
}

export interface PieWidgetModel {
  kind: 'pie';
  id: WidgetId;
  title: string;
  data: { name: string; value: number }[];
  unit: string;
  nameLabel?: string;
}

export interface ChartWidgetModel {
  kind: 'chart';
  id: WidgetId;
  title: string;
  labels: string[];
  series: { name: string; values: number[] }[];
  type: 'line' | 'bar';
  wide: boolean;
}

export type WidgetModel = StatWidgetModel | PieWidgetModel | ChartWidgetModel;

export interface DashboardModelOptions {
  friendName: string;
  data: DashboardData;
  granularity: Granularity;
  isGroup?: boolean;
}

function stat(
  id: WidgetId,
  title: string,
  value: string,
  caption = '',
): StatWidgetModel {
  return { kind: 'stat', id, title, value, caption };
}

/**
 * Single source of truth for every dashboard widget.
 *
 * Both the interactive grid and the exported HTML report iterate this list, so a
 * new chart that is added to the catalog only has to be described here once and
 * automatically appears in both places.
 */
export function buildWidgetModels({
  friendName,
  data,
  granularity,
  isGroup = false,
}: DashboardModelOptions): WidgetModel[] {
  const labels = data.activity.map((item) =>
    bucketLabel(item.bucket, granularity),
  );
  const unit =
    granularity === 'day'
      ? 'дням'
      : granularity === 'week'
        ? 'неделям'
        : 'месяцам';
  const hours = data.hours ?? [];
  const weekdays = data.weekdays?.map((day) => day.sent + day.received) ?? [];
  const perDay = data.totals.avg_per_active_day;

  const models: Record<WidgetId, WidgetModel> = {
    'reels.total': stat(
      'reels.total',
      'Reels',
      data.totals.total.toLocaleString('ru-RU'),
      'за выбранный период',
    ),
    'reels.received': stat(
      'reels.received',
      'Получено Reels',
      data.totals.received.toLocaleString('ru-RU'),
      'от собеседника',
    ),
    'messages.total': stat(
      'messages.total',
      'Записей в разговоре',
      data.records.toLocaleString('ru-RU'),
      'сообщений и событий',
    ),
    'reels.reaction_rate': stat(
      'reels.reaction_rate',
      'Отклик на ваши Reels',
      data.totals.reaction_rate === null
        ? '—'
        : `${Math.round(data.totals.reaction_rate * 100)}%`,
      'реакция собеседника',
    ),
    'reactions.incoming': stat(
      'reactions.incoming',
      'Отклик на входящие',
      data.totals.reaction_rate_incoming == null
        ? '—'
        : `${Math.round(data.totals.reaction_rate_incoming * 100)}%`,
      'ваш отклик',
    ),
    'reels.peak_day': stat(
      'reels.peak_day',
      'Пиковый день',
      data.peak_day?.total.toLocaleString('ru-RU') ?? '—',
      data.peak_day
        ? `${formatDay(data.peak_day.date)} · ${data.peak_day.sent} / ${data.peak_day.received}`
        : 'нет данных',
    ),
    'reels.active_days': stat(
      'reels.active_days',
      'Активные дни',
      data.totals.active_days?.toLocaleString('ru-RU') ?? '—',
      data.totals.covered_days
        ? `из ${data.totals.covered_days.toLocaleString('ru-RU')} дней покрытия`
        : 'дней с Reels',
    ),
    'reels.avg_day': stat(
      'reels.avg_day',
      'Среднее в активный день',
      perDay == null ? '—' : perDay.toFixed(1),
      'Reels в активный день',
    ),
    'reels.share': {
      kind: 'pie',
      id: 'reels.share',
      title: 'Кто отправляет Reels',
      data: [
        { name: 'Вы', value: data.totals.sent },
        { name: friendName, value: data.totals.received },
      ],
      unit: 'Reels',
    },
    'reactions.share': {
      kind: 'pie',
      id: 'reactions.share',
      title: 'Реакции: вы и друг',
      data: [
        { name: 'Вы', value: data.totals.reactions_by_me },
        { name: friendName, value: data.totals.reactions_by_friend },
      ],
      unit: 'реакций',
    },
    'reactions.types.me': {
      kind: 'pie',
      id: 'reactions.types.me',
      title: 'Ваши реакции по типам',
      data: data.reactions_by_me_types.map((item) => ({
        name: item.emoji,
        value: item.count,
      })),
      unit: 'реакций',
      nameLabel: 'Реакция',
    },
    'reactions.types.friend': {
      kind: 'pie',
      id: 'reactions.types.friend',
      title: isGroup
        ? 'Реакции остальных участников по типам'
        : 'Реакции собеседника по типам',
      data: data.reactions_by_friend_types.map((item) => ({
        name: item.emoji,
        value: item.count,
      })),
      unit: 'реакций',
      nameLabel: 'Реакция',
    },
    'reels.timeline': {
      kind: 'chart',
      id: 'reels.timeline',
      title: 'Динамика Reels',
      labels,
      series: [
        { name: 'Вы', values: data.activity.map((item) => item.sent) },
        {
          name: friendName,
          values: data.activity.map((item) => item.received),
        },
      ],
      type: 'line',
      wide: true,
    },
    'reels.sending_balance': {
      kind: 'chart',
      id: 'reels.sending_balance',
      title: 'Баланс отправок',
      labels: ['Итого'],
      series: [
        { name: 'Вы', values: [data.totals.sent] },
        { name: friendName, values: [data.totals.received] },
      ],
      type: 'bar',
      wide: false,
    },
    'reactions.timeline': {
      kind: 'chart',
      id: 'reactions.timeline',
      title: `Реакции по ${unit}`,
      labels,
      series: [
        {
          name: 'Вы',
          values: data.activity.map((item) => item.reactions_by_me),
        },
        {
          name: friendName,
          values: data.activity.map((item) => item.reactions_by_friend),
        },
      ],
      type: 'line',
      wide: true,
    },
    'rhythm.weekdays': {
      kind: 'chart',
      id: 'rhythm.weekdays',
      title: 'Активность по дням недели',
      labels: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
      series: [{ name: 'Reels', values: weekdays }],
      type: 'bar',
      wide: false,
    },
    'rhythm.hours': {
      kind: 'chart',
      id: 'rhythm.hours',
      title: 'Активность по часам',
      labels: Array.from({ length: 24 }, (_, hour) => `${hour}:00`),
      series: [{ name: 'Reels', values: hours }],
      type: 'bar',
      wide: true,
    },
  };

  return widgetCatalog.map((widget) => models[widget.id]);
}
