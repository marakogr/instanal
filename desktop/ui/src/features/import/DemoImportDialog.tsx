import { useEffect, useRef, useState } from 'react';
import { CheckmarkCircle24Regular } from '@fluentui/react-icons';
import { Modal } from '../../components/Modal';
import type { BrowserChat, HistorySelection } from '../../data/native';
import { demoConversations } from '../friends/demo';
import { useI18n } from '../../i18n';
import { ChatAvatar } from './ChatAvatar';
import type { ImportActivity, ImportRequest } from './ImportDialog';
import './history-wizard.css';

type Stage = 'intro' | 'pick' | 'loading' | 'done';
type DemoPeriod = 'month' | 'year' | 'all';

const DEMO_CHATS: BrowserChat[] = [
  {
    route: 'demo/alex',
    source_id: 'demo-alex',
    name: 'Alex',
    username: 'alexey.demo',
    is_group: false,
  },
  {
    route: 'demo/maria',
    source_id: 'demo-maria',
    name: 'Maria',
    username: 'maria.demo',
    is_group: false,
  },
  {
    route: 'demo/trip',
    source_id: 'demo-trip',
    name: 'Trip to Kazan',
    username: null,
    is_group: true,
  },
];

interface DemoImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request?: ImportRequest | null;
  onViewStatistics?: (id: string) => Promise<void> | void;
  onActivity?: (activity: ImportActivity | null) => void;
  /** Optional real record count from an isolated demo library. */
  resolveCount?: (id: string | null) => Promise<number | null>;
}

/**
 * Import simulation for the demo mode. It never touches the file picker, the
 * real database or a browser profile.
 */
