import { createRoot } from 'react-dom/client';
import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { App } from '../../src/app/App';
import {
  demoDashboard,
  demoMessagePage,
} from '../../src/features/friends/demo';
import type {
  CaptureProgress,
  ConversationSummary,
  Granularity,
  HistorySelection,
  Period,
} from '../../src/data/native';
import '../../src/fonts.css';
import '../../src/styles.css';

let conversations: ConversationSummary[] = new URLSearchParams(
  location.search,
).has('empty')
  ? []
  : [
      {
        id: 'synthetic-arina',
        name: 'Арина Демо',
        username: 'arina.demo',
        owner_id: 'me',
        is_group: false,
        records: 840,
        participants: {},
      },
      {
        id: 'synthetic-dima',
        name: 'Дмитрий Демо',
        username: 'dima.demo',
        owner_id: 'me',
        is_group: false,
        records: 840,
        participants: {},
      },
    ];
const calls: { command: string; args: unknown }[] = [];
// Only synthetic, in-memory IPC. No local database, Instagram, file picker or credentials.
mockIPC((command, args) => {
  calls.push({ command, args });
  switch (command) {
    case 'list_conversations':
      return conversations;
    case 'get_dashboard':
      return demoDashboard(
        args!.id === 'synthetic-arina' ? 'demo-alex' : 'demo-maria',
        args!.period as Period,
        args!.timezone as string,
        args!.granularity as Granularity,
      );
    case 'compare_conversations':
      return (args!.ids as string[]).map((id) => ({
        ...conversations.find((item) => item.id === id)!,
        dashboard: demoDashboard(
          id === 'synthetic-arina' ? 'demo-alex' : 'demo-maria',
          args!.period as Period,
          args!.timezone as string,
          args!.granularity as Granularity,
        ),
      }));
    case 'get_message_page':
      return demoMessagePage(
        'demo-alex',
        args!.page as number,
        args!.pageSize as number,
      );
    case 'get_imports':
      return [];
    case 'delete_conversation':
      conversations = conversations.filter((item) => item.id !== args!.id);
      return;
    case 'choose_har':
      return null;
    case 'collect_history': {
      const selection = args!.selection as HistorySelection | null;
      if (!selection)
        return {
          chats: conversations.map((item) => ({
            route: null,
            source_id: item.id,
            name: item.name,
            username: item.username,
          })),
          preview: null,
          outcomes: [],
        };
      const channel = args!.onProgress as Channel<CaptureProgress>;
      channel.onmessage({
        chat_index: 1,
        chat_total: 1,
        phase: 'loading',
        percent: 42,
        messages: 124,
        start_ms: Date.UTC(2026, 11, 11),
        oldest_ms: Date.UTC(2026, 4, 12),
        from_ms: selection.from_ms,
        reason: null,
      });
      return new Promise(() => {});
    }
    default:
      throw new Error(`Unexpected dashboard fixture command: ${command}`);
  }
});
Object.assign(window, { dashboardFixture: { calls } });
const root = document.getElementById('root');
if (!root) throw new Error('Fixture root missing');
createRoot(root).render(<App />);
