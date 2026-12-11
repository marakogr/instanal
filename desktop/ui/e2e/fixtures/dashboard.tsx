import { createRoot } from 'react-dom/client';
import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { App } from '../../src/app/App';
import { I18nProvider } from '../../src/i18n';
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

const params = new URLSearchParams(location.search);
const aiEnabled = params.has('ai');
const analysisRecord = {
  id: 1,
  kind: 'conversation',
  conversation_id: 'synthetic-arina',
  targets: ['synthetic-arina'],
  period: '"custom"',
  timezone: 'UTC',
  granularity: '"week"',
  provider: 'open_code_go',
  model: 'deepseek-v4.1-flash',
  body: '## Наблюдения\n\n- **Отправок** больше, чем получено.\n- Гипотеза: интерес к контенту выше взаимного.\n\n[источник](https://example.com)',
  created_at: Date.UTC(2026, 11, 11, 15, 0),
};

let conversations: ConversationSummary[] = params.has('empty')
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
    case 'ai_settings':
      return aiEnabled
        ? {
            provider: 'open_code_go',
            model: 'deepseek-v4.1-flash',
            base_url: 'https://opencode.ai/zen/go/v1',
            folder_id: null,
            enabled: true,
            configured: true,
          }
        : {
            provider: 'open_ai',
            model: 'gpt-4o-mini',
            base_url: 'https://api.openai.com/v1',
            folder_id: null,
            enabled: false,
            configured: false,
          };
    case 'save_ai_settings':
    case 'clear_ai_settings':
    case 'choose_har':
    case 'discard_preview':
      return null;
    case 'analyze_conversation':
    case 'analyze_comparison':
      return analysisRecord;
    case 'list_analyses':
      return aiEnabled
        ? [
            {
              id: analysisRecord.id,
              kind: args?.kind ?? 'conversation',
              conversation_id: args?.conversationId ?? null,
              created_at: analysisRecord.created_at,
              provider: analysisRecord.provider,
              model: analysisRecord.model,
              period: analysisRecord.period,
              granularity: analysisRecord.granularity,
              characters: analysisRecord.body.length,
            },
          ]
        : [];
    case 'get_analysis':
      return analysisRecord;
    case 'delete_analysis':
      return null;
    case 'delete_conversation':
      conversations = conversations.filter((item) => item.id !== args!.id);
      return;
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
localStorage.setItem('instanal.locale', 'ru');
createRoot(root).render(
  <I18nProvider>
    <App />
  </I18nProvider>,
);
