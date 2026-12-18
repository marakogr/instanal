import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ImportSource } from '../../components/AddDataMenu';
import { CheckmarkCircle24Regular } from '@fluentui/react-icons';
import { Modal } from '../../components/Modal';
import {
  native,
  isDesktop,
  type Preview,
  type BrowserChat,
  type BrowserCapture,
  type HistorySelection,
  type CaptureProgress,
  type LoadOutcome,
} from '../../data/native';
import {
  BrowserHistoryPicker,
  LoadReport,
  browserChats,
} from './BrowserHistoryPicker';
import { CaptureStatus } from './CaptureStatus';
import { ChatAvatar } from './ChatAvatar';
import { ManualImportPicker } from './ManualImportPicker';
import { readableDate } from './history-period';
import './history-wizard.css';

type Stage =
  'intro' | 'pick' | 'loading' | 'paused' | 'review' | 'manual' | 'done';
interface SavedResult {
  count: number;
  first: number | null;
  last: number | null;
  id: string;
  partial: boolean;
  manual: boolean;
}
interface ImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => Promise<void> | void;
  onViewStatistics?: (id: string) => Promise<void> | void;
  request?: ImportRequest | null;
  onActivity?: (activity: ImportActivity | null) => void;
}

export interface ImportRequest {
  id: number;
  source: ImportSource;
  conversation?: BrowserChat;
}
export interface ImportActivity {
  conversationId: string;
  percent: number | null;
  paused: boolean;
}

function captureComplete(data: BrowserCapture | null): boolean {
  return (
    !!data?.outcomes.length &&
    data.outcomes.every((item) =>
      ['date_reached', 'history_start'].includes(item.reason),
    )
  );
}

function errorText(reason: unknown): string {
  const value = reason instanceof Error ? reason.message : String(reason ?? '');
  switch (value) {
    case 'collector_unavailable':
      return 'Не найден встроенный сборщик истории. Переустановите приложение.';
    case 'browser_unavailable':
      return 'Не удалось открыть браузер. Нужен Яндекс Браузер или Chrome.';
    case 'browser_network_error':
      return 'Instagram не открылся. Проверьте интернет и VPN.';
    case 'recording_empty':
      return 'Чаты ещё не появились. Войдите в Instagram, откройте переписки и повторите запись.';
    case 'collector_busy':
      return 'Загрузка уже идёт. Сначала вернитесь к ней.';
    case 'invalid_selection':
      return 'Выберите один чат и проверьте даты.';
    case 'backup_write_failed':
      return 'Не удалось сохранить резервную копию. Проверьте папку и права.';
    case 'database_error':
      return 'База данных занята другим действием (например, идёт анализ Reels или идёт сохранение). Подождите несколько секунд и повторите — собранное не пропало.';
    case 'no_preview':
      return 'Собранные данные уже недоступны в памяти. Повторите загрузку истории.';
    case 'collector_failed':
      return 'Сборщик истории завершился с ошибкой. Ранее сохранённые сообщения не затронуты — попробуйте повторить загрузку.';
    default:
      return 'Не удалось выполнить действие. Ранее сохранённые сообщения не затронуты; попробуйте ещё раз.';
  }
}

