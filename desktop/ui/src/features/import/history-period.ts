import type { BrowserChat, HistorySelection } from '../../data/native';

export type PeriodPreset = 'month' | 'year' | 'all' | 'custom';

export function dateInput(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function presetDates(
  preset: Exclude<PeriodPreset, 'custom'>,
  now = new Date(),
): { from: string; through: string } {
  let from = '1970-01-01';
  if (preset === 'month')
    from = dateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  if (preset === 'year') from = `${now.getFullYear()}-01-01`;
  return { from, through: dateInput(now) };
}

function localDay(raw: string): Date | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!parts) return null;
  const date = new Date(
    Number(parts[1]),
    Number(parts[2]) - 1,
    Number(parts[3]),
  );
  return dateInput(date) === raw ? date : null;
}

export function historySelection(
  targets: BrowserChat[],
  from: string,
  through: string,
): HistorySelection | null {
  const first = localDay(from);
  const last = localDay(through);
  if (targets.length !== 1 || !first || !last || first > last) return null;
  last.setDate(last.getDate() + 1); // Local calendar days, including DST transitions.
  const fromMs = Math.max(0, first.getTime());
  const untilMs = last.getTime();
  if (fromMs >= untilMs) return null;
  return { targets, from_ms: fromMs, until_ms: untilMs };
}

export function readableDate(value: number): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(value);
}
