import { Info20Regular } from '@fluentui/react-icons';
import type { CaptureProgress } from '../../data/native';
import { readableDate } from './history-period';
import './CaptureStatus.css';
import './history-wizard.css';

interface CaptureStatusProps {
  mode: 'history' | 'discovery' | 'file';
  progress?: CaptureProgress | null;
  chatName?: string;
  stopping?: boolean;
  group?: boolean;
  fromMs?: number;
  untilMs?: number;
}

function titleFor({ mode, progress, stopping }: CaptureStatusProps): string {
  if (stopping) return 'Останавливаем и сохраняем собранное';
  if (mode === 'file') return 'Читаем файл';
  if (mode === 'discovery') return 'Запись из Instagram';
  if (progress?.phase === 'complete') return 'История чата загружена';
  if (progress?.phase === 'partial') return 'Загружена часть истории';
  if (progress?.phase === 'opening') return 'Открываем переписку';
  if (progress?.phase === 'login') return 'Ждём вход в Instagram';
  if (progress?.phase === 'manual') return 'Откройте чат в браузере';
  if (progress?.phase === 'paused') return 'Загрузка приостановлена';
  return 'Загружаем историю';
}

export function CaptureStatus(props: CaptureStatusProps) {
  const {
    mode,
    progress,
    chatName,
    stopping = false,
    fromMs,
    untilMs,
  } = props;
  const circumference = 2 * Math.PI * 38;
  let percent = progress?.percent ?? null;
  if (percent !== null) {
    const confirmed =
      progress?.phase === 'complete' &&
      ['date_reached', 'history_start'].includes(progress.reason ?? '');
    percent = Math.max(0, Math.min(confirmed ? 100 : 99, Math.floor(percent)));
  }
  const indeterminate = percent === null;
  const from = progress?.from_ms ?? fromMs;
  const period =
    from === undefined
      ? null
      : untilMs === undefined
        ? from === 0
          ? 'Вся доступная история'
          : `с ${readableDate(from)}`
        : `${readableDate(from)} — ${readableDate(untilMs - 1)}`;
  const title = titleFor(props);
  return (
    <section
      className={`capture-status${progress?.phase === 'paused' ? ' capture-status--paused' : ''}`}
      aria-label="Состояние загрузки"
    >
      <p className="capture-status__step">
        {mode === 'history'
          ? 'Шаг 3 из 3'
          : mode === 'discovery'
            ? 'Шаг 1 из 3'
            : 'Импорт файла'}
      </p>
      <div
        className={`capture-status__ring${indeterminate ? ' capture-status__ring--waiting' : ''}`}
        role="progressbar"
        aria-label="Прогресс загрузки по датам"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={indeterminate ? title : `Примерно ${percent}% по датам`}
      >
        <svg
          className="capture-status__svg"
          viewBox="0 0 96 96"
          aria-hidden="true"
        >
          <circle className="capture-status__track" cx="48" cy="48" r="38" />
          <circle
            className="capture-status__arc"
            cx="48"
            cy="48"
            r="38"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - (percent ?? 24) / 100)}
          />
        </svg>
        <span className="capture-status__value" aria-hidden="true">
          {percent === null ? '…' : `${percent}%`}
        </span>
      </div>
      <div className="capture-status__content">
        <h3 className="capture-status__title">{chatName ?? title}</h3>
        {mode === 'history' && (
          <p className="capture-status__summary">
            {progress?.phase === 'login' ? (
              'Ждём вход'
            ) : progress?.phase === 'manual' ? (
              'Откройте чат вручную'
            ) : (
              <>
                Загружено сообщений:{' '}
                <strong>
                  {(progress?.messages ?? 0).toLocaleString('ru-RU')}
                </strong>
                <span className="capture-status__pulse" aria-hidden="true" />
              </>
            )}
          </p>
        )}
        {mode === 'discovery' && (
          <p className="capture-status__text">
            Войдите в Instagram и дождитесь списка переписок. Затем нажмите
            «Остановить запись».
          </p>
        )}
        {mode === 'history' && (
          <>
            {period && (
              <p className="capture-status__period">Период: {period}</p>
            )}
            {progress?.phase === 'login' && (
              <p className="capture-status__text">
                Instagram просит вход или код подтверждения. Войдите в
                открывшемся браузере — загрузка продолжится сама.
              </p>
            )}
            {progress?.phase === 'manual' && (
              <p className="capture-status__text">
                Автоматически открыть чат не удалось. Нажмите на нужный чат в
                открытом окне браузера — загрузка начнётся сама.
              </p>
            )}
            {progress?.phase !== 'login' && progress?.phase !== 'manual' && (
              <p className="history-browser-warning">
                <Info20Regular aria-hidden="true" />
                <span>Не переключайте чаты в открытом браузере.</span>
              </p>
            )}
          </>
        )}
        {stopping && (
          <p className="capture-status__hint">
            Не закрывайте приложение: готовим собранную часть к сохранению.
          </p>
        )}
      </div>
    </section>
  );
}
