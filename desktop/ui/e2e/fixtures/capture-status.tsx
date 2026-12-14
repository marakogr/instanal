import { createRoot } from 'react-dom/client';
import { FluentProvider } from '@fluentui/react-components';
import { CaptureStatus } from '../../src/features/import/CaptureStatus';
import { Modal } from '../../src/components/Modal';
import { darkTheme } from '../../src/app/theme';
import '../../src/fonts.css';
import '../../src/styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing fixture root');
createRoot(root).render(
  <FluentProvider theme={darkTheme}>
    <Modal
      open
      title="Загрузить историю"
      canClose={false}
      hideClose
      className="history-wizard"
      onClose={() => {}}
      actions={
        <div className="history-loading-actions">
          <button className="history-secondary">Свернуть</button>
          <button className="history-danger">Остановить загрузку</button>
        </div>
      }
    >
      <CaptureStatus
        mode="history"
        chatName="Александр — длинное имя собеседника для проверки переносов"
        untilMs={Date.UTC(2026, 11, 11)}
        progress={{
          chat_index: 1,
          chat_total: 1,
          phase: 'loading',
          start_ms: Date.UTC(2026, 11, 11),
          oldest_ms: Date.UTC(2026, 4, 12),
          from_ms: Date.UTC(2026, 0, 1),
          percent: 64,
          reason: null,
          messages: 124,
        }}
      />
    </Modal>
  </FluentProvider>,
);
