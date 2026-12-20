import {
  defaultComparisonWidgets,
  isComparisonWidgetId,
  sortComparisonWidgets,
  type ComparisonWidgetId,
} from './catalog';

export const comparisonWidgetsKey = 'instanal.compare.widgets.v3';
export const comparisonFriendsKey = 'instanal.compare.friends.v1';

export function readComparisonWidgets(
  serialized: string | null,
): readonly ComparisonWidgetId[] {
  if (!serialized) return defaultComparisonWidgets;
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!Array.isArray(parsed)) return defaultComparisonWidgets;
    const widgets = parsed.filter(isComparisonWidgetId);
    return widgets.length > 0
      ? sortComparisonWidgets([...new Set(widgets)])
      : defaultComparisonWidgets;
  } catch {
    return defaultComparisonWidgets;
  }
}

export function readComparisonFriends(serialized: string | null): string[] {
  if (!serialized) return [];
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
  } catch {
    return [];
  }
}
