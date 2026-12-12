import type { AnalysisSummary, ExportFormat } from '../../data/native';
import {
  granularityLabelFromStored,
  periodLabelFromStored,
} from '../../data/period';
import { useI18n } from '../../i18n';
import {
  formatDate,
  isExporting,
  modeLabel,
  type ExportState,
} from './analysis-format';

interface AnalysisListProps {
  items: AnalysisSummary[];
  exporting: ExportState;
  onOpen: (id: number) => void;
  onDownload: (id: number, format: ExportFormat) => void;
  onRemove: (id: number) => void;
}

export function AnalysisList({
  items,
  exporting,
  onOpen,
  onDownload,
  onRemove,
}: AnalysisListProps) {
  const { t, locale } = useI18n();
  if (items.length === 0) {
    return (
      <div className="analysis-list">
        <p className="empty-note">{t('analysis.empty')}</p>
      </div>
    );
  }
  return (
    <div className="analysis-list">
      <table className="analysis-table">
        <caption>{t('analysis.title')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('analysis.date')}</th>
            <th scope="col">{t('analysis.mode')}</th>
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
          {items.map((item) => {
            const granularity = granularityLabelFromStored(item.granularity);
            return (
              <tr key={item.id}>
                <td className="nowrap">
                  <button
                    className="analysis-open"
                    onClick={() => onOpen(item.id)}
                  >
                    {formatDate(item.created_at, locale)}
                  </button>
                </td>
                <td>{modeLabel(item.mode, locale)}</td>
                <td>
                  {item.provider} · {item.model}
                </td>
                <td>
                  {periodLabelFromStored(item.period)}
                  {granularity ? ` · ${granularity}` : ''}
                </td>
                <td className="numeric">{item.characters}</td>
                <td>
                  <div className="analysis-row-actions">
                    <button
                      className="ui-button analysis-row-button"
                      disabled={exporting !== null}
                      title="Скачать в Word"
                      aria-label="Скачать в Word"
                      onClick={() => onDownload(item.id, 'docx')}
                    >
                      {isExporting(exporting, item.id, 'docx') ? '…' : 'Word'}
                    </button>
                    <button
                      className="ui-button analysis-row-button"
                      disabled={exporting !== null}
                      title="Скачать в PDF"
                      aria-label="Скачать в PDF"
                      onClick={() => onDownload(item.id, 'pdf')}
                    >
                      {isExporting(exporting, item.id, 'pdf') ? '…' : 'PDF'}
                    </button>
                    <button
                      className="ui-button ui-button--danger analysis-row-button"
                      title="Удалить анализ"
                      aria-label="Удалить анализ"
                      onClick={() => onRemove(item.id)}
                    >
                      ✕
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
