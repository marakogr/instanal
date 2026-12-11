import { useEffect, useState } from 'react';
import { Modal } from '../../components/Modal';
import type { AiAnalysis } from '../../data/native';
import { useI18n } from '../../i18n';

function aiErrorText(code: unknown): string {
  switch (String(code)) {
    case 'ai_disabled':
      return 'ИИ-анализ выключен в настройках.';
    case 'ai_not_configured':
      return 'Не подключён провайдер или не сохранён ключ.';
    case 'ai_unauthorized':
      return 'Провайдер отклонил ключ (401/403). Проверьте доступ и модель.';
    case 'ai_rate_limited':
      return 'Провайдер ограничил запросы. Повторите позже.';
    case 'ai_timeout':
      return 'Провайдер не ответил за 60 секунд.';
    case 'ai_network':
      return 'Не удалось связаться с провайдером. Проверьте сеть.';
    case 'ai_provider_unavailable':
      return 'Провайдер временно недоступен (5xx).';
    case 'ai_invalid_response':
      return 'Провайдер вернул пустой или неподдерживаемый ответ.';
    default:
      return 'Анализ не выполнен.';
  }
}

export function AiAnalysisDialog({
  open,
  title,
  onClose,
  run,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  run: () => Promise<AiAnalysis>;
}) {
  const [result, setResult] = useState<AiAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setResult(null);
    run()
      .then((value) => {
        if (!cancelled) setResult(value);
      })
      .catch((reason) => {
        if (!cancelled) setError(aiErrorText(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // `run` is recreated for each request on purpose: the dialog is remounted
    // per analysis and `attempt` drives the explicit retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, attempt]);

  return (
    <Modal
      open={open}
      title={title}
      className="history-wizard ai-dialog"
      canClose={!loading}
      onClose={onClose}
      actions={
        <>
          {result && (
            <button className="ui-button" onClick={onClose}>
              {t('common.close')}
            </button>
          )}
          {error && (
            <button
              className="ui-button ui-button--primary"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {t('common.retry')}
            </button>
          )}
        </>
      }
    >
      <p className="history-note">{t('ai.note')}</p>
      {loading && <p role="status">{t('ai.loading')}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <>
          <p className="ai-meta">
            {result.provider} · {result.model}
          </p>
          <div className="ai-result">{result.text}</div>
        </>
      )}
    </Modal>
  );
}
