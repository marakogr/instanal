import type { MessageKey } from '../../i18n/messages';
import { useI18n } from '../../i18n';
import { formatDate, modeLabel } from './analysis-format';

interface AnalysisMetaProps {
  createdAt: number;
  mode: string;
  provider: string;
  model: string;
  period: string;
  granularity: string;
}

function periodText(raw: string, t: (key: MessageKey) => string): string {
  try {
    const value = JSON.parse(raw) as unknown;
    if (value === 'all') return t('period.all');
    if (value === 'year') return t('period.year');
    if (value === 'month') return t('period.month');
    if (value === 'last3') return t('period.last3');
    if (value && typeof value === 'object' && 'custom' in value) {
      const custom = (value as { custom: { from: string; through: string } })
        .custom;
      return `${custom.from} — ${custom.through}`;
    }
  } catch {
    // Fall through to the stored value.
  }
  return raw;
}

function granularityText(raw: string, t: (key: MessageKey) => string): string {
  try {
    const value = JSON.parse(raw) as unknown;
    if (value === 'day') return t('granularity.day');
    if (value === 'week') return t('granularity.week');
    if (value === 'month') return t('granularity.month');
  } catch {
    // Ignore malformed stored values.
  }
  return '';
}

export function AnalysisMeta({
  createdAt,
  mode,
  provider,
  model,
  period,
  granularity,
}: AnalysisMetaProps) {
  const { t, locale } = useI18n();
  const granularityValue = granularityText(granularity, t);
  return (
    <p className="ai-meta">
      {formatDate(createdAt, locale)} · {modeLabel(mode, locale)} · {provider} ·{' '}
      {model} · {periodText(period, t)}
      {granularityValue ? ` · ${granularityValue}` : ''}
    </p>
  );
}