export function DemoImportDialog({
  open,
  onOpenChange,
  request,
  onViewStatistics,
  onActivity,
  resolveCount,
}: DemoImportDialogProps) {
  const { t, locale } = useI18n();
  const [stage, setStage] = useState<Stage>('intro');
  const [progress, setProgress] = useState(0);
  const [period, setPeriod] = useState<DemoPeriod>('year');
  const [selectedId, setSelectedId] = useState(
    request?.conversation?.source_id ?? '',
  );
  const [saved, setSaved] = useState<{
    id: string;
    name: string;
    count: number;
    from: string;
    to: string;
  } | null>(null);
  const timer = useRef<number | null>(null);

  function stopTimer() {
    if (timer.current !== null) {
      window.clearInterval(timer.current);
      timer.current = null;
    }
  }

  useEffect(() => {
    return () => {
      stopTimer();
      onActivity?.(null);
    };
  }, [onActivity]);

  useEffect(() => {
    if (!open) {
      stopTimer();
      setStage('intro');
      setProgress(0);
      setSaved(null);
      setSelectedId('');
      onActivity?.(null);
      return;
    }
    if (request?.conversation) {
      setSelectedId(request.conversation.source_id ?? '');
      setStage('pick');
    } else {
      setStage('intro');
    }
  }, [onActivity, open, request?.conversation, request?.id]);

  function rangeFor(value: DemoPeriod): HistorySelection {
    const now = new Date();
    const from =
      value === 'month'
        ? new Date(now.getFullYear(), now.getMonth(), 1)
        : value === 'year'
          ? new Date(now.getFullYear(), 0, 1)
          : new Date(2020, 0, 1);
    const chat = DEMO_CHATS.find((item) => item.source_id === selectedId);
    return {
      targets: chat ? [chat] : [],
      from_ms: from.getTime(),
      until_ms: now.getTime() + 1,
    };
  }

  const dateFormat = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const selection = rangeFor(period);

  async function start() {
    const chat = DEMO_CHATS.find((item) => item.source_id === selectedId);
    if (!chat) return;
    let count =
      demoConversations.find((item) => item.id === chat.source_id)?.records ??
      0;
    if (resolveCount) {
      try {
        count = (await resolveCount(chat.source_id ?? null)) ?? count;
      } catch {
        // Keep the synthetic count when the isolated library is unavailable.
      }
    }
    setProgress(0);
    setStage('loading');
    onActivity?.({
      conversationId: chat.source_id ?? 'demo-alex',
      percent: 0,
      paused: false,
    });
    let current = 0;
    timer.current = window.setInterval(() => {
      current += 11;
      const next = Math.min(100, current);
      setProgress(next);
      onActivity?.({
        conversationId: chat.source_id ?? 'demo-alex',
        percent: next,
        paused: false,
      });
      if (next >= 100) {
        stopTimer();
        window.setTimeout(() => {
          setSaved({
            id: chat.source_id ?? 'demo-alex',
            name: chat.name,
            count,
            from: dateFormat.format(new Date(selection.from_ms)),
            to: dateFormat.format(new Date(selection.until_ms - 1)),
          });
          setStage('done');
          onActivity?.(null);
        }, 250);
      }
    }, 110);
  }

  function viewStatistics() {
    if (saved) void onViewStatistics?.(saved.id);
    onOpenChange(false);
  }

  function close() {
    if (stage === 'loading') return;
    onOpenChange(false);
  }

  let actions;
  if (stage === 'pick') {
    actions = (
      <button className="history-secondary" onClick={() => setStage('intro')}>
        {t('demo.back')}
      </button>
    );
  } else if (stage === 'done') {
    actions = (
      <div className="history-loading-actions history-loading-actions--row">
        <button className="history-primary" onClick={viewStatistics}>
          {t('demo.viewStats')}
        </button>
        <button className="history-secondary" onClick={close}>
          {t('demo.close')}
        </button>
      </div>
    );
  } else if (stage === 'loading') {
    actions = null;
  } else {
    actions = (
      <button className="history-secondary" onClick={close}>
        {t('demo.close')}
      </button>
    );
  }

  return (
    <Modal
      open={open}
      title={stage === 'done' ? t('demo.done') : t('demo.title')}
      subtitle={t('demo.subtitle')}
      className="history-wizard"
      canClose={stage !== 'loading'}
      onClose={close}
      actions={actions}
    >
      {stage === 'intro' && (
        <div className="dialog-stack">
          <p className="history-note">{t('demo.introNote')}</p>
          <button className="history-primary" onClick={() => setStage('pick')}>
            {t('demo.loadFromBrowser')}
          </button>
          <p className="history-note">{t('demo.introHint')}</p>
        </div>
      )}

      {stage === 'pick' && (
        <div className="history-picker">
          <div
            className="history-chat-list"
            role="radiogroup"
            aria-label={t('demo.title')}
          >
            {DEMO_CHATS.map((chat) => (
              <label className="history-chat-row" key={chat.source_id}>
                <ChatAvatar name={chat.name} group={chat.is_group === true} />
                <span className="history-chat-name">
                  <strong>{chat.name}</strong>
                  {chat.username && <span>{chat.username}</span>}
                  {chat.is_group && <small>{t('demo.group')}</small>}
                </span>
                <input
                  type="radio"
                  name="demo-chat"
                  checked={selectedId === chat.source_id}
                  value={chat.source_id ?? ''}
                  onChange={() => setSelectedId(chat.source_id ?? '')}
                />
              </label>
            ))}
          </div>
          <section
            className="history-period-section"
            aria-label={t('demo.period')}
          >
            <h3>{t('demo.period')}</h3>
            <div className="history-presets">
              {(['month', 'year', 'all'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={period === value}
                  onClick={() => setPeriod(value)}
                >
                  {t(
                    value === 'month'
                      ? 'period.month'
                      : value === 'year'
                        ? 'period.year'
                        : 'period.all',
                  )}
                </button>
              ))}
            </div>
            <p className="history-date-summary">
              {dateFormat.format(new Date(selection.from_ms))} —{' '}
              {dateFormat.format(new Date(selection.until_ms - 1))}
            </p>
          </section>
          <button
            type="button"
            className="history-primary"
            disabled={!selectedId}
            onClick={() => void start()}
          >
            {t('demo.importOne')}
          </button>
          <p className="history-note history-single-note">
            {t('demo.oneAtATime')}
          </p>
        </div>
      )}

      {stage === 'loading' && (
        <div className="dialog-stack">
          <p className="history-note">{t('demo.loading')}</p>
          <div
            className="demo-import-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <span style={{ width: `${progress}%` }} />
          </div>
          <p className="demo-import-percent">{progress}%</p>
        </div>
      )}

      {stage === 'done' && saved && (
        <section className="history-done">
          <CheckmarkCircle24Regular aria-hidden="true" />
          <h3>{t('demo.done')}</h3>
          <p>
            {t('demo.loaded')}:{' '}
            <strong>{saved.count.toLocaleString(locale)}</strong>
          </p>
          <p>
            {t('demo.range', {
              name: saved.name,
              from: saved.from,
              to: saved.to,
            })}
          </p>
          <p className="history-note">{t('demo.noRealData')}</p>
        </section>
      )}
    </Modal>
  );
}
