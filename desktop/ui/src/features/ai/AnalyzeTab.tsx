import { useEffect, useState } from 'react';
import { confirmAction } from '../../data/confirm';
import {
  isDesktop,
  native,
  type AnalysisMode,
  type AnalysisRecord,
  type AnalysisSummary,
  type ExportFormat,
} from '../../data/native';
import { useI18n } from '../../i18n';
import { AnalysisDetails } from './AnalysisDetails';
import { AnalysisList } from './AnalysisList';
import { AnalysisToolbar } from './AnalysisToolbar';
import { AiLoading } from './AiLoading';
import { aiErrorText } from './errors';
import {
  analysisRunKey,
  consumeAnalysisRun,
  startAnalysisRun,
  useAnalysisRun,
} from './analysisRuns';
import type { ExportState } from './analysis-format';

interface AnalyzeTabProps {
  kind: 'conversation' | 'comparison';
  conversationId?: string;
  run: (mode: AnalysisMode) => Promise<AnalysisRecord>;
}

const MODE_KEY = 'instanal.analysisMode';

function initialMode(): AnalysisMode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved === 'brief' || saved === 'detailed') return saved;
  } catch {
    // The default still works when storage is unavailable.
  }
  return 'detailed';
}

export function AnalyzeTab({ kind, conversationId, run }: AnalyzeTabProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<AnalysisSummary[]>([]);
  const [selected, setSelected] = useState<AnalysisRecord | null>(null);
  const [mode, setMode] = useState<AnalysisMode>(initialMode);
  const [exporting, setExporting] = useState<ExportState>(null);
  const [error, setError] = useState<string | null>(null);
  const runKey = analysisRunKey(kind, conversationId);
  const runState = useAnalysisRun(runKey);
  const running = runState.status === 'running';

  async function refresh() {
    if (!isDesktop()) return;
    try {
      const list = await native.listAnalyses(
        kind === 'conversation' ? (conversationId ?? null) : null,
        kind,
      );
      setItems(list);
    } catch {
      setError('Не удалось прочитать сохранённые анализы.');
    }
  }

  async function generate(nextMode: AnalysisMode) {
    setError(null);
    await startAnalysisRun(runKey, nextMode, run);
    await refresh();
  }

  useEffect(() => {
    const finished = consumeAnalysisRun(runKey);
    if (!finished) return;
    if (finished.status === 'done' && finished.result) {
      setSelected(finished.result);
      void refresh();
    } else if (finished.status === 'error') {
      setError(finished.error);
    }
    // refresh is intentionally read from this render; the run key is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, runState]);

  useEffect(() => {
    setSelected(null);
    setError(null);
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, conversationId]);

  function chooseMode(next: AnalysisMode) {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Session-only choice is still usable.
    }
  }

  async function open(id: number) {
    try {
      setError(null);
      setSelected(await native.getAnalysis(id));
    } catch {
      setError('Не удалось открыть анализ.');
    }
  }

  async function download(id: number, format: ExportFormat) {
    setExporting({ id, format });
    setError(null);
    try {
      await native.exportAnalysis(id, format);
    } catch (reason) {
      setError(aiErrorText(reason));
    } finally {
      setExporting(null);
    }
  }

  async function remove(id: number) {
    if (!confirmAction('Удалить этот анализ? Действие нельзя отменить.')) {
      return;
    }
    try {
      await native.deleteAnalysis(id);
      if (selected?.id === id) setSelected(null);
      await refresh();
    } catch {
      setError('Не удалось удалить анализ.');
    }
  }

  if (!isDesktop()) {
    return (
      <p className="empty-note">
        Анализ доступен в установленном приложении и требует подключённого
        провайдера.
      </p>
    );
  }

  const displayed =
    selected ?? (runState.status === 'done' ? runState.result : null);
  const shownError =
    error ?? (runState.status === 'error' ? runState.error : null);

  return (
    <section className="analysis-panel">
      <AnalysisToolbar
        mode={mode}
        running={running}
        onModeChange={chooseMode}
        onGenerate={() => void generate(mode)}
      />
      {shownError && (
        <p className="form-error" role="alert">
          {shownError}
        </p>
      )}
      {running ? (
        <div className="analysis-running">
          <AiLoading />
          <p className="history-note">{t('ai.note')}</p>
        </div>
      ) : displayed ? (
        <AnalysisDetails
          record={displayed}
          exporting={exporting}
          onBack={() => setSelected(null)}
          onDownload={download}
          onRemove={remove}
        />
      ) : (
        <AnalysisList
          items={items}
          exporting={exporting}
          onOpen={open}
          onDownload={download}
          onRemove={remove}
        />
      )}
    </section>
  );
}
