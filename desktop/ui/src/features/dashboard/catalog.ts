export const widgetCatalog = [
  { id: 'reels.total', title: 'Всего Reels', kind: 'stat' },
  { id: 'reels.received', title: 'Получено Reels', kind: 'stat' },
  { id: 'messages.total', title: 'Записей в разговоре', kind: 'stat' },
  { id: 'reels.reaction_rate', title: 'Отклик на ваши Reels', kind: 'stat' },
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
] as const;

export type WidgetId = (typeof widgetCatalog)[number]['id'];
export const defaultWidgets: readonly WidgetId[] = widgetCatalog.map(
  (widget) => widget.id,
);

export function isWidgetId(value: unknown): value is WidgetId {
  return widgetCatalog.some((widget) => widget.id === value);
}

const order = new Map(widgetCatalog.map((widget, index) => [widget.id, index]));

export function sortWidgets(widgets: readonly WidgetId[]): WidgetId[] {
  return [...widgets].sort(
    (left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0),
  );
}
