import { useEffect, useRef, useState } from 'react';
import { CheckmarkCircle24Regular } from '@fluentui/react-icons';
import { Modal } from '../../components/Modal';
import type { BrowserChat, HistorySelection } from '../../data/native';
import { demoConversations } from '../friends/demo';
import { BrowserHistoryPicker } from './BrowserHistoryPicker';
import type { ImportActivity, ImportRequest } from './ImportDialog';
import './history-wizard.css';

type Stage = 'intro' | 'pick' | 'loading' | 'done';

const DEMO_CHATS: BrowserChat[] = [
  {
    route: 'demo/alex',
    source_id: 'demo-alex',
    name: 'Алексей',
    username: 'alexey.demo',
    is_group: false,
  },
  {
    route: 'demo/maria',
    source_id: 'demo-maria',
    name: 'Мария',
    username: 'maria.demo',
    is_group: false,
  },
  {
    route: 'demo/trip',
    source_id: 'demo-trip',
    name: 'Поездка в Казань',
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
}

/**
 * Import simulation for the browser preview and README recording. It never
 * touches the file picker, the real database or a browser profile.
 */
export function DemoImportDialog({
  open,
  onOpenChange,
  request,
  onViewStatistics,
  onActivity,
}: DemoImportDialogProps) {
  const [stage, setStage] = useState<Stage>('intro');
  const [progress, setProgress] = useState(0);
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

  useEffect(
    () => () => {
      stopTimer();
      onActivity?.(null);
    },
    [onActivity],
  );

  useEffect(() => {
    if (!open) {
      stopTimer();
      setStage('intro');
      setProgress(0);
      setSaved(null);
      onActivity?.(null);
      return;
    }
    setStage(request?.conversation ? 'pick' : 'intro');
  }, [onActivity, open, request?.conversation, request?.id]);

  function start(selectionValue: HistorySelection) {
    const target = selectionValue.targets[0];
    if (!target) return;
    const conversation = demoConversations.find(
      (item) => item.id === target.source_id,
    );
    const count = conversation?.records ?? 0;
    const name = target.name || conversation?.name || 'Чат';
    setProgress(0);
    setStage('loading');
    onActivity?.({
      conversationId: target.source_id ?? 'demo-alex',
      percent: 0,
      paused: false,
    });
    let current = 0;
    timer.current = window.setInterval(() => {
      current += 11;
      const next = Math.min(100, current);
      setProgress(next);
      onActivity?.({
        conversationId: target.source_id ?? 'demo-alex',
        percent: next,
        paused: false,
      });
      if (next >= 100) {
        stopTimer();
        const from = new Date(selectionValue.from_ms).toLocaleDateString(
          'ru-RU',
        );
        const to = new Date(selectionValue.until_ms - 1).toLocaleDateString(
          'ru-RU',
        );
        window.setTimeout(() => {
          setSaved({
            id: target.source_id ?? 'demo-alex',
            name,
            count,
            from,
            to,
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
        Назад
      </button>
    );
  } else if (stage === 'done') {
    actions = (
      <div className="history-loading-actions">
        <button className="history-primary" onClick={viewStatistics}>
          Посмотреть статистику
        </button>
        <button className="history-secondary" onClick={close}>
          Закрыть
        </button>
      </div>
    );
  } else if (stage === 'loading') {
    actions = null;
  } else {
    actions = (
      <button className="history-secondary" onClick={close}>
        Закрыть
      </button>
    );
  }

  return (
    <Modal
      open={open}
      title={stage === 'done' ? 'История сохранена' : 'Загрузить историю'}
      subtitle="Демо-режим · синтетические данные"
      className="history-wizard"
      canClose={stage !== 'loading'}
      onClose={close}
      actions={actions}
    >
      {stage === 'intro' && (
        <div className="dialog-stack">
          <p className="history-note">
            Это демонстрационный режим. Реальные выгрузки, база и браузерный
            профиль не читаются: ниже показаны вымышленные чаты.
          </p>
          <button className="history-primary" onClick={() => setStage('pick')}>
            Загрузить из браузера
          </button>
          <p className="history-note">
            В установленном приложении здесь откроется отдельный профиль
            браузера. В демо этот шаг пропускается.
          </p>
        </div>
      )}

      {stage === 'pick' && (
        <BrowserHistoryPicker
          chats={DEMO_CHATS}
          busy={false}
          preferredChat={request?.conversation ?? null}
          onLoad={start}
          onRefresh={() => setStage('pick')}
        />
      )}

      {stage === 'loading' && (
        <div className="dialog-stack">
          <p className="history-note">
            Сохраняем выбранный чат в локальную базу…
          </p>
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
          <h3>Готово</h3>
          <p>
            Загружено сообщений:{' '}
            <strong>{saved.count.toLocaleString('ru-RU')}</strong>
          </p>
          <p>
            {saved.name} · за период {saved.from} — {saved.to}
          </p>
          <p className="history-note">
            Демо-импорт не изменил реальную библиотеку. Это синтетический пример
            для скриншотов и GIF.
          </p>
        </section>
      )}
    </Modal>
  );
}
