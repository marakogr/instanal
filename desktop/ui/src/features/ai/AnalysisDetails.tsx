import type { AnalysisRecord, ExportFormat } from '../../data/native';
import { useI18n } from '../../i18n';
import { AnalysisMeta } from './AnalysisMeta';
import { isExporting, type ExportState } from './analysis-format';
import { MarkdownLite } from './MarkdownLite';

interface AnalysisDetailsProps {
  record: AnalysisRecord;
  exporting: ExportState;
  onBack: () => void;
  onDownload: (id: number, format: ExportFormat) => void;
  onRemove: (id: number) => void;
}

export function AnalysisDetails({
  record,
  exporting,
  onBack,
  onDownload,
  onRemove,
}: AnalysisDetailsProps) {
  const { t } = useI18n();
  return (
    <div className="analysis-view">
      <div className="analysis-view__bar">
        <button className="ui-button" onClick={onBack}>
          ← {t('analysis.back')}
        </button>
        <div className="analysis-actions">
          <button
            className="ui-button"
            disabled={exporting !== null}
            onClick={() => onDownload(record.id, 'docx')}
          >
            {isExporting(exporting, record.id, 'docx')
              ? t('analysis.saving')
              : 'Word'}
          </button>
          <button
            className="ui-button"
            disabled={exporting !== null}
            onClick={() => onDownload(record.id, 'pdf')}
          >
            {isExporting(exporting, record.id, 'pdf')
              ? t('analysis.saving')
              : 'PDF'}
          </button>
          <button
            className="ui-button ui-button--danger"
            onClick={() => onRemove(record.id)}
          >
            {t('analysis.delete')}
          </button>
        </div>
      </div>
      <AnalysisMeta
        createdAt={record.created_at}
        mode={record.mode}
        provider={record.provider}
        model={record.model}
        period={record.period}
        granularity={record.granularity}
      />
      <MarkdownLite text={record.body} />
    </div>
  );
}
