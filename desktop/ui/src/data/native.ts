import { Channel, invoke } from '@tauri-apps/api/core';

export interface ConversationSummary {
  id: string;
  name: string;
  username: string | null;
  owner_id: string | null;
  is_group: boolean | null;
  records: number;
  participants: Record<string, string>;
}

export interface ConversationPreview extends ConversationSummary {
  importable: boolean;
}

export interface Preview {
  conversations: ConversationPreview[];
  rejected_records: number;
  rejected_responses: number;
  duplicate_records: number;
}

export interface BrowserChat {
  route: string | null;
  name: string;
  source_id?: string | null;
  username?: string | null;
  is_group?: boolean | null;
}
export interface HistorySelection {
  targets: BrowserChat[];
  from_ms: number;
  until_ms: number;
}
export interface LoadOutcome {
  target_key: string;
  source_id: string | null;
  reason: string;
  messages: number;
}
export interface BrowserCapture {
  preview: Preview | null;
  chats: BrowserChat[];
  outcomes: LoadOutcome[];
  messages?: number;
  first_ms?: number | null;
  last_ms?: number | null;
}

export interface CaptureProgress {
  chat_index: number;
  chat_total: number;
  phase: 'opening' | 'loading' | 'paused' | 'complete' | 'partial';
  start_ms: number | null;
  oldest_ms: number | null;
  from_ms: number;
  percent: number | null;
  reason: string | null;
  messages?: number;
}

export interface ComparisonEntry {
  id: string;
  name: string;
  username: string | null;
  is_group: boolean | null;
  dashboard: DashboardData;
}

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
  conversations: number;
}

export interface ImportEvent {
  id: number;
  imported_at: number;
  added: number;
  updated: number;
  unchanged: number;
}

export interface ActivityMonth {
  /** Day/week start (YYYY-MM-DD) or month (YYYY-MM). */
  bucket: string;
  sent: number;
  received: number;
  reactions_by_me: number;
  reactions_by_friend: number;
  messages: number;
}

export type Granularity = 'day' | 'week' | 'month';

export interface ReactionType {
  emoji: string;
  count: number;
}

export interface DashboardData {
  activity: ActivityMonth[];
  reactions_by_me_types: ReactionType[];
  reactions_by_friend_types: ReactionType[];
  totals: {
    total: number;
    sent: number;
    received: number;
    reaction_rate: number | null;
    reactions_by_me: number;
    reactions_by_friend: number;
  };
  records: number;
  text_messages: number;
  system_messages: number;
  coverage: {
    first_ms: number | null;
    last_ms: number | null;
  };
}

export interface Message {
  id: string;
  sender_id: string;
  sender_name: string | null;
  timestamp_ms: number;
  text: string | null;
  kind: 'text' | 'reel' | 'share' | 'image' | 'system' | 'unknown';
  shared_url: string | null;
  reactions: {
    sender_id: string;
    emoji: string;
    timestamp_ms: number | null;
  }[];
}

export interface MessagePage {
  rows: Message[];
  total: number;
  page: number;
  page_size: number;
}

export type Period =
  | 'all'
  | 'last3'
  | 'month'
  | 'year'
  | { custom: { from: string; through: string } };

export function isDesktop(): boolean {
  return '__TAURI_INTERNALS__' in window;
}

export type AiProvider =
  'open_ai' | 'deep_seek' | 'open_code_go' | 'giga_chat' | 'yandex' | 'custom';

export interface AiSettingsView {
  provider: AiProvider;
  model: string;
  base_url: string;
  folder_id: string | null;
  enabled: boolean;
  configured: boolean;
}

export interface AiSettingsInput {
  provider: AiProvider;
  model?: string;
  base_url?: string;
  folder_id?: string;
  enabled: boolean;
  api_key?: string;
}

export interface AiAnalysis {
  provider: string;
  model: string;
  text: string;
}

export interface AnalysisSummary {
  id: number;
  kind: 'conversation' | 'comparison';
  conversation_id: string | null;
  created_at: number;
  provider: string;
  model: string;
  period: string;
  granularity: string;
  characters: number;
}

export interface AnalysisRecord {
  id: number;
  kind: 'conversation' | 'comparison';
  conversation_id: string | null;
  targets: string[];
  period: string;
  timezone: string;
  granularity: string;
  provider: string;
  model: string;
  body: string;
  created_at: number;
}

export const native = {
  chooseHar: () => invoke<Preview | null>('choose_har'),
  collectHistory: (
    selection?: HistorySelection,
    onProgress?: (progress: CaptureProgress) => void,
  ) => {
    const channel = new Channel<CaptureProgress>();
    channel.onmessage = (progress) => onProgress?.(progress);
    return invoke<BrowserCapture>('collect_history', {
      selection: selection ?? null,
      onProgress: channel,
    });
  },
  stopCollect: () => invoke<void>('stop_collect'),
  pauseCollect: () => invoke<void>('pause_collect'),
  resumeCollect: () => invoke<void>('resume_collect'),
  discardPreview: () => invoke<void>('discard_preview'),
  importSelected: (ids: string[]) =>
    invoke<ImportResult>('import_selected', { ids }),
  listConversations: () => invoke<ConversationSummary[]>('list_conversations'),
  dashboard: (
    id: string,
    period: Period,
    timezone: string,
    granularity: Granularity,
  ) =>
    invoke<DashboardData>('get_dashboard', {
      id,
      period,
      timezone,
      granularity,
    }),
  compare: (
    ids: string[],
    period: Period,
    timezone: string,
    granularity: Granularity,
  ) =>
    invoke<ComparisonEntry[]>('compare_conversations', {
      ids,
      period,
      timezone,
      granularity,
    }),
  messagePage: (id: string, page: number, pageSize: number) =>
    invoke<MessagePage>('get_message_page', { id, page, pageSize }),
  deleteConversation: (id: string) =>
    invoke<void>('delete_conversation', { id }),
  importHistory: (id: string) => invoke<ImportEvent[]>('get_imports', { id }),
  aiSettings: () => invoke<AiSettingsView>('ai_settings'),
  saveAiSettings: (input: AiSettingsInput) =>
    invoke<AiSettingsView>('save_ai_settings', { input }),
  clearAiSettings: () => invoke<void>('clear_ai_settings'),
  analyzeConversation: (
    id: string,
    period: Period,
    timezone: string,
    granularity: Granularity,
  ) =>
    invoke<AnalysisRecord>('analyze_conversation', {
      id,
      period,
      timezone,
      granularity,
    }),
  analyzeComparison: (
    ids: string[],
    period: Period,
    timezone: string,
    granularity: Granularity,
  ) =>
    invoke<AnalysisRecord>('analyze_comparison', {
      ids,
      period,
      timezone,
      granularity,
    }),
  listAnalyses: (conversationId?: string | null, kind?: 'conversation' | 'comparison') =>
    invoke<AnalysisSummary[]>('list_analyses', {
      conversationId: conversationId ?? null,
      kind: kind ?? null,
    }),
  getAnalysis: (id: number) => invoke<AnalysisRecord>('get_analysis', { id }),
  deleteAnalysis: (id: number) => invoke<void>('delete_analysis', { id }),
};