// An empty capture is not always an empty period: a login checkpoint, a closed
// browser or a rate limit has its own cause and its own next step.
function previewError(outcomes: LoadOutcome[] | undefined): string {
  const reason =
    outcomes?.find((item) => item.reason !== 'cancelled')?.reason ?? '';
  switch (reason) {
    case 'login_required':
      return 'Instagram запросил вход или код подтверждения, но войти не удалось. Войдите в открывшемся браузере и повторите загрузку.';
    case 'chat_unavailable':
      return 'Чат не открылся автоматически и не был открыт вручную. Повторите загрузку и при необходимости откройте чат в окне браузера.';
    case 'rate_limited':
      return 'Instagram ограничил запросы. Подождите несколько минут и повторите загрузку.';
    case 'server_error':
      return 'Instagram вернул ошибку сервера. Повторите загрузку позже.';
    case 'browser_error':
      return 'Браузер закрылся до окончания загрузки. Повторите и не закрывайте окно.';
    case 'size_limit':
      return 'Загрузка упёрлась в лимит объёма. Выберите период короче.';
    case 'navigation_changed':
      return 'В браузере открылся другой чат, поэтому загрузка остановилась. Повторите, не переключая чаты.';
    case 'identity_mismatch':
      return 'Открытый чат не совпал с выбранным — сообщения не сохранены. Повторите загрузку.';
    default:
      return 'В выбранном периоде пока нет загруженных сообщений. Можно выбрать другой период или повторить загрузку.';
  }
}

