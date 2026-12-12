import { Sparkle24Regular } from '@fluentui/react-icons';
import type { AnalysisMode } from '../../data/native';
import { useI18n } from '../../i18n';

interface AnalysisToolbarProps {
  mode: AnalysisMode;
  running: boolean;
  onModeChange: (mode: AnalysisMode) => void;
  onGenerate: () => void;
}

const MODES: {
  id: AnalysisMode;
  key: 'analysis.mode.brief' | 'analysis.mode.detailed';
}[] = [
  { id: 'brief', key: 'analysis.mode.brief' },
  { id: 'detailed', key: 'analysis.mode.detailed' },
];

export function AnalysisToolbar({
  mode,
  running,
  onModeChange,
  onGenerate,
}: AnalysisToolbarProps) {
  const { t } = useI18n();
  return (
    <div className="analysis-toolbar">
      <div className="analysis-modes" role="group" aria-label="Режим анализа">
        {MODES.map((item) => (
          <button
            key={item.id}
            className={`analysis-mode ${mode === item.id ? 'is-active' : ''}`}
            disabled={running}
            onClick={() => onModeChange(item.id)}
          >
            {t(item.key)}
          </button>
        ))}
      </div>
      <button
        className="ui-button ui-button--primary ui-button--icon"
        title={t('ai.analyze')}
        aria-label={t('ai.analyze')}
        aria-busy={running}
        disabled={running}
        onClick={onGenerate}
      >
        <Sparkle24Regular aria-hidden="true" />
      </button>
    </div>
  );
}
