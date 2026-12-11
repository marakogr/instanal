import type { Granularity, Period } from './native';

function periodName(value: string): string | null {
  switch (value) {
    case 'all':
      return 'весь период';
    case 'last3':
      return 'последние 3 месяца';
    case 'month':
      return 'месяц';
    case 'year':
      return 'год';
    case 'custom':
      return 'свой период';
    default:
      return null;
  }
}

export function periodLabel(period: Period): string {
  if (typeof period === 'string') {
    return periodName(period) ?? period;
  }
  return `${period.custom.from} — ${period.custom.through}`;
}

export function periodLabelFromStored(raw: string): string {
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value === 'string') return periodName(value) ?? raw;
    if (value && typeof value === 'object' && 'custom' in value) {
      return periodLabel(value as Period);
    }
  } catch {
    // Fall back to the stored string.
  }
  return raw;
}

export function granularityLabel(granularity: Granularity): string {
  switch (granularity) {
    case 'day':
      return 'день';
    case 'week':
      return 'неделя';
    case 'month':
      return 'месяц';
  }
}

export function granularityLabelFromStored(raw: string): string {
  if (!raw) return '';
  try {
    const value = JSON.parse(raw) as Granularity;
    return granularityLabel(value);
  } catch {
    return '';
  }
}
