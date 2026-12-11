import { useEffect, useState } from 'react';
import { Modal } from '../../components/Modal';
import type { AiAnalysis } from '../../data/native';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/messages';

const PHRASES: MessageKey[] = [
  'ai.loading.collect',
  'ai.loading.rhythm',
  'ai.loading.reactions',
  'ai.loading.coverage',
  'ai.loading.summary',
];

function AiLoading() {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(
      () => setIndex((value) => (value + 1) % PHRASES.length),
      2600,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="ai-loading" role="status" aria-live="polite">
      <span className="ai-loading__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="ai-loading__phrase" key={index}>
        {t(PHRASES[index] ?? 'ai.loading.collect')}
      </span>
    </div>
  );
}

function aiErrorText(code: unknown): string {
  const [head, ...rest] = String(code).split(':');
  const detail = rest.join(':').trim();
  let message: string;
  switch (head) {
    case 'ai_disabled':
      message = 'ИИ-анализ выключен в настройках.';
      break;
    case 'ai_not_configured':
      message = 'Не подключён провайдер или не сохранён ключ.';
      break;
    case 'ai_unauthorized':
      message = 'Провайдер отклонил ключ (401/403). Проверьте доступ и модель.';
      break;
    case 'ai_rate_limited':
      message = 'Провайдер ограничил запросы. Повторите позже.';
      break;
    case 'ai_timeout':
      message = 'Провайдер не ответил за 60 секунд.';
      break;
    case 'ai_network':
      message = 'Не удалось связаться с провайдером. Проверьте сеть.';
      break;
    case 'ai_provider_unavailable':
      message = 'Провайдер временно недоступен (5xx).';
      break;
    case 'ai_invalid_response':
      message = 'Провайдер вернул пустой или неподдерживаемый ответ.';
      break;
    case 'ai_truncated':
      message = 'Ответ оборвался по лимиту токенов. Увеличьте лимит или смените модель.';
      break;
    case 'ai_refused':
      message = 'Провайдер отказался отвечать.';
      break;
    case 'ai_filtered':
      message = 'Ответ остановлен фильтром провайдера.';
      break;
    default:
      message = 'Анализ не выполнен.';
  }
  return detail ? `${message} (${detail})` : message;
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
      {loading && <AiLoading />}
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
