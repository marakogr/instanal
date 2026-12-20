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
  phase:
    | 'opening'
    | 'loading'
    | 'login'
    | 'manual'
    | 'paused'
    | 'complete'
    | 'partial';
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

export interface ComparisonReelProfile {
  conversation_id: string;
  topics: ReelShareCount[];
  with_topic: number;
  total: number;
}

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
  conversations: number;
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

export interface PeakDay {
  date: string;
  total: number;
  sent: number;
  received: number;
}

export interface PeakMonth {
  bucket: string;
  total: number;
  sent: number;
  received: number;
}

export interface WeekdayActivity {
  weekday: string;
  sent: number;
  received: number;
  reactions: number;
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
    reaction_rate_incoming?: number | null;
    reactions_by_me: number;
    reactions_by_friend: number;
    active_days?: number;
    covered_days?: number;
    avg_per_active_day?: number | null;
    avg_per_day?: number | null;
  };
  records: number;
  text_messages: number;
  text_messages_sent?: number;
  text_messages_received?: number;
  system_messages: number;
  coverage: {
    first_ms: number | null;
    last_ms: number | null;
  };
  peak_day?: PeakDay | null;
  peak_month?: PeakMonth | null;
  weekdays?: WeekdayActivity[];
  hours?: number[];
  months_without_owner_reactions?: string[];
  months_without_friend_reactions?: string[];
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

export interface UpdateStatus {
  current_version: string;
  configured: boolean;
  auto_check: boolean;
  available_version: string | null;
  notes: string | null;
  last_error: string | null;
}

export type AnalysisMode = 'brief' | 'detailed';
export type ExportFormat = 'docx' | 'pdf';

export interface AnalysisSummary {
  id: number;
  kind: 'conversation' | 'comparison';
  conversation_id: string | null;
  mode: AnalysisMode;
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
  mode: AnalysisMode;
  period: string;
  timezone: string;
  granularity: string;
  provider: string;
  model: string;
  body: string;
  created_at: number;
}

