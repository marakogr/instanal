import {
  native,
  type ComparisonEntry,
  type ComparisonReelProfile,
  type Period,
  type ReelDashboard,
} from '../../data/native';
import {
  todayInZone,
  zonedDayEndMs,
  zonedDayStartMs,
  zonedParts,
} from '../reels/labels';

// Safely below Number.MAX_SAFE_INTEGER and far beyond any plausible message
// timestamp, used where the core leaves the period upper bound open.
export const COMPARISON_MAX_TIME_MS = 8_000_000_000_000_000;

export interface ComparisonBoundsEntry {
  dashboard: { coverage: { last_ms: number | null } };
}

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parseDateKey(raw: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export interface ReelBounds {
  from_ms: number;
  to_ms: number;
}

function dayStart(timezone: string, date: DateParts): number {
  return zonedDayStartMs(timezone, date.year, date.month, date.day);
}

function dayEnd(timezone: string, date: DateParts): number {
  return zonedDayEndMs(timezone, date.year, date.month, date.day);
}

/**
 * Local-day bounds matching `Store::reel_bounds_for_period` in the core, so
 * the comparison radar reads the same Reels slice as the per-chat screens.
 */
export function comparisonReelBounds(
  entry: ComparisonBoundsEntry,
  period: Period,
  timezone: string,
): ReelBounds | null {
  if (period === 'all') {
    return { from_ms: 0, to_ms: COMPARISON_MAX_TIME_MS };
  }
  if (period === 'month') {
    const today = todayInZone(timezone);
    return {
      from_ms: zonedDayStartMs(timezone, today.year, today.month, 1),
      to_ms: zonedDayEndMs(timezone, today.year, today.month, today.day),
    };
  }
  if (period === 'year') {
    const today = todayInZone(timezone);
    return {
      from_ms: zonedDayStartMs(timezone, today.year, 1, 1),
      to_ms: zonedDayEndMs(timezone, today.year, today.month, today.day),
    };
  }
  if (period === 'last3') {
    const latest = entry.dashboard.coverage.last_ms;
    if (latest === null) return { from_ms: 0, to_ms: COMPARISON_MAX_TIME_MS };
    const parts = zonedParts(latest, timezone);
    const monthIndex = parts.year * 12 + (parts.month - 1) - 2;
    const year = Math.floor(monthIndex / 12);
    const month = (((monthIndex % 12) + 12) % 12) + 1;
    return {
      from_ms: zonedDayStartMs(timezone, year, month, 1),
      to_ms: COMPARISON_MAX_TIME_MS,
    };
  }
  const from = parseDateKey(period.custom.from);
  const through = parseDateKey(period.custom.through);
  if (!from || !through) return null;
  const fromMs = dayStart(timezone, from);
  const toMs = dayEnd(timezone, through);
  if (fromMs > toMs) return null;
  return { from_ms: fromMs, to_ms: toMs };
}

function profileFromDashboard(
  entry: ComparisonEntry,
  dashboard: ReelDashboard,
): ComparisonReelProfile {
  return {
    conversation_id: entry.id,
    topics: dashboard.topic_share,
    with_topic: dashboard.insights.with_topic,
    total: dashboard.insights.total,
  };
}

export async function loadComparisonReelProfiles(
  entries: readonly ComparisonEntry[],
  period: Period,
  timezone: string,
): Promise<ComparisonReelProfile[]> {
  return Promise.all(
    entries.map(async (entry) => {
      const bounds = comparisonReelBounds(entry, period, timezone);
      if (!bounds) throw new Error('invalid_period');
      const dashboard = await native.reelDashboard(
        entry.id,
        bounds.from_ms,
        bounds.to_ms,
        timezone,
      );
      return profileFromDashboard(entry, dashboard);
    }),
  );
}
