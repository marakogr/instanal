import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FluentProvider } from '@fluentui/react-components';
import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { ImportDialog } from '../../src/features/import/ImportDialog';
import type {
  BrowserCapture,
  CaptureProgress,
  HistorySelection,
} from '../../src/data/native';
import { darkTheme } from '../../src/app/theme';
import '../../src/fonts.css';
import '../../src/styles.css';

const chats = [
  { route: null, source_id: 'friend', name: 'Арина', username: 'arina.demo' },
  {
    route: null,
    source_id: 'duplicate',
    name: 'rezepov_v',
    username: 'rezepov_v',
  },
  { route: null, source_id: 'group', name: 'Общий чат', is_group: true },
  ...Array.from({ length: 12 }, (_, index) => ({
    route: null,
    source_id: `synthetic-${index}`,
    name: `Друг ${index + 1}`,
    username: `friend.${index + 1}`,
  })),
];
const calls: { command: string; targets?: number }[] = [];
let active: {
  resolve: (value: BrowserCapture) => void;
  channel: Channel<CaptureProgress>;
  selection: HistorySelection;
  messages: number;
  paused: boolean;
  timer: ReturnType<typeof setInterval>;
} | null = null;

function report() {
  if (!active) return;
  active.channel.onmessage({
    chat_index: 1,
    chat_total: 1,
    phase: active.paused ? 'paused' : 'loading',
    start_ms: new Date(2026, 11, 11).getTime(),
    oldest_ms: new Date(2026, 11, 5).getTime(),
    from_ms: active.selection.from_ms,
    percent: 1,
    reason: null,
    messages: active.messages,
  });
}

function finish(complete: boolean) {
  if (!active) return;
  const { selection, messages, resolve, timer } = active;
  clearInterval(timer);
  const target = selection.targets[0]!;
  resolve({
    chats: [],
    messages,
    first_ms: new Date(2026, 0, 1).getTime(),
    last_ms: new Date(2026, 11, 11).getTime(),
    outcomes: [
      {
        target_key: `source:${target.source_id}`,
        source_id: target.source_id ?? null,
        reason: complete ? 'date_reached' : 'cancelled',
        messages,
      },
    ],
    preview: {
      conversations: [
        {
          id: target.source_id!,
          name: target.name,
          username: target.username ?? null,
          owner_id: 'me',
          is_group: target.is_group ?? false,
          participants: {},
          records: messages,
          importable: true,
        },
      ],
      duplicate_records: 0,
      rejected_records: 0,
      rejected_responses: 0,
    },
  });
  active = null;
}

// Actual Tauri frontend API with an in-memory IPC backend; no real browser,
// credentials, files or Instagram requests are used by this fixture.
mockIPC((command, args) => {
  const selection = args?.selection as HistorySelection | null;
  calls.push({ command, targets: selection?.targets.length });
  switch (command) {
    case 'collect_history':
      if (!selection) return { chats, preview: null, outcomes: [] };
      if (selection.targets.length !== 1)
        throw new Error('Only one chat allowed');
      return new Promise<BrowserCapture>((resolve) => {
        const timer = setInterval(() => {
          if (active && !active.paused) {
            active.messages += 1;
            report();
          }
        }, 100);
        active = {
          resolve,
          timer,
          channel: args!.onProgress as Channel<CaptureProgress>,
          selection,
          messages: 124,
          paused: false,
        };
        report();
      });
    case 'pause_collect':
      if (active) {
        active.paused = true;
        report();
      }
      return;
    case 'resume_collect':
      if (active) {
        active.paused = false;
        report();
      }
      return;
    case 'stop_collect':
      finish(false);
      return;
    case 'discard_preview':
      return;
    case 'import_selected':
      return { added: 124, updated: 0, unchanged: 0, conversations: 1 };
    default:
      throw new Error(`Unexpected fixture command: ${command}`);
  }
});
Object.assign(window, {
  historyFixture: { calls, finish: () => finish(true) },
});

function Fixture() {
  const [open, setOpen] = useState(true);
  const [view, setView] = useState('Дашборд');
  return (
    <FluentProvider theme={darkTheme}>
      <main>
        <h1>{view}</h1>
      </main>
      <ImportDialog
        open={open}
        onOpenChange={setOpen}
        onImported={() => {}}
        onViewStatistics={() => setView('Статистика выбранного чата')}
      />
    </FluentProvider>
  );
}
const root = document.getElementById('root');
if (!root) throw new Error('Missing fixture root');
createRoot(root).render(<Fixture />);