export const native = {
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
  aiSettings: () => invoke<AiSettingsView>('ai_settings'),
  saveAiSettings: (input: AiSettingsInput) =>
    invoke<AiSettingsView>('save_ai_settings', { input }),
  clearAiSettings: () => invoke<void>('clear_ai_settings'),
  updateStatus: () => invoke<UpdateStatus>('update_status'),
  checkUpdates: () => invoke<UpdateStatus>('update_check'),
  installUpdate: () => invoke<UpdateStatus>('update_install'),
  setUpdateAutoCheck: (enabled: boolean) =>
    invoke<UpdateStatus>('set_update_auto_check', { enabled }),
  analyzeConversation: (
    id: string,
    period: Period,
    timezone: string,
    granularity: Granularity,
    mode: AnalysisMode,
    language: string,
  ) =>
    invoke<AnalysisRecord>('analyze_conversation', {
      id,
      period,
      timezone,
      granularity,
      mode,
      language,
    }),
  analyzeComparison: (
    ids: string[],
    period: Period,
    timezone: string,
    granularity: Granularity,
    mode: AnalysisMode,
    language: string,
  ) =>
    invoke<AnalysisRecord>('analyze_comparison', {
      ids,
      period,
      timezone,
      granularity,
      mode,
      language,
    }),
  listAnalyses: (
    conversationId?: string | null,
    kind?: 'conversation' | 'comparison',
  ) =>
    invoke<AnalysisSummary[]>('list_analyses', {
      conversationId: conversationId ?? null,
      kind: kind ?? null,
    }),
  getAnalysis: (id: number) => invoke<AnalysisRecord>('get_analysis', { id }),
  exportAnalysis: (id: number, format: ExportFormat) =>
    invoke<string | null>('export_analysis', { id, format }),
  createBackup: () => invoke<string | null>('create_backup'),
  restoreBackup: () => invoke<ImportResult | null>('restore_backup'),
  saveReport: (name: string, html: string) =>
    invoke<string | null>('save_report', { name, html }),
  deleteAnalysis: (id: number) => invoke<void>('delete_analysis', { id }),
  reelSettings: () => invoke<ReelSettings>('reel_settings'),
  saveReelSettings: (settings: ReelSettings) =>
    invoke<void>('save_reel_settings', { settings }),
  reelEstimate: (input: ReelScopeInput) =>
    invoke<ReelEstimate>('reel_estimate', {
      conversationId: input.conversationId,
      scope: input.scope,
      fromMs: input.from_ms,
      toMs: input.to_ms,
      limit: input.limit ?? null,
      maxReels: input.maxReels ?? null,
      maxCostUsd: input.maxCostUsd ?? null,
    }),
  reelAnalyze: (
    input: ReelScopeInput,
    onProgress?: (progress: ReelProgress) => void,
  ) => {
    const channel = new Channel<ReelProgress>();
    channel.onmessage = (progress) => onProgress?.(progress);
    return invoke<ReelRunSummary>('reel_analyze', {
      conversationId: input.conversationId,
      scope: input.scope,
      fromMs: input.from_ms,
      toMs: input.to_ms,
      limit: input.limit ?? null,
      maxReels: input.maxReels ?? null,
      maxCostUsd: input.maxCostUsd ?? null,
      language: input.language ?? 'ru',
      channel,
    });
  },
  reelPause: () => invoke<void>('reel_pause'),
  reelResume: () => invoke<void>('reel_resume'),
  reelStop: () => invoke<void>('reel_stop'),
  reelState: () => invoke<ReelProgress | null>('reel_state'),
  reelRunState: (conversationId: string) =>
    invoke<ReelRunState>('reel_run_state', { conversationId }),
  reelTools: () => invoke<ToolStatus>('reel_tools'),
  reelDownloadModel: (onProgress?: (progress: ModelProgress) => void) => {
    const channel = new Channel<ModelProgress>();
    channel.onmessage = (progress) => onProgress?.(progress);
    return invoke<void>('reel_download_model', { channel });
  },
  reelTopics: (conversationId: string, fromMs: number, toMs: number) =>
    invoke<ReelTopicCount[]>('reel_topics', {
      conversationId,
      fromMs,
      toMs,
    }),
  reelEntries: (
    conversationId: string,
    fromMs: number,
    toMs: number,
    topic?: string | null,
    limit = 100,
  ) =>
    invoke<ReelEntry[]>('reel_entries', {
      conversationId,
      fromMs,
      toMs,
      topic: topic ?? null,
      limit,
    }),
  reelInsights: (conversationId: string, fromMs: number, toMs: number) =>
    invoke<ReelInsights>('reel_insights', {
      conversationId,
      fromMs,
      toMs,
    }),
  reelDashboard: (
    conversationId: string,
    fromMs: number,
    toMs: number,
    timezone: string,
  ) =>
    invoke<ReelDashboard>('reel_dashboard', {
      conversationId,
      fromMs,
      toMs,
      timezone,
    }),
  reelDownload: (code: string) =>
    invoke<string | null>('reel_download', { code }),
  reelSearch: (
    conversationId: string,
    fromMs: number,
    toMs: number,
    query: string,
    limit = 100,
  ) =>
    invoke<ReelEntry[]>('reel_search', {
      conversationId,
      fromMs,
      toMs,
      query,
      limit,
    }),
  reelSemanticSearch: (
    conversationId: string,
    fromMs: number,
    toMs: number,
    query: string,
    limit = 30,
  ) =>
    invoke<ReelEntry[]>('reel_semantic_search', {
      conversationId,
      fromMs,
      toMs,
      query,
      limit,
    }),
  reelEmbedStatus: (conversationId: string) =>
    invoke<ReelEmbedStatus>('reel_embed_status', { conversationId }),
  reelDownloadEmbedModel: (
    onProgress?: (progress: ReelEmbedDownloadProgress) => void,
  ) => {
    const channel = new Channel<ReelEmbedDownloadProgress>();
    channel.onmessage = (progress) => onProgress?.(progress);
    return invoke<void>('reel_download_embed_model', { channel });
  },
  reelBuildEmbedIndex: (
    conversationId: string,
    onProgress?: (progress: ReelEmbedIndexProgress) => void,
  ) => {
    const channel = new Channel<ReelEmbedIndexProgress>();
    channel.onmessage = (progress) => onProgress?.(progress);
    return invoke<ReelEmbedIndexProgress>('reel_build_embed_index', {
      conversationId,
      channel,
    });
  },
};

