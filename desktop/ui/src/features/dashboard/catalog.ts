export const widgetCatalog = [
  { id: 'reels.total', title: 'Всего Reels', kind: 'stat' },
  { id: 'reels.received', title: 'Получено Reels', kind: 'stat' },
  { id: 'messages.total', title: 'Записей в разговоре', kind: 'stat' },
  { id: 'reels.reaction_rate', title: 'Отклик на ваши Reels', kind: 'stat' },
  { id: 'reactions.incoming', title: 'Отклик на входящие', kind: 'stat' },
  { id: 'reels.peak_day', title: 'Пиковый день', kind: 'stat' },
  { id: 'reels.active_days', title: 'Активные дни', kind: 'stat' },
  { id: 'reels.avg_day', title: 'Среднее в активный день', kind: 'stat' },
  { id: 'reels.share', title: 'Кто отправляет Reels', kind: 'pie' },
  { id: 'reactions.share', title: 'Реакции: вы и друг', kind: 'pie' },
  { id: 'reactions.types.me', title: 'Ваши реакции по типам', kind: 'pie' },
  {
    id: 'reactions.types.friend',
    title: 'Реакции собеседника по типам',
    kind: 'pie',
  },
  { id: 'reels.timeline', title: 'Динамика Reels', kind: 'chart' },
  { id: 'reels.sending_balance', title: 'Баланс отправок', kind: 'chart' },
  { id: 'reactions.timeline', title: 'Реакции по месяцам', kind: 'chart' },
  { id: 'rhythm.weekdays', title: 'Активность по дням недели', kind: 'chart' },
  { id: 'rhythm.hours', title: 'Активность по часам', kind: 'chart' },
] as const;

export type WidgetId = (typeof widgetCatalog)[number]['id'];
export const defaultWidgets: readonly WidgetId[] = widgetCatalog.map(
  (widget) => widget.id,
);
export const introducedWidgets: readonly WidgetId[] = [
  'reactions.incoming',
  'reels.peak_day',
  'reels.active_days',
  'reels.avg_day',
  'rhythm.weekdays',
  'rhythm.hours',
];

export function isWidgetId(value: unknown): value is WidgetId {
  return widgetCatalog.some((widget) => widget.id === value);
}

const order = new Map(widgetCatalog.map((widget, index) => [widget.id, index]));

export function sortWidgets(widgets: readonly WidgetId[]): WidgetId[] {
  return [...widgets].sort(
    (left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0),
  );
}