export function ImportDialog({
  open,
  onOpenChange,
  onImported,
  onViewStatistics,
  request,
  onActivity,
}: ImportDialogProps) {
  const [stage, setStage] = useState<Stage>('intro');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [chats, setChats] = useState<BrowserChat[]>([]);
  const [captured, setCaptured] = useState<BrowserCapture | null>(null);
  const [selection, setSelection] = useState<HistorySelection | null>(null);
  const [progress, setProgress] = useState<CaptureProgress | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [saved, setSaved] = useState<SavedResult | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const decision = useRef<'save' | 'discard' | null>(null);
  const pauseRequested = useRef(false);
  const collectorLive = useRef(false);
  const saving = useRef(false);
  const handledRequest = useRef<number | null>(null);
  const preferredChat = useRef<BrowserChat | null>(null);
  const target = selection?.targets[0];

  useEffect(() => {
    if (!open || !request || handledRequest.current === request.id) return;
    handledRequest.current = request.id;
    if (!isDesktop()) return;
    if (collecting || busy || stage === 'review' || stage === 'manual') return;
    preferredChat.current = request.conversation ?? null;
    if (request.conversation) {
      setChats([request.conversation]);
      setPreview(null);
      setCaptured(null);
      setSelection(null);
      setError(null);
      setStage('pick');
    } else {
      void collect();
    }
  }, [open, request, collecting, busy]);

  const activityId = collecting ? target?.source_id : null;
  useEffect(() => {
    onActivity?.(
      activityId
        ? {
            conversationId: activityId,
            percent: progress?.percent ?? null,
            paused: stage === 'paused',
          }
        : null,
    );
  }, [onActivity, activityId, progress?.percent, stage]);
  useEffect(() => () => onActivity?.(null), [onActivity]);

  function reset() {
    preferredChat.current = null;
    setStage('intro');
    setPreview(null);
    setSelected([]);
    setChats([]);
    setCaptured(null);
    setSelection(null);
    setProgress(null);
    setSaved(null);
    setBackupNotice(null);
    setError(null);
  }

  async function close() {
    if (collecting || busy) return;
    if (preview) {
      try {
        await native.discardPreview();
      } catch (reason) {
        setError(errorText(reason));
        return;
      }
    }
    reset();
    onOpenChange(false);
  }

  async function persist(
    data: BrowserCapture | null,
    next: Preview,
    ids: string[],
    partial: boolean,
    manual = false,
  ) {
    saving.current = true;
    setBusy(true);
    try {
      await native.importSelected(ids);
      setPreview(null);
      const count =
        data?.messages ??
        next.conversations
          .filter((item) => ids.includes(item.id))
          .reduce((sum, item) => sum + item.records, 0);
      setSaved({
        count,
        first: data?.first_ms ?? null,
        last: data?.last_ms ?? null,
        id: ids[0] ?? '',
        partial,
        manual,
      });
      setStage('done');
      try {
        await onImported();
      } catch {
        setError(
          'Сообщения сохранены, но список не обновился. Откройте статистику ещё раз.',
        );
      }
    } finally {
      saving.current = false;
    }
  }

  async function collect(nextSelection?: HistorySelection) {
    if (collecting || busy || collectorLive.current) return;
    collectorLive.current = true;
    decision.current = null;
    pauseRequested.current = false;
    setBusy(false);
    setCollecting(true);
    setStopping(false);
    setError(null);
    setProgress(null);
    setPreview(null);
    setCaptured(null);
    setSelected([]);
    setSelection(nextSelection ?? null);
    setStage('loading');
    try {
      const data = await native.collectHistory(nextSelection, setProgress);
      collectorLive.current = false;
      setCaptured(data);
      setPreview(data.preview);
      const ids =
        data.preview?.conversations
          .filter((item) => item.importable)
          .map((item) => item.id) ?? [];
      setSelected(ids);
      if (!nextSelection) {
        const available = browserChats(data.chats, data.preview);
        const preferred = preferredChat.current;
        if (
          preferred &&
          !available.some((chat) => chat.source_id === preferred.source_id)
        )
          available.unshift(preferred);
        setChats(available);
        setStage('pick');
      } else if (decision.current === 'discard') {
        await native.discardPreview();
        setPreview(null);
        setCaptured(null);
        setStage('pick');
      } else {
        const complete = captureComplete(data);
        if (
          data.preview &&
          ids.length &&
          ((complete && !pauseRequested.current) || decision.current === 'save')
        ) {
          await persist(data, data.preview, ids, !complete);
        } else {
          setStage('review');
          if (!data.preview) setError(previewError(data.outcomes));
        }
      }
    } catch (reason) {
      if (
        !nextSelection &&
        String(reason) === 'recording_empty' &&
        preferredChat.current
      ) {
        setChats([preferredChat.current]);
        setStage('pick');
        return;
      }
      setError(errorText(reason));
      setStage(nextSelection ? 'review' : 'intro');
    } finally {
      collectorLive.current = false;
      setCollecting(false);
      setBusy(false);
      setStopping(false);
    }
  }

  async function pause() {
    pauseRequested.current = true;
    setBusy(true);
    setError(null);
    try {
      await native.pauseCollect();
      if (collectorLive.current) setStage('paused');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      if (!saving.current) setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    setError(null);
    try {
      await native.resumeCollect();
      if (collectorLive.current) {
        pauseRequested.current = false;
        setStage('loading');
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      if (!saving.current) setBusy(false);
    }
  }

  async function finishCapture(action: 'save' | 'discard' | null) {
    decision.current = action;
    setBusy(true);
    setStopping(true);
    setError(null);
    try {
      await native.stopCollect();
    } catch (reason) {
      decision.current = null;
      setError(errorText(reason));
      setBusy(false);
      setStopping(false);
    }
  }

  async function saveReview() {
    if (!preview || !selected.length) return;
    setError(null);
    try {
      await persist(
        stage === 'manual' ? null : captured,
        preview,
        selected,
        !captureComplete(captured),
        stage === 'manual',
      );
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    setBusy(true);
    setError(null);
    try {
      await native.discardPreview();
      setPreview(null);
      setCaptured(null);
      setStage(chats.length ? 'pick' : 'intro');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveBackup() {
    setBackupBusy(true);
    setBackupNotice(null);
    setError(null);
    try {
      const path = await native.createBackup();
      setBackupNotice(
        path
          ? `Резервная копия сохранена: ${path}`
          : 'Сохранение резервной копии отменено.',
      );
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBackupBusy(false);
    }
  }

  async function viewStatistics() {
    if (saved?.id) await onViewStatistics?.(saved.id);
    reset();
    onOpenChange(false);
  }

  function back() {
    setError(null);
    setStage(stage === 'manual' && chats.length ? 'pick' : 'intro');
  }
  const historyRunning = collecting && selection !== null;
  let subtitle: string | undefined;
  if (stage === 'pick') subtitle = 'Шаг 2 из 3';
  if (stage === 'intro') subtitle = 'Шаг 1 из 3';
  const modalTitle = historyRunning ? 'Загрузка истории' : 'Загрузить историю';

  function renderContent(): ReactNode {
    if (!isDesktop())
      return (
        <p className="history-note">
          Загрузка доступна в установленном приложении.
        </p>
      );
    switch (stage) {
      case 'loading':
      case 'paused':
        return (
          <>
            <CaptureStatus
              mode={selection ? 'history' : 'discovery'}
              chatName={target?.name}
              group={target?.is_group === true}
              fromMs={selection?.from_ms}
              untilMs={selection?.until_ms}
              progress={
                stage === 'paused' && progress
                  ? { ...progress, phase: 'paused' }
                  : progress
              }
              stopping={stopping}
            />
            {stage === 'paused' && (
              <p className="history-note">
                Сообщения остаются в памяти приложения. Можно продолжить с того
                же места, сохранить собранное или удалить только эту загрузку —
                ранее сохранённые чаты не затрагиваются.
              </p>
            )}
          </>
        );
      case 'pick':
        return (
          <BrowserHistoryPicker
            chats={chats}
            busy={busy}
            initialSelection={selection}
            preferredChat={preferredChat.current}
            onLoad={(next) => void collect(next)}
            onRefresh={() => void collect()}
            onManual={
              preview
                ? () => {
                    setSelected([]);
                    setStage('manual');
                  }
                : undefined
            }
          />
        );
      case 'manual':
        if (preview)
          return (
            <ManualImportPicker
              preview={preview}
              selected={selected}
              busy={busy}
              onChange={setSelected}
            />
          );
        break;
      case 'done':
        if (saved)
          return (
            <section className="history-done">
              <CheckmarkCircle24Regular aria-hidden="true" />
              <h3>
                {saved.partial && !saved.manual
                  ? 'Сохранена часть истории'
                  : 'Готово'}
              </h3>
              <p>
                {saved.manual ? 'Сохранено записей' : 'Загружено сообщений'}:{' '}
                <strong>{saved.count.toLocaleString('ru-RU')}</strong>
              </p>
              {saved.first !== null && saved.last !== null && (
                <p>
                  За период {readableDate(saved.first)} —{' '}
                  {readableDate(saved.last)}
                </p>
              )}
              {saved.partial && !saved.manual && (
                <p>
                  Загружена не вся выбранная история. Сохранённое уже доступно в
                  статистике.
                </p>
              )}
              {backupNotice && <p>{backupNotice}</p>}
            </section>
          );
        break;
      case 'review':
        return (
          <>
            <h3>
              {!preview
                ? 'Загрузка истории не удалась'
                : captureComplete(captured)
                  ? 'Сообщения готовы к сохранению'
                  : 'Загрузка завершена не полностью'}
            </h3>
            <p className="history-note">
              {!preview
                ? 'Сообщения не загружены; ранее сохранённые данные не затронуты. Можно повторить загрузку.'
                : 'Собранное не пропало. Выберите, что с ним сделать.'}
            </p>
            <LoadReport outcomes={captured?.outcomes ?? []} chats={chats} />
          </>
        );
    }
    return (
      <div className="dialog-stack">
        <p className="history-note">
          Войдите в Instagram в открывшемся браузере. Когда появится список
          переписок, вернитесь сюда и остановите запись.
        </p>
        <button
          className="history-primary"
          disabled={busy}
          onClick={() => void collect()}
        >
          Загрузить из браузера
        </button>
      </div>
    );
  }

  const miniTitles: Partial<Record<Stage, string>> = {
    done: 'История сохранена',
    paused: 'Загрузка на паузе',
    review: 'Загрузка требует внимания',
  };
  let miniDetail = `${progress?.messages ?? 0} сообщений`;
  if (progress?.percent != null)
    miniDetail = `≈${progress.percent}% · ${progress.messages ?? 0} сообщений`;
  if (stage === 'done' && saved)
    miniDetail = `${saved.count} ${saved.manual ? 'записей' : 'сообщений'}`;

  let actions;
  if (collecting) {
    if (!selection) {
      actions = (
        <button
          className="history-primary"
          disabled={stopping}
          onClick={() => void finishCapture(null)}
        >
          {stopping ? 'Завершаем запись…' : 'Остановить запись'}
        </button>
      );
    } else if (stage === 'paused') {
      actions = (
        <div className="history-loading-actions history-loading-actions--row">
          <button
            className="history-primary"
            disabled={busy}
            onClick={() => void resume()}
          >
            Продолжить загрузку
          </button>
          <button
            className="history-secondary"
            disabled={busy}
            onClick={() => void finishCapture('save')}
          >
            Сохранить загруженное
          </button>
          <button
            className="history-danger"
            disabled={busy}
            onClick={() => void finishCapture('discard')}
          >
            Удалить загруженное
          </button>
        </div>
      );
    } else {
      actions = (
        <div className="history-loading-actions history-loading-actions--row">
          <button
            className="history-secondary"
            onClick={() => onOpenChange(false)}
          >
            Свернуть
          </button>
          <button
            className="history-danger"
            disabled={busy || stopping}
            onClick={() => void pause()}
          >
            {stopping ? 'Сохраняем собранное…' : 'Остановить загрузку'}
          </button>
        </div>
      );
    }
  } else if (stage === 'review') {
    actions = (
      <div className="history-loading-actions history-loading-actions--row">
        {preview && (
          <button
            className="history-primary"
            disabled={busy || !selected.length}
            onClick={() => void saveReview()}
          >
            Сохранить загруженное
          </button>
        )}
        {!preview && (
          <button
            className="history-primary"
            disabled={busy || !selection}
            onClick={() => void collect(selection ?? undefined)}
          >
            Повторить загрузку
          </button>
        )}
        <button
          className="history-secondary"
          disabled={busy}
          onClick={() => {
            setError(null);
            setStage('pick');
          }}
        >
          Выбрать период заново
        </button>
        <button
          className="history-danger"
          disabled={busy}
          onClick={() => void discard()}
        >
          Удалить загруженное
        </button>
      </div>
    );
  } else if (stage === 'manual') {
    actions = (
      <button
        className="history-primary"
        disabled={busy || !selected.length}
        onClick={() => void saveReview()}
      >
        Сохранить выбранное
      </button>
    );
  } else if (stage === 'done') {
    actions = (
      <div className="history-loading-actions history-loading-actions--row">
        <button
          className="history-primary"
          onClick={() => void viewStatistics()}
        >
          Посмотреть статистику
        </button>
        <button
          className="history-secondary"
          disabled={backupBusy}
          onClick={() => void saveBackup()}
        >
          {backupBusy ? 'Сохраняем…' : 'Сохранить резервную копию'}
        </button>
      </div>
    );
  }

  return (
    <>
      <Modal
        open={open}
        title={modalTitle}
        subtitle={subtitle}
        className="history-wizard"
        canClose={!collecting && !busy && !(stage === 'review' && preview)}
        hideClose={
          collecting || busy || (stage === 'review' && preview !== null)
        }
        onClose={() => void close()}
        onBack={
          !collecting && !busy && (stage === 'pick' || stage === 'manual')
            ? back
            : undefined
        }
        actions={actions}
      >
        {renderContent()}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </Modal>
      {!open && (collecting || stage === 'review' || stage === 'done') && (
        <button
          className="history-mini"
          onClick={() => onOpenChange(true)}
          aria-label="Открыть загрузку истории"
        >
          <ChatAvatar
            name={target?.name ?? 'Instagram'}
            group={target?.is_group === true}
          />
          <span>
            <strong>{miniTitles[stage] ?? 'Загрузка истории'}</strong>
            <small>
              {target?.name ?? 'Instagram'} · {miniDetail}
            </small>
          </span>
        </button>
      )}
    </>
  );
}
