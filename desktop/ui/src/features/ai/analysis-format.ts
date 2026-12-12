import type { ExportFormat } from '../../data/native';

export type ExportState = { id: number; format: ExportFormat } | null;

export function modeLabel(mode: string, locale = 'ru'): string {
  if (locale === 'ru') return mode === 'brief' ? 'кратко' : 'подробно';
  return mode === 'brief' ? 'brief' : 'detailed';
}

export function formatDate(value: number, locale = 'ru-RU'): string {
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function isExporting(
  state: ExportState,
  id: number,
  format: ExportFormat,
): boolean {
  return state?.id === id && state.format === format;
}
