import {
  defaultWidgets,
  introducedWidgets,
  isWidgetId,
  sortWidgets,
  type WidgetId,
} from './catalog';

export const layoutStorageKey = 'instanal.layouts.v2';
const LAYOUT_VERSION = 3;
const LEGACY_VERSION = 2;
export type FriendLayouts = Record<string, WidgetId[]>;

export function readLayouts(serialized: string | null): FriendLayouts {
  if (!serialized) return {};
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !('version' in parsed) ||
      (parsed.version !== LAYOUT_VERSION &&
        parsed.version !== LEGACY_VERSION) ||
      !('friends' in parsed) ||
      !parsed.friends ||
      typeof parsed.friends !== 'object' ||
      Array.isArray(parsed.friends)
    )
      return {};

    const layouts: FriendLayouts = {};
    for (const [friendId, widgets] of Object.entries(parsed.friends)) {
      if (!Array.isArray(widgets)) continue;
      const known = widgets.filter(isWidgetId);
      const migrated =
        parsed.version === LEGACY_VERSION
          ? [...known, ...introducedWidgets]
          : known;
      layouts[friendId] = sortWidgets([...new Set(migrated)]);
    }
    return layouts;
  } catch {
    return {};
  }
}

export function serializeLayouts(layouts: FriendLayouts): string {
  return JSON.stringify({ version: LAYOUT_VERSION, friends: layouts });
}

export function widgetsForFriend(
  layouts: FriendLayouts,
  friendId: string,
): readonly WidgetId[] {
  return sortWidgets(layouts[friendId] ?? defaultWidgets);
}
