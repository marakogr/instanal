import {
  granularityLabelFromStored,
  periodLabelFromStored,
} from '../../data/period';
import { formatDate, modeLabel } from './analysis-format';

interface AnalysisMetaProps {
  createdAt: number;
  mode: string;
  provider: string;
  model: string;
  period: string;
  granularity: string;
}

export function AnalysisMeta({
  createdAt,
  mode,
  provider,
  model,
  period,
  granularity,
}: AnalysisMetaProps) {
  const granularityText = granularityLabelFromStored(granularity);
  return (
    <p className="ai-meta">
      {formatDate(createdAt)} · {modeLabel(mode)} · {provider} · {model} ·{' '}
      {periodLabelFromStored(period)}
      {granularityText ? ` · ${granularityText}` : ''}
    </p>
  );
}
