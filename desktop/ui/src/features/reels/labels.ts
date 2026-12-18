import type {
  ReelShareCount,
  ReelTopicResponse,
} from '../../data/native';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface DonutPart {
  key: string;
  label: string;
  topic: string;
  count: number;
  isRest: boolean;
}

export interface TrendSeries {
  topic: string;
  total: number;
  values: number[];
}

export interface TrendBucket {
  topic: string;
  bucket: string;
  reels_count: number;
}

export interface ResponseRow {
  topic: string;
  totalReels: number;
  you: { reels: number; withReaction: number; withReply: number };
  friend: { reels: number; withReaction: number; withReply: number };
}

export function humanizeTopic(raw: string): string {
  const spaced = raw.replace(/_/g, ' ').trim();
  if (!spaced) return raw;
  const [first, ...rest] = Array.from(spaced);
  return `${(first ?? '').toUpperCase()}${rest.join('')}`;
}

export function confidenceLevel(confidence: number | null): ConfidenceLevel | null {
  if (confidence === null) return null;
  if (confidence >= 0.8) return 'high';
  if (confidence >= 0.5) return 'medium';
  return 'low';
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
}

function zonedDateTimeParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
}

export function zonedParts(ms: number, timeZone: string): ZonedDateParts {
  const parts = zonedDateTimeParts(ms, timeZone);
  return { year: parts.year, month: parts.month, day: parts.day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** UTC timestamp of a wall-clock date/time in an explicit IANA time zone. */
export function zonedToUtcMs(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = zonedDateTimeParts(guess, timeZone);
    const actual = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const diff = target - actual;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function zonedDayStartMs(
  timeZone: string,
  year: number,
  month: number,
  day: number,
): number {
  return zonedToUtcMs(timeZone, year, month, day);
}

export function zonedDayEndMs(
  timeZone: string,
  year: number,
  month: number,
  day: number,
): number {
  return zonedToUtcMs(timeZone, year, month, day + 1) - 1;
}

export function todayInZone(timeZone: string, now = Date.now()): ZonedDateParts {
  return zonedParts(now, timeZone);
}

export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function monthsBetween(
  fromMs: number,
  toMs: number,
  timeZone: string,
): string[] {
  const from = zonedParts(fromMs, timeZone);
  const to = zonedParts(toMs, timeZone);
  const start = from.year * 12 + (from.month - 1);
  const end = to.year * 12 + (to.month - 1);
  const months: string[] = [];
  for (let index = start; index <= end && months.length < 240; index += 1) {
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    months.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return months;
}

export function partialMonths(
  fromMs: number,
  toMs: number,
  timeZone: string,
): Set<string> {
  const months = new Set<string>();
  const from = zonedParts(fromMs, timeZone);
  const to = zonedParts(toMs, timeZone);
  const fromMonthStart = zonedDayStartMs(timeZone, from.year, from.month, 1);
  const toMonthEnd = zonedDayEndMs(
    timeZone,
    to.year,
    to.month,
    daysInMonth(to.year, to.month),
  );
  if (fromMs > fromMonthStart) {
    months.add(`${from.year}-${String(from.month).padStart(2, '0')}`);
  }
  if (toMs < toMonthEnd) {
    months.add(`${to.year}-${String(to.month).padStart(2, '0')}`);
  }
  return months;
}

export function formatPeriodRange(
  fromMs: number,
  toMs: number,
  locale: string,
  timeZone?: string,
): string {
  const from = new Date(fromMs);
  const to = new Date(toMs);
  const zoneOption = timeZone ? { timeZone } : {};
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', ...zoneOption });
  const month = new Intl.DateTimeFormat(locale, { month: 'short', ...zoneOption });
  const year = new Intl.DateTimeFormat(locale, { year: 'numeric', ...zoneOption });
  const fromParts = timeZone ? zonedParts(fromMs, timeZone) : null;
  const toParts = timeZone ? zonedParts(toMs, timeZone) : null;
  const sameYear = fromParts
    ? fromParts.year === toParts?.year
    : from.getFullYear() === to.getFullYear();
  const sameMonth =
    sameYear &&
    (fromParts
      ? fromParts.month === toParts?.month
      : from.getMonth() === to.getMonth());
  if (sameMonth) {
    return `${day.format(from)}–${day.format(to)} ${month.format(from)} ${year.format(from)}`;
  }
  if (sameYear) {
    return `${day.format(from)} ${month.format(from)} – ${day.format(to)} ${month.format(to)} ${year.format(from)}`;
  }
  return `${day.format(from)} ${month.format(from)} ${year.format(from)} – ${day.format(to)} ${month.format(to)} ${year.format(to)}`;
}

function dateKeyFromUtc(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function mondayParts(parts: ZonedDateParts): ZonedDateParts {
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const offset = (utc.getUTCDay() + 6) % 7;
  utc.setUTCDate(utc.getUTCDate() - offset);
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
  };
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function parseDateKey(key: string): ZonedDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function weeksBetween(
  fromMs: number,
  toMs: number,
  timeZone: string,
): string[] {
  const from = mondayParts(zonedParts(fromMs, timeZone));
  const toParts = zonedParts(toMs, timeZone);
  let cursor = new Date(Date.UTC(from.year, from.month - 1, from.day));
  const end = new Date(Date.UTC(toParts.year, toParts.month - 1, toParts.day));
  const weeks: string[] = [];
  while (cursor <= end && weeks.length < 200) {
    weeks.push(dateKeyFromUtc(cursor));
    cursor = addUtcDays(cursor, 7);
  }
  return weeks;
}

export function partialWeeks(
  fromMs: number,
  toMs: number,
  timeZone: string,
): Set<string> {
  const weeks = new Set<string>();
  const first = mondayParts(zonedParts(fromMs, timeZone));
  const last = mondayParts(zonedParts(toMs, timeZone));
  const firstStart = zonedDayStartMs(
    timeZone,
    first.year,
    first.month,
    first.day,
  );
  const lastStartDate = new Date(
    Date.UTC(last.year, last.month - 1, last.day),
  );
  const lastSunday = addUtcDays(lastStartDate, 6);
  const lastEnd = zonedDayEndMs(
    timeZone,
    lastSunday.getUTCFullYear(),
    lastSunday.getUTCMonth() + 1,
    lastSunday.getUTCDate(),
  );
  if (fromMs > firstStart) weeks.add(dateKeyFromUtc(new Date(Date.UTC(first.year, first.month - 1, first.day))));
  if (toMs < lastEnd) weeks.add(dateKeyFromUtc(new Date(Date.UTC(last.year, last.month - 1, last.day))));
  return weeks;
}

export function formatWeek(
  week: string,
  locale: string,
  timeZone: string,
): string {
  const start = parseDateKey(week);
  if (!start) return week;
  const endDate = addUtcDays(new Date(Date.UTC(start.year, start.month - 1, start.day)), 6);
  const fromMs = zonedDayStartMs(timeZone, start.year, start.month, start.day);
  const toMs = zonedDayEndMs(
    timeZone,
    endDate.getUTCFullYear(),
    endDate.getUTCMonth() + 1,
    endDate.getUTCDate(),
  );
  return formatPeriodRange(fromMs, toMs, locale, timeZone);
}

export function formatWeekShort(week: string, locale: string): string {
  const start = parseDateKey(week);
  if (!start) return week;
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(start.year, start.month - 1, start.day)));
}

export function formatMonth(month: string, locale: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber) return month;
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

export function buildDonutParts(shares: ReelShareCount[]): {
  parts: DonutPart[];
  total: number;
} {
  const sorted = [...shares]
    .filter((item) => item.reels_count > 0)
    .sort(
      (left, right) =>
        right.reels_count - left.reels_count ||
        left.topic.localeCompare(right.topic),
    );
  const total = sorted.reduce((sum, item) => sum + item.reels_count, 0);
  const top = sorted.slice(0, 4).map((item) => ({
    key: item.topic,
    label: humanizeTopic(item.topic),
    topic: item.topic,
    count: item.reels_count,
    isRest: false,
  }));
  const rest = sorted.slice(4);
  if (rest.length > 0) {
    top.push({
      key: '__rest',
      label: '',
      topic: rest[0]!.topic,
      count: rest.reduce((sum, item) => sum + item.reels_count, 0),
      isRest: true,
    });
  }
  return { parts: top, total };
}

export function buildTrendSeries(
  rows: TrendBucket[],
  periods: string[],
  maxTopics = 5,
): TrendSeries[] {
  const byTopic = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const values = byTopic.get(row.topic) ?? new Map<string, number>();
    values.set(row.bucket, (values.get(row.bucket) ?? 0) + row.reels_count);
    byTopic.set(row.topic, values);
  }
  const series: TrendSeries[] = Array.from(byTopic.entries()).map(
    ([topic, values]) => ({
      topic,
      total: Array.from(values.values()).reduce((sum, value) => sum + value, 0),
      values: periods.map((period) => values.get(period) ?? 0),
    }),
  );
  series.sort(
    (left, right) =>
      right.total - left.total || left.topic.localeCompare(right.topic),
  );
  return series.slice(0, maxTopics);
}

export function buildResponseRows(rows: ReelTopicResponse[]): ResponseRow[] {
  const map = new Map<string, ResponseRow>();
  for (const row of rows) {
    const current =
      map.get(row.topic) ??
      ({
        topic: row.topic,
        totalReels: 0,
        you: { reels: 0, withReaction: 0, withReply: 0 },
        friend: { reels: 0, withReaction: 0, withReply: 0 },
      } satisfies ResponseRow);
    const side = row.sender === 'you' ? current.you : current.friend;
    side.reels += row.reels_count;
    side.withReaction += row.with_reaction;
    side.withReply += row.with_reply;
    current.totalReels += row.reels_count;
    map.set(row.topic, current);
  }
  return Array.from(map.values());
}

export function responseRate(
  row: ResponseRow,
  sender: 'you' | 'friend',
  metric: 'reaction' | 'reply',
): number | null {
  const side = row[sender];
  if (side.reels === 0) return null;
  const value = metric === 'reaction' ? side.withReaction : side.withReply;
  return Math.round((value / side.reels) * 100);
}

export function averageRate(
  row: ResponseRow,
  metric: 'reaction' | 'reply',
): number | null {
  const rates = (['you', 'friend'] as const)
    .map((sender) => responseRate(row, sender, metric))
    .filter((value): value is number => value !== null);
  if (rates.length === 0) return null;
  return Math.round(rates.reduce((sum, value) => sum + value, 0) / rates.length);
}