export interface ReelSettings {
  enabled: boolean;
}

export type ReelStopReason =
  | 'complete'
  | 'budget'
  | 'cancelled'
  | 'rate_limited'
  | 'unauthorized'
  | 'tool_missing'
  | 'no_scope';

export type ReelPhase =
  | 'preparing'
  | 'downloading'
  | 'transcribing'
  | 'classifying'
  | 'cleanup'
  | 'complete';

export interface ReelProgress {
  phase: ReelPhase;
  done: number;
  total: number;
  ok: number;
  failed: number;
  unavailable: number;
  skipped: number;
  cost_milli_usd: number;
  stop_reason: ReelStopReason | null;
}

export interface ReelRunState {
  active: boolean;
  progress: ReelProgress | null;
}

export interface ReelEmbedStatus {
  model_present: boolean;
  indexed: number;
  total: number;
  built: boolean;
}

export interface ReelEmbedDownloadProgress {
  received: number;
  total: number;
}

export interface ReelEmbedIndexProgress {
  indexed: number;
  total: number;
  done: boolean;
}

export interface ReelRunSummary {
  total: number;
  ok: number;
  failed: number;
  unavailable: number;
  skipped: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  stop_reason: ReelStopReason;
}

export interface ReelEstimate {
  reels: number;
  total_reels: number;
  already_processed: number;
  pending_reels: number;
  retry_reels: number;
  limited: boolean;
  cost_per_reel_usd: number;
  expected_cost_usd: number;
  expected_seconds: number;
  expected_bytes: number;
  from_history: boolean;
}

export interface ReelTopicCount {
  topic: string;
  reels: number;
}

export interface ReelInsights {
  total: number;
  processed: number;
  with_topic: number;
  insufficient: number;
  failed: number;
  unavailable: number;
  pending: number;
  cost_usd: number;
}

export interface ReelShareCount {
  topic: string;
  reels_count: number;
}

export interface ReelTopicMonth {
  topic: string;
  month: string;
  reels_count: number;
}

export interface ReelTopicWeek {
  topic: string;
  week: string;
  reels_count: number;
}

export interface ReelTopicResponse {
  topic: string;
  sender: 'you' | 'friend';
  reels_count: number;
  with_reaction: number;
  with_reply: number;
}

export interface ReelDashboard {
  insights: ReelInsights;
  topic_share: ReelShareCount[];
  topic_by_month: ReelTopicMonth[];
  topic_by_week: ReelTopicWeek[];
  topic_response: ReelTopicResponse[];
}

export interface ReelEntry {
  code: string;
  topic: string | null;
  topics_secondary: string[];
  format: string | null;
  tone: string | null;
  summary: string | null;
  hypothesis: string | null;
  confidence: number | null;
  author: string | null;
  status: string;
  shared_at_ms: number;
}

export interface ReelScopeInput {
  conversationId: string;
  scope: 'last' | 'period' | 'new' | 'unclassified';
  from_ms: number;
  to_ms: number;
  limit?: number;
  maxReels?: number;
  maxCostUsd?: number;
  language?: string;
}

export interface ToolStatus {
  ytdlp: boolean;
  ffmpeg: boolean;
  whisper: boolean;
  model: boolean;
}

export interface ModelProgress {
  received: number;
  total: number;
}
