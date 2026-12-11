import { useEffect, useState } from 'react';
import {
  isDesktop,
  native,
  type AnalysisRecord,
  type AnalysisSummary,
} from '../../data/native';
import { useI18n } from '../../i18n';
import { AiLoading } from './AiLoading';
import { MarkdownLite } from './MarkdownLite';
import { aiErrorText } from './errors';

interface AnalyzeTabProps {
  kind: 'conversation' | 'comparison';
  conversationId?: string;
  runToken: number;
  run: () => Promise<AnalysisRecord>;
}

function periodLabel(raw: string): string {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'string') {
      if (value === 'all') return 'Всё время';
      if (value === 'month') return 'Месяц';
      if (value === 'year') return 'Год';
      if (value === 'last3') return 'Последние 3 месяца';
      if (value === 'custom') return 'Свой период';
    }
    if (value && typeof value === 'object' && 'custom' in value) {
      const custom = (value as { custom: { from: string; through: string } })
        .custom;
      return `${custom.from} — ${custom.through}`;
    }
  } catch {
    // Fall back to the stored string below.
  }
  return raw;
}

function granularityLabel(raw: string): string {
  if (raw.includes('day')) return 'день';
  if (raw.includes('week')) return 'неделя';
  if (raw.includes('month')) return 'месяц';
  return '';
}

function formatDate(value: number): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function AnalyzeTab({
  kind,
  conversationId,
  runToken,
  run,
}: AnalyzeTabProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<AnalysisSummary[]>([]);
  const [selected, setSelected] = useState<AnalysisRecord | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    if (!isDesktop()) return;
    try {
      const list = await native.listAnalyses(
        kind === 'conversation' ? conversationId ?? null : null,
        kind,
      );
      setItems(list);
    } catch {
      setError('Не удалось прочитать историю анализов.');
    }
  }

  useEffect(() => {
    setSelected(null);
    setError(null);
    void refresh();
    // The list is scoped by kind and conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, conversationId]);

  useEffect(() => {
    if (!runToken || !isDesktop()) return;
    let cancelled = false;
    setRunning(true);
    setError(null);
    run()
      .then(async (record) => {
        if (cancelled) return;
        setSelected(record);
        await refresh();
      })
      .catch((reason) => {
        if (!cancelled) setError(aiErrorText(reason));
      })
      .finally(() => {
        if (!cancelled) setRunning(false);
      });
    return () => {
      cancelled = true;
    };
    // A new run is requested by incrementing runToken.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runToken]);

  async function open(id: number) {
    try {
      setError(null);
      setSelected(await native.getAnalysis(id));
    } catch {
      setError('Не удалось открыть анализ.');
    }
  }

  async function remove(id: number) {
    try {
      await native.deleteAnalysis(id);
      if (selected?.id === id) setSelected(null);
      await refresh();
    } catch {
      setError('Не удалось удалить анализ.');
    }
  }

  if (!isDesktop())
    return (
      <p className="empty-note">
        Анализ и его история доступны в установленном приложении.
      </p>
    );

  if (running)
    return (
      <section className="analysis-running">
        <AiLoading />
        <p className="history-note">{t('ai.note')}</p>
      </section>
    );

  if (selected)
    return (
      <section className="analysis-view">
        <div className="analysis-view__bar">
          <button className="ui-button" onClick={() => setSelected(null)}>
            ← {t('analysis.back')}
          </button>
          <button
            className="ui-button"
            onClick={() => void remove(selected.id)}
          >
            {t('analysis.delete')}
          </button>
        </div>
        <p className="ai-meta">
          {formatDate(selected.created_at)} · {selected.provider} ·{' '}
          {selected.model} · {periodLabel(selected.period)}
          {granularityLabel(selected.granularity)
            ? ` · ${granularityLabel(selected.granularity)}`
            : ''}
        </p>
        <MarkdownLite text={selected.body} />
      </section>
    );

  return (
    <section className="analysis-list">
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {items.length === 0 ? (
        <p className="empty-note">{t('analysis.empty')}</p>
      ) : (
        <table className="analysis-table">
          <caption>{t('analysis.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('analysis.date')}</th>
              <th scope="col">{t('analysis.provider')}</th>
              <th scope="col">{t('analysis.period')}</th>
              <th scope="col" className="numeric">
                {t('analysis.size')}
              </th>
              <th scope="col">
                <span className="sr-only">{t('nav.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td className="nowrap">
                  <button
                    className="analysis-open"
                    onClick={() => void open(item.id)}
                  >
                    {formatDate(item.created_at)}
                  </button>
                </td>
                <td>
                  {item.provider} · {item.model}
                </td>
                <td>
                  {periodLabel(item.period)}
                  {granularityLabel(item.granularity)
                    ? ` · ${granularityLabel(item.granularity)}`
                    : ''}
                </td>
                <td className="numeric">{item.characters}</td>
                <td>
                  <button
                    className="history-link"
                    onClick={() => void remove(item.id)}
                  >
                    {t('analysis.delete')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
