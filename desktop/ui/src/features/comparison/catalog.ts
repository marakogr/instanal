export const comparisonCatalog = [
  { id: 'compare.reels', title: 'Reels по друзьям', kind: 'chart' },
  {
    id: 'compare.similarity',
    title: 'Похожесть друзей по темам Reels',
    kind: 'chart',
  },
  { id: 'compare.reactions', title: 'Отклик на ваши Reels', kind: 'chart' },
  { id: 'compare.incoming', title: 'Отклик на входящие', kind: 'chart' },
  { id: 'compare.avg', title: 'Среднее в активный день', kind: 'chart' },
  { id: 'compare.peak', title: 'Пиковый день', kind: 'chart' },
  { id: 'compare.weekend', title: 'Доля выходных', kind: 'chart' },
  { id: 'compare.texts', title: 'Текстовые сообщения', kind: 'chart' },
  { id: 'compare.timeline', title: 'Динамика общения', kind: 'chart' },
  { id: 'compare.records', title: 'Записей в разговоре', kind: 'chart' },
  { id: 'compare.table', title: 'Сводка', kind: 'table' },
] as const;

export type ComparisonWidgetId = (typeof comparisonCatalog)[number]['id'];
export const defaultComparisonWidgets: readonly ComparisonWidgetId[] =
  comparisonCatalog.map((widget) => widget.id);

export function isComparisonWidgetId(
  value: unknown,
): value is ComparisonWidgetId {
  return comparisonCatalog.some((widget) => widget.id === value);
}

const order = new Map(
  comparisonCatalog.map((widget, index) => [widget.id, index]),
);

export function sortComparisonWidgets(
  widgets: readonly ComparisonWidgetId[],
): ComparisonWidgetId[] {
  return [...widgets].sort(
    (left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0),
  );
}
