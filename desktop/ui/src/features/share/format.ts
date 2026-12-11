export const RU_MONTHS = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatNumber(value: number): string {
  return value.toLocaleString('ru-RU');
}

export function formatPercent(value: number | null | undefined): string {
  if (value == null) return '—';
  return `${Math.round(value * 100)}%`;
}

export { formatDay } from '../../data/date';

export function formatMonth(value: string | undefined): string | null {
  if (!value) return null;
  const [year, month] = value.split('-').map(Number);
  if (!year || !month) return value;
  return `${RU_MONTHS[month - 1] ?? month} ${year}`;
}
