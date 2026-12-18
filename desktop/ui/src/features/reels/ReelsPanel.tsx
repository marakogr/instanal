import { Button, Input, Spinner, Switch } from '@fluentui/react-components';
import { ArrowDownload20Regular, Search20Regular } from '@fluentui/react-icons';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { confirmAction } from '../../data/confirm';
import {
  native,
  type ModelProgress,
  type ReelDashboard,
  type ReelEmbedDownloadProgress,
  type ReelEmbedIndexProgress,
  type ReelEmbedStatus,
  type ReelEntry,
  type ReelEstimate,
  type ReelProgress,
  type ReelScopeInput,
  type ReelSettings,
  type ReelShareCount,
  type ToolStatus,
} from '../../data/native';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/messages';
import './reels.css';
import { ReelDonut } from './ReelDonut';
import { ReelResponse } from './ReelResponse';
import { ReelTopicTrend } from './ReelTopicTrend';
import {
  formatPeriodRange,
  formatWeek,
  humanizeTopic,
  partialWeeks,
  todayInZone,
  weeksBetween,
  zonedDayEndMs,
  zonedDayStartMs,
  type TrendBucket,
  type ZonedDateParts,
} from './labels';

type PeriodChoice = 'month' | 'year' | 'all' | 'custom' | 'last';
type SearchMode = 'text' | 'semantic';

const RUN_MAX_REELS = 500;
const RUN_MAX_COST_USD = 0.5;
const SEARCH_MODE_STORAGE_KEY = 'instanal.reel-search-mode';

function loadSearchMode(): SearchMode {
  try {
    return window.localStorage.getItem(SEARCH_MODE_STORAGE_KEY) === 'semantic'
      ? 'semantic'
      : 'text';
  } catch {
    return 'text';
  }
}

function dateInputValue(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseDateInput(value: string): ZonedDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function allTimeRange(timeZone: string): { from_ms: number; to_ms: number } {
  const today = todayInZone(timeZone);
  return {
    from_ms: zonedDayStartMs(timeZone, 1970, 1, 1),
    to_ms: zonedDayEndMs(timeZone, today.year, today.month, today.day),
  };
}

function rangeForChoice(
  choice: PeriodChoice,
  customFrom: string,
  customTo: string,
  timeZone: string,
): { from_ms: number; to_ms: number } | null {
  const today = todayInZone(timeZone);
  if (choice === 'month') {
    return {
      from_ms: zonedDayStartMs(timeZone, today.year, today.month, 1),
      to_ms: zonedDayEndMs(timeZone, today.year, today.month, today.day),
    };
  }
  if (choice === 'year') {
    return {
      from_ms: zonedDayStartMs(timeZone, today.year, 1, 1),
      to_ms: zonedDayEndMs(timeZone, today.year, today.month, today.day),
    };
  }
  if (choice === 'all' || choice === 'last') return allTimeRange(timeZone);
  const from = parseDateInput(customFrom);
  const to = parseDateInput(customTo);
  if (!from || !to) return null;
  const fromMs = zonedDayStartMs(timeZone, from.year, from.month, from.day);
  const toMs = zonedDayEndMs(timeZone, to.year, to.month, to.day);
  return fromMs <= toMs ? { from_ms: fromMs, to_ms: toMs } : null;
}

function formatMoney(value: number): string {
  return `$${value.toFixed(value < 0.01 ? 4 : 2)}`;
}

function formatDuration(seconds: number, locale: string): string {
  const format = (unit: 'second' | 'minute' | 'hour', value: number) =>
    new Intl.NumberFormat(locale, {
      style: 'unit',
      unit,
      unitDisplay: 'narrow',
      maximumFractionDigits: 1,
    }).format(value);
  if (seconds < 90) return format('second', Math.round(seconds));
  if (seconds < 3600) return format('minute', Math.round(seconds / 60));
  return format('hour', Math.round(seconds / 360) / 10);
}

function formatTraffic(bytes: number, locale: string): string {
  const format = (unit: 'kilobyte' | 'megabyte' | 'gigabyte', value: number) =>
    new Intl.NumberFormat(locale, {
      style: 'unit',
      unit,
      unitDisplay: 'narrow',
      maximumFractionDigits: 1,
    }).format(value);
  if (bytes < 1_000_000) return format('kilobyte', Math.round(bytes / 1000));
  if (bytes < 1_000_000_000) return format('megabyte', Math.round(bytes / 100_000) / 10);
  return format('gigabyte', Math.round(bytes / 100_000_000) / 10);
}

interface ReelsPanelProps {
  conversationId: string;
  friendName?: string;
  timezone?: string;
}

export function ReelsPanel({
  conversationId,
  friendName = '',
  timezone,
}: ReelsPanelProps) {
  const { t, locale } = useI18n();
  const tr = (key: string) => t(key as MessageKey);
  const resolvedTimezone =
    timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  const [settings, setSettings] = useState<ReelSettings | null>(null);
  const [choice, setChoice] = useState<PeriodChoice>('month');
  const [customFrom, setCustomFrom] = useState(() => {
    const now = new Date();
    return dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [customTo, setCustomTo] = useState(() => dateInputValue(new Date()));
  const [limit, setLimit] = useState('10');
  const [estimate, setEstimate] = useState<ReelEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateTick, setEstimateTick] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [progress, setProgress] = useState<ReelProgress | null>(null);
  const [stateLoaded, setStateLoaded] = useState(false);
  const [runActiveElsewhere, setRunActiveElsewhere] = useState(false);
  const [paused, setPaused] = useState(false);
  const [dashboard, setDashboard] = useState<ReelDashboard | null>(null);
  const [entries, setEntries] = useState<ReelEntry[]>([]);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [topicOrder, setTopicOrder] = useState<string[]>([]);
  const [showSingles, setShowSingles] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState<SearchMode>(loadSearchMode);
  const [searchResults, setSearchResults] = useState<ReelEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [embedStatus, setEmbedStatus] = useState<ReelEmbedStatus | null>(null);
  const [embedDownload, setEmbedDownload] =
    useState<ReelEmbedDownloadProgress | null>(null);
  const [embedIndex, setEmbedIndex] = useState<ReelEmbedIndexProgress | null>(
    null,
  );
  const [embedBusy, setEmbedBusy] = useState<'download' | 'index' | null>(null);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const conversationRef = useRef(conversationId);
  conversationRef.current = conversationId;
  const [busy, setBusy] = useState(false);
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [model, setModel] = useState<ModelProgress | null>(null);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});

  const parsedLimit = Math.min(10_000, Math.max(1, Math.round(Number(limit) || 10)));
  const range = useMemo(
    () => rangeForChoice(choice, customFrom, customTo, resolvedTimezone),
    [choice, customFrom, customTo, resolvedTimezone],
  );
  const trimmedQuery = searchQuery.trim();

  const scopeInput = useMemo<ReelScopeInput | null>(() => {
    if (!range) return null;
    return {
      conversationId,
      scope: choice === 'last' ? 'last' : 'period',
      from_ms: range.from_ms,
      to_ms: range.to_ms,
      limit: choice === 'last' ? parsedLimit : undefined,
      maxReels: RUN_MAX_REELS,
      maxCostUsd: RUN_MAX_COST_USD,
    };
  }, [conversationId, choice, range, parsedLimit]);

  const running = progress !== null && progress.stop_reason === null;
  const missingTools =
    tools !== null && (!tools.ytdlp || !tools.ffmpeg || !tools.whisper);

  const formatDate = useCallback(
    (ms: number) =>
      new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: resolvedTimezone,
      }).format(new Date(ms)),
    [locale, resolvedTimezone],
  );

  const loadRunState = useCallback(async () => {
    try {
      const next = await native.reelRunState(conversationId);
      setProgress(next.progress);
      setRunActiveElsewhere(next.active && next.progress === null);
      return { active: next.active };
    } catch {
      // Older running builds expose only the process-wide state.
      const legacy = await native.reelState();
      setProgress(legacy);
      setRunActiveElsewhere(false);
      return { active: legacy !== null && legacy.stop_reason === null };
    }
  }, [conversationId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await native.reelSettings();
        if (!cancelled) setSettings(loaded);
      } catch {
        if (!cancelled) setError(t('reels.failed'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, searchMode);
    } catch {
      // Storage can be unavailable in hardened WebViews.
    }
  }, [searchMode]);

  useEffect(() => {
    if (!settings?.enabled) {
      setEmbedStatus(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const next = await native.reelEmbedStatus(conversationId);
        if (!cancelled) setEmbedStatus(next);
      } catch {
        // Older running builds do not expose the semantic commands yet.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settings?.enabled, conversationId, refreshTick]);

  useEffect(() => {
    setDashboard(null);
    setEntries([]);
    setSelectedTopic(null);
    setTopicOrder([]);
    setSearchQuery('');
    setSearchResults([]);
    setDownloadErrors({});
    setDownloading(new Set());
    setRunActiveElsewhere(false);
    setEmbedStatus(null);
    setEmbedDownload(null);
    setEmbedIndex(null);
    setEmbedBusy(null);
    setEmbedError(null);
  }, [conversationId]);

  useEffect(() => {
    if (!settings?.enabled) {
      setStateLoaded(false);
      return;
    }
    let cancelled = false;
    setStateLoaded(false);
    void (async () => {
      try {
        const [nextTools] = await Promise.all([
          native.reelTools(),
          loadRunState(),
        ]);
        if (!cancelled) setTools(nextTools);
      } catch {
        if (!cancelled) setError(t('reels.failed'));
      } finally {
        if (!cancelled) setStateLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settings?.enabled, conversationId, loadRunState, t]);

  // The run lives in the Rust process. Poll the scoped state while a run is
  // active anywhere so a reopened tab reattaches, a foreign chat only sees a
  // notice, and results refresh when the run finishes.
  useEffect(() => {
    if (!settings?.enabled || (!running && !runActiveElsewhere)) return;
    let cancelled = false;
    let wasActive = true;
    const timer = window.setInterval(() => {
      void loadRunState().then((result) => {
        if (cancelled) return;
        if (wasActive && !result.active) {
          wasActive = false;
          setPaused(false);
          setEstimateTick((value) => value + 1);
          setRefreshTick((value) => value + 1);
        } else if (result.active) {
          wasActive = true;
        }
      });
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [settings?.enabled, running, runActiveElsewhere, loadRunState]);

  useEffect(() => {
    if (!settings?.enabled || !range) {
      setDashboard(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const next = await native.reelDashboard(
          conversationId,
          range.from_ms,
          range.to_ms,
          resolvedTimezone,
        );
        if (cancelled) return;
        setDashboard(next);
        setTopicOrder(next.topic_share.map((item) => item.topic));
        setSelectedTopic((current) =>
          current && next.topic_share.some((item) => item.topic === current)
            ? current
            : (next.topic_share[0]?.topic ?? null),
        );
      } catch {
        if (!cancelled) setError(t('reels.failed'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    settings?.enabled,
    conversationId,
    range,
    resolvedTimezone,
    refreshTick,
    t,
  ]);

  useEffect(() => {
    if (!settings?.enabled || !range || !selectedTopic || trimmedQuery) {
      setEntries([]);
      return;
    }
    let cancelled = false;
    setEntries([]);
    void native
      .reelEntries(conversationId, range.from_ms, range.to_ms, selectedTopic, 200)
      .then((next) => {
        if (!cancelled) setEntries(next);
      })
      .catch(() => {
        if (!cancelled) setError(t('reels.failed'));
      });
    return () => {
      cancelled = true;
    };
  }, [
    settings?.enabled,
    conversationId,
    range,
    selectedTopic,
    trimmedQuery,
    refreshTick,
    t,
  ]);

  useEffect(() => {
    if (!settings?.enabled || !range || !trimmedQuery) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    if (
      searchMode === 'semantic' &&
      (!embedStatus?.model_present ||
        !embedStatus.built ||
        embedStatus.indexed === 0)
    ) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next =
            searchMode === 'semantic'
              ? await native.reelSemanticSearch(
                  conversationId,
                  range.from_ms,
                  range.to_ms,
                  trimmedQuery,
                  30,
                )
              : await native.reelSearch(
                  conversationId,
                  range.from_ms,
                  range.to_ms,
                  trimmedQuery,
                  100,
                );
          if (!cancelled) setSearchResults(next);
        } catch {
          if (!cancelled) {
            setSearchResults([]);
            setError(t('reels.failed'));
          }
        } finally {
          if (!cancelled) setSearching(false);
        }
      })();
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    settings?.enabled,
    conversationId,
    range,
    trimmedQuery,
    refreshTick,
    searchMode,
    embedStatus?.model_present,
    embedStatus?.built,
    embedStatus?.indexed,
    t,
  ]);

  useEffect(() => {
    if (!settings?.enabled || !scopeInput || !range) {
      setEstimate(null);
      setEstimating(false);
      return;
    }
    let cancelled = false;
    setEstimating(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await native.reelEstimate(scopeInput);
          if (!cancelled) setEstimate(next);
        } catch {
          if (!cancelled) {
            setEstimate(null);
            setError(t('reels.failed'));
          }
        } finally {
          if (!cancelled) setEstimating(false);
        }
      })();
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [settings?.enabled, scopeInput, range, estimateTick, t]);

  const updateSettings = async (next: ReelSettings) => {
    setSettings(next);
    setError(null);
    try {
      await native.saveReelSettings(next);
    } catch {
      setError(t('reels.failed'));
    }
  };

  const start = async () => {
    if (
      !stateLoaded ||
      runActiveElsewhere ||
      !scopeInput ||
      !estimate ||
      estimate.reels === 0
    ) {
      return;
    }
    setError(null);
    setPaused(false);
    setProgress(null);
    setRunActiveElsewhere(false);
    setBusy(true);
    try {
      await native.reelAnalyze(scopeInput, setProgress);
      const nextProgress = await native.reelState();
      setProgress(nextProgress);
      setPaused(false);
      setEstimateTick((value) => value + 1);
      setRefreshTick((value) => value + 1);
    } catch (failure) {
      setError(errorText(String(failure), tr));
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async () => {
    try {
      if (paused) await native.reelResume();
      else await native.reelPause();
      setPaused((value) => !value);
      setProgress(await native.reelState());
    } catch {
      setError(t('reels.failed'));
    }
  };

  const stop = async () => {
    if (!confirmAction(t('reels.stopConfirm'))) return;
    try {
      await native.reelStop();
      setPaused(false);
      setProgress(await native.reelState());
    } catch {
      setError(t('reels.failed'));
    }
  };

  const downloadModel = async () => {
    setError(null);
    try {
      await native.reelDownloadModel(setModel);
      setTools(await native.reelTools());
    } catch {
      setError(t('reels.failed'));
    }
  };

  const refreshEmbedStatus = async (target: string) => {
    try {
      const next = await native.reelEmbedStatus(target);
      if (conversationRef.current === target) setEmbedStatus(next);
      return next;
    } catch {
      return null;
    }
  };

  const runEmbedIndex = async (continueAfterDownload = false) => {
    if (!continueAfterDownload && embedBusy) return;
    const target = conversationId;
    setEmbedError(null);
    setEmbedBusy('index');
    setEmbedIndex(null);
    try {
      const result = await native.reelBuildEmbedIndex(
        target,
        (progress) => {
          if (conversationRef.current === target) setEmbedIndex(progress);
        },
      );
      if (conversationRef.current !== target) return;
      const next = await refreshEmbedStatus(target);
      if (conversationRef.current !== target) return;
      if (!next) {
        setEmbedStatus({
          model_present: true,
          indexed: result.indexed,
          total: result.total,
          built: true,
        });
      }
      setEmbedIndex(result);
    } catch {
      if (conversationRef.current === target) {
        setEmbedError(t('reels.embed.failed'));
        await refreshEmbedStatus(target);
      }
    } finally {
      if (conversationRef.current === target) setEmbedBusy(null);
    }
  };

  const downloadEmbedModel = async () => {
    if (embedBusy) return;
    const target = conversationId;
    setEmbedError(null);
    setEmbedDownload({ received: 0, total: 0 });
    setEmbedBusy('download');
    try {
      await native.reelDownloadEmbedModel((progress) => {
        if (conversationRef.current === target) setEmbedDownload(progress);
      });
      if (conversationRef.current !== target) {
        await refreshEmbedStatus(conversationRef.current);
        return;
      }
      const next = await refreshEmbedStatus(target);
      if (conversationRef.current !== target) return;
      if (next && next.total > 0 && (!next.built || next.indexed < next.total)) {
        await runEmbedIndex(true);
      }
    } catch {
      if (conversationRef.current === target) {
        setEmbedError(t('reels.embed.failed'));
        await refreshEmbedStatus(target);
      }
    } finally {
      if (conversationRef.current === target) {
        setEmbedDownload(null);
        setEmbedBusy((current) => (current === 'download' ? null : current));
      }
    }
  };

  const download = async (code: string) => {
    if (downloading.has(code)) return;
    setDownloading((current) => new Set(current).add(code));
    setDownloadErrors((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
    try {
      await native.reelDownload(code);
    } catch (failure) {
      setDownloadErrors((current) => ({
        ...current,
        [code]: downloadErrorText(String(failure), t),
      }));
    } finally {
      setDownloading((current) => {
        const next = new Set(current);
        next.delete(code);
        return next;
      });
    }
  };

  const promoteTopic = (topic: string) => {
    setTopicOrder((current) => [
      topic,
      ...current.filter((item) => item !== topic),
    ]);
  };

  const openTopic = (topic: string) => {
    setSelectedTopic(topic);
    promoteTopic(topic);
    setSearchQuery('');
    const share = dashboard?.topic_share.find((item) => item.topic === topic);
    if (share && share.reels_count <= 1) setShowSingles(true);
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.requestAnimationFrame?.(() => {
      document.getElementById('reel-topics-section')?.scrollIntoView?.({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  };

  const chartWeeks = useMemo(() => {
    if (!range) return [];
    const generated = weeksBetween(range.from_ms, range.to_ms, resolvedTimezone);
    if (generated.length > 0 && generated.length < 200) return generated;
    return Array.from(
      new Set((dashboard?.topic_by_week ?? []).map((row) => row.week)),
    ).sort();
  }, [range, dashboard, resolvedTimezone]);

  const chartPartial = useMemo(() => {
    if (!range) return new Set<string>();
    const partial = partialWeeks(range.from_ms, range.to_ms, resolvedTimezone);
    const present = new Set(chartWeeks);
    const filtered = new Set(
      Array.from(partial).filter((week) => present.has(week)),
    );
    if (filtered.size === 0 && chartWeeks.length > 0) {
      const last = chartWeeks[chartWeeks.length - 1];
      if (last && partial.has(last)) filtered.add(last);
    }
    return filtered;
  }, [range, chartWeeks, resolvedTimezone]);

  const partialLabel = useMemo(() => {
    if (!range || chartPartial.size === 0) return '';
    return Array.from(chartPartial)
      .sort()
      .map((week) => formatWeek(week, locale, resolvedTimezone))
      .join(', ');
  }, [range, chartPartial, locale, resolvedTimezone]);

  const trendRows = useMemo<TrendBucket[]>(
    () =>
      (dashboard?.topic_by_week ?? []).map((row) => ({
        topic: row.topic,
        bucket: row.week,
        reels_count: row.reels_count,
      })),
    [dashboard],
  );

  if (!settings) {
    return (
      <section className="analysis-panel">
        <Spinner size="tiny" />
      </section>
    );
  }

  if (!settings.enabled) {
    return (
      <section className="analysis-panel reel-panel" aria-label={t('reels.title')}>
        <label className="settings-field">
          <Switch
            checked={settings.enabled}
            onChange={(_, data) =>
              void updateSettings({ ...settings, enabled: data.checked })
            }
            label={t('reels.enable')}
          />
          <span className="history-note">{t('reels.enableHint')}</span>
        </label>
      </section>
    );
  }

  const insights = dashboard?.insights ?? null;
  const shares = dashboard?.topic_share ?? [];
  const hasResults = Boolean(
    insights &&
      (insights.processed > 0 || insights.failed > 0 || insights.unavailable > 0),
  );
  const remaining = insights
    ? insights.pending + insights.failed + insights.unavailable
    : 0;
  const coverage =
    insights && insights.total > 0
      ? Math.round((insights.processed / insights.total) * 100)
      : 0;
  const topicTotal = Math.max(
    1,
    shares.reduce((sum, item) => sum + item.reels_count, 0),
  );
  const maxTopicCount = Math.max(1, ...shares.map((item) => item.reels_count));
  const selectedShare = shares.find((item) => item.topic === selectedTopic);
  const selectedSharePercent = selectedShare
    ? Math.round((selectedShare.reels_count / topicTotal) * 1000) / 10
    : 0;
  const canStart = Boolean(
    stateLoaded &&
      estimate &&
      estimate.reels > 0 &&
      !missingTools &&
      !busy &&
      !running &&
      !runActiveElsewhere,
  );
  const progressPercent =
    progress && progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0;
  const showProgress = progress !== null && progress.stop_reason === null;
  const semanticUsable =
    searchMode === 'text' ||
    Boolean(
      embedStatus?.model_present &&
        embedStatus.built &&
        embedStatus.indexed > 0,
    );
  const embedDownloadPercent =
    embedDownload && embedDownload.total > 0
      ? Math.min(100, Math.round((embedDownload.received / embedDownload.total) * 100))
      : 0;
  const embedIndexPercent =
    embedIndex && embedIndex.total > 0
      ? Math.min(100, Math.round((embedIndex.indexed / embedIndex.total) * 100))
      : 0;

  const choiceLabel = (item: PeriodChoice) => {
    if (item === 'month') return t('reels.preset.month');
    if (item === 'year') return t('reels.preset.year');
    if (item === 'all') return t('reels.preset.all');
    if (item === 'custom') return t('reels.preset.custom');
    return t('reels.scope.last');
  };
  const periodLabel = !range
    ? t('reels.invalidRange')
    : choice === 'all'
      ? t('reels.period.allRange')
      : choice === 'last'
        ? t('reels.period.lastCount', { count: parsedLimit })
        : formatPeriodRange(
            range.from_ms,
            range.to_ms,
            locale,
            resolvedTimezone,
          );
  const partialCaption = partialLabel
    ? t('reels.trend.partialNote', { months: partialLabel })
    : '';

  const searchLower = trimmedQuery.toLocaleLowerCase(locale);
  const visibleShares = shares.filter((item) => {
    if (!searchLower) return true;
    const label = humanizeTopic(item.topic).toLocaleLowerCase(locale);
    return (
      label.includes(searchLower) ||
      item.topic.toLocaleLowerCase(locale).includes(searchLower) ||
      searchResults.some((entry) => entry.topic === item.topic)
    );
  });
  const orderIndex = new Map(
    topicOrder.map((topic, index) => [topic, index] as const),
  );
  const byPromotedOrder = (left: ReelShareCount, right: ReelShareCount) =>
    (orderIndex.get(left.topic) ?? Number.MAX_SAFE_INTEGER) -
    (orderIndex.get(right.topic) ?? Number.MAX_SAFE_INTEGER);
  const regularTopics = visibleShares
    .filter((item) => item.reels_count > 1)
    .sort(byPromotedOrder);
  const singleTopics = visibleShares
    .filter((item) => item.reels_count === 1)
    .sort(byPromotedOrder);
  const topicsEmptyText = trimmedQuery
    ? t('reels.searchEmpty')
    : t('reels.allTopics.empty');
  const feedContext = trimmedQuery
    ? `q:${searchMode}:${trimmedQuery}`
    : `t:${selectedTopic ?? ''}`;

  const renderEntryCard = (entry: ReelEntry, index = 0) => {
    const secondary = entry.topics_secondary
      .filter((topic) => topic !== entry.topic)
      .slice(0, 2);
    const isDownloading = downloading.has(entry.code);
    const downloadError = downloadErrors[entry.code];
    return (
      <article
        className="reel-feed-card"
        key={`${feedContext}:${entry.code}`}
        style={{ animationDelay: `${Math.min(index, 12) * 110}ms` }}
      >
        <div className="reel-feed-head">
          <div className="reel-badges">
            {entry.topic ? (
              <span className="reel-badge reel-badge--topic">
                {humanizeTopic(entry.topic)}
              </span>
            ) : (
              <span className="reel-badge reel-badge--muted">
                {tr(`reels.entry.${entry.status}`)}
              </span>
            )}
            {secondary.map((topic) => (
              <span className="reel-badge" key={topic}>
                {humanizeTopic(topic)}
              </span>
            ))}
          </div>
          <span className="history-note">{formatDate(entry.shared_at_ms)}</span>
        </div>
        {entry.summary && <p className="reel-feed-summary">{entry.summary}</p>}
        {entry.hypothesis && (
          <p className="reel-feed-hypothesis">
            <strong>{t('reels.whyShared')}:</strong> {entry.hypothesis}
          </p>
        )}
        <div className="reel-feed-foot">
          <span>{entry.author ?? t('reels.unknownAuthor')}</span>
          <span className="reel-card-actions">
            <a
              href={`https://www.instagram.com/reel/${entry.code}/`}
              target="_blank"
              rel="noreferrer"
            >
              {t('reels.openReel')} ↗
            </a>
            <button
              type="button"
              className="reel-download"
              disabled={isDownloading}
              title={t('reels.card.download')}
              aria-label={`${t('reels.card.download')}: ${entry.topic ? humanizeTopic(entry.topic) : entry.code}`}
              onClick={() => void download(entry.code)}
            >
              <ArrowDownload20Regular aria-hidden="true" />
              <span>
                {isDownloading
                  ? t('reels.card.downloading')
                  : t('reels.card.download')}
              </span>
            </button>
          </span>
        </div>
        {downloadError && (
          <p className="reel-download-error" role="alert">
            {downloadError}
          </p>
        )}
      </article>
    );
  };

  return (
    <section className="analysis-panel reel-panel" aria-label={t('reels.title')}>
      {missingTools && <p className="form-error">{t('reels.toolsMissing')}</p>}
      {tools && !tools.model && (
        <div className="reel-actions">
          <Button appearance="secondary" onClick={() => void downloadModel()}>
            {t('reels.modelDownload')}
          </Button>
          <span className="history-note">
            {model && model.total > 0
              ? `${t('reels.modelDownloading')}: ${Math.round((model.received / model.total) * 100)}%`
              : t('reels.modelMissing')}
          </span>
        </div>
      )}

      <section className="reel-card reel-setup" aria-label={t('reels.period.title')}>
        <div className="reel-card-title">{t('reels.period.title')}</div>
        <div
          className="reel-period-chips"
          role="group"
          aria-label={t('reels.period.title')}
        >
          {(
            ['month', 'year', 'all', 'custom', 'last'] as const satisfies PeriodChoice[]
          ).map((item) => (
            <button
              key={item}
              type="button"
              className={`reel-period-chip${choice === item ? ' on' : ''}`}
              aria-pressed={choice === item}
              onClick={() => setChoice(item)}
            >
              {choiceLabel(item)}
            </button>
          ))}
        </div>
        <div className="reel-period-meta">
          <span>{periodLabel}</span>
        </div>
        {choice === 'custom' && (
          <div className="reel-date-range">
            <label className="settings-field">
              {t('reels.dateFrom')}
              <Input
                type="date"
                value={customFrom}
                onChange={(_, data) => setCustomFrom(data.value)}
              />
            </label>
            <label className="settings-field">
              {t('reels.dateTo')}
              <Input
                type="date"
                value={customTo}
                onChange={(_, data) => setCustomTo(data.value)}
              />
            </label>
          </div>
        )}
        {choice === 'last' && (
          <label className="settings-field reel-limit-field">
            {t('reels.limit')}
            <Input
              type="number"
              min={1}
              max={10_000}
              value={limit}
              onChange={(_, data) => setLimit(data.value)}
            />
          </label>
        )}
        {!range && (
          <p className="form-error" role="alert">
            {t('reels.invalidRange')}
          </p>
        )}

        <div className="reel-stats" aria-live="polite">
          <div className="reel-stat">
            <span>{t('reels.estimate.total')}</span>
            <strong>{estimate?.total_reels ?? '—'}</strong>
          </div>
          <div className="reel-stat">
            <span>{t('reels.estimate.processed')}</span>
            <strong>{estimate?.already_processed ?? '—'}</strong>
          </div>
          <div className="reel-stat reel-stat--primary">
            <span>{t('reels.estimate.toAnalyze')}</span>
            <strong>{estimate?.reels ?? '—'}</strong>
          </div>
        </div>
        {estimating && !estimate && (
          <p className="history-note">{t('reels.estimate.counting')}</p>
        )}
        {estimate?.limited && (
          <p className="history-note">
            {t('reels.estimate.limited', {
              planned: estimate.reels,
              pending: estimate.pending_reels,
            })}
          </p>
        )}
        {estimate && estimate.retry_reels > 0 && (
          <p className="history-note">
            {t('reels.estimate.retry', { count: estimate.retry_reels })}
          </p>
        )}
        {estimate && estimate.total_reels === 0 && (
          <p className="history-note">{t('reels.estimate.empty')}</p>
        )}
        {estimate && estimate.total_reels > 0 && estimate.pending_reels === 0 && (
          <p className="history-note">{t('reels.estimate.allDone')}</p>
        )}
        <div className="reel-start-row">
          <p className="reel-estimate-meta">
            {estimate ? (
              <>
                {t('reels.estimate.approx', {
                  cost: formatMoney(estimate.expected_cost_usd),
                  time: formatDuration(estimate.expected_seconds, locale),
                  traffic: formatTraffic(estimate.expected_bytes, locale),
                })}{' '}
                {t('reels.runLimit')}
                {!estimate.from_history && (
                  <span className="reel-estimate-note">
                    {' '}
                    {t('reels.defaults')}
                  </span>
                )}
              </>
            ) : (
              t('reels.estimate.counting')
            )}
          </p>
          <Button
            appearance="primary"
            title={runActiveElsewhere ? t('reels.runElsewhere') : undefined}
            onClick={() => void start()}
            disabled={!canStart}
          >
            {t('reels.startAction')}
          </Button>
        </div>
      </section>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {showProgress && progress && (
        <section className="reel-card reel-progress-card" aria-live="polite">
          <div className="reel-progress-head">
            <div>
              <h4>{paused ? t('reels.progress.paused') : t('reels.progress.running')}</h4>
              <p className="history-note">
                {t('reels.progress.counter', {
                  done: progress.done,
                  total: progress.total,
                  phase: tr(`reels.phase.${progress.phase}`),
                  cost: formatMoney(progress.cost_milli_usd / 1000),
                })}
              </p>
              {estimate &&
                estimate.reels > 0 &&
                progress.total !== estimate.reels && (
                  <p className="history-note">
                    {t('reels.progress.diff', {
                      run: progress.total,
                      planned: estimate.reels,
                    })}
                  </p>
                )}
            </div>
            <div className="reel-actions">
              <Button onClick={() => void togglePause()}>
                {paused ? t('reels.resume') : t('reels.pause')}
              </Button>
              <button
                type="button"
                className="reel-stop-link"
                onClick={() => void stop()}
              >
                {t('reels.stop')}
              </button>
            </div>
          </div>
          <div
            className="reel-bar"
            role="progressbar"
            aria-label={t('reels.progress.aria')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent}
          >
            <div
              className="reel-bar-fill"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </section>
      )}

      {dashboard && !hasResults && (
        <section className="reel-card reel-empty-state">
          <h4>{t('reels.empty.title')}</h4>
          <p className="history-note">
            {insights?.total === 0 ? t('reels.empty.noReels') : t('reels.empty.text')}
          </p>
        </section>
      )}

      {hasResults && dashboard && insights && (
        <div className="reel-results">
          <div className="reel-results-head">
            <h4>{t('reels.results.title')}</h4>
          </div>
          <section className="reel-card reel-results-strip" aria-label={t('reels.results.title')}>
            <div className="reel-results-stat">
              <b>{insights.processed}</b>
              <span>
                {t('reels.results.processed', {
                  total: insights.total,
                  percent: coverage,
                })}
              </span>
            </div>
            <div className="reel-results-stat">
              <b>{shares.length}</b>
              <span>{t('reels.results.topics')}</span>
            </div>
            <div className="reel-results-stat">
              <b>{formatMoney(insights.cost_usd)}</b>
              <span>{t('reels.results.spent')}</span>
            </div>
            <div className="reel-results-stat">
              <b>{remaining}</b>
              <span>{t('reels.results.remaining', { failed: insights.failed })}</span>
            </div>
          </section>

          {shares.length > 0 ? (
            <>
              <div className="reel-charts-grid">
                <section className="reel-card reel-chart-card">
                  <h4 className="reel-section-title">{t('reels.donut.title')}</h4>
                  <p className="history-note">{t('reels.donut.subtitle')}</p>
                  <p className="reel-hint">{t('reels.donut.hint')}</p>
                  <ReelDonut shares={shares} onOpenTopic={openTopic} />
                </section>
                <section className="reel-card reel-chart-card">
                  <h4 className="reel-section-title">{t('reels.trend.title')}</h4>
                  <p className="history-note">{t('reels.trend.subtitle')}</p>
                  <p className="reel-hint">{t('reels.trend.hint')}</p>
                  <ReelTopicTrend
                    rows={trendRows}
                    periods={chartWeeks}
                    partialPeriods={chartPartial}
                    locale={locale}
                    onOpenTopic={openTopic}
                  />
                  {partialCaption && (
                    <p className="history-note">{partialCaption}</p>
                  )}
                </section>
              </div>

              <ReelResponse
                rows={dashboard.topic_response}
                friendName={friendName}
                onOpenTopic={openTopic}
              />

              <section
                className="reel-card reel-all-topics"
                id="reel-topics-section"
                aria-label={t('reels.allTopics.title')}
              >
                <h4 className="reel-section-title">{t('reels.allTopics.title')}</h4>
                <div className="reel-search-row">
                  <div className="reel-search reel-search--wide">
                    <Search20Regular aria-hidden="true" />
                    <Input
                      type="search"
                      value={searchQuery}
                      onChange={(_, data) => setSearchQuery(data.value)}
                      placeholder={
                        searchMode === 'semantic'
                          ? t('reels.search.semanticPlaceholder')
                          : t('reels.searchPlaceholder')
                      }
                      aria-label={
                        searchMode === 'semantic'
                          ? t('reels.search.semanticPlaceholder')
                          : t('reels.searchPlaceholder')
                      }
                    />
                  </div>
                  <div
                    className="reel-search-mode"
                    role="group"
                    aria-label={t('reels.search.modeLabel')}
                  >
                    <button
                      type="button"
                      className={searchMode === 'text' ? 'on' : ''}
                      aria-pressed={searchMode === 'text'}
                      onClick={() => setSearchMode('text')}
                    >
                      {t('reels.search.modeText')}
                    </button>
                    <button
                      type="button"
                      className={searchMode === 'semantic' ? 'on' : ''}
                      aria-pressed={searchMode === 'semantic'}
                      onClick={() => setSearchMode('semantic')}
                    >
                      {t('reels.search.modeSemantic')}
                    </button>
                  </div>
                </div>
                {searchMode === 'semantic' &&
                  (embedStatus !== null || embedError !== null) && (
                    <div
                      className="reel-embed-box"
                      role="group"
                      aria-label={t('reels.search.modeSemantic')}
                    >
                      {embedStatus === null ? null : !embedStatus.model_present ? (
                      <>
                        <p className="history-note">
                          {t('reels.embed.downloadHint')}
                        </p>
                        <div className="reel-actions">
                          <Button
                            appearance="secondary"
                            disabled={embedBusy !== null}
                            onClick={() => void downloadEmbedModel()}
                          >
                            {embedBusy === 'download'
                              ? `${t('reels.embed.downloading')}${
                                  embedDownload && embedDownload.total > 0
                                    ? ` ${embedDownloadPercent}%`
                                    : '…'
                                }`
                              : t('reels.embed.download')}
                          </Button>
                        </div>
                        {embedBusy === 'download' && (
                          <div
                            className="reel-bar"
                            role="progressbar"
                            aria-label={t('reels.embed.downloading')}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={embedDownloadPercent}
                          >
                            <div
                              className="reel-bar-fill"
                              style={{ width: `${embedDownloadPercent}%` }}
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        {embedBusy === 'index' ? (
                          <div className="reel-embed-status">
                            <span className="history-note">
                              {t('reels.embed.indexing', {
                                indexed: embedIndex?.indexed ?? embedStatus.indexed,
                                total: embedIndex?.total ?? embedStatus.total,
                              })}
                            </span>
                            <div
                              className="reel-bar"
                              role="progressbar"
                              aria-label={t('reels.embed.indexing', {
                                indexed: embedIndex?.indexed ?? embedStatus.indexed,
                                total: embedIndex?.total ?? embedStatus.total,
                              })}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={embedIndexPercent}
                            >
                              <div
                                className="reel-bar-fill"
                                style={{ width: `${embedIndexPercent}%` }}
                              />
                            </div>
                          </div>
                        ) : embedStatus.total === 0 ? (
                          <p className="history-note">{t('reels.embed.none')}</p>
                        ) : !embedStatus.built &&
                          embedStatus.indexed >= embedStatus.total ? (
                          <div className="reel-embed-status">
                            <span className="history-note">
                              {t('reels.embed.notBuilt')}
                            </span>
                            <Button
                              appearance="secondary"
                              disabled={embedBusy !== null}
                              onClick={() => void runEmbedIndex()}
                            >
                              {t('reels.embed.build', {
                                count: embedStatus.total,
                              })}
                            </Button>
                          </div>
                        ) : embedStatus.built &&
                          embedStatus.indexed >= embedStatus.total ? (
                          <p className="history-note">
                            {t('reels.embed.indexDone', {
                              indexed: embedStatus.indexed,
                            })}
                          </p>
                        ) : (
                          <div className="reel-embed-status">
                            <span className="history-note">
                              {t('reels.embed.indexed', {
                                indexed: embedStatus.indexed,
                                total: embedStatus.total,
                              })}
                            </span>
                            <Button
                              appearance="secondary"
                              disabled={embedBusy !== null}
                              onClick={() => void runEmbedIndex()}
                            >
                              {t(
                                embedStatus.built && embedStatus.indexed > 0
                                  ? 'reels.embed.update'
                                  : 'reels.embed.build',
                                {
                                  count: embedStatus.total - embedStatus.indexed,
                                },
                              )}
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                    {embedError && (
                      <p className="form-error" role="alert">
                        {embedError}
                      </p>
                    )}
                  </div>
                )}
                <div className="reel-explore">
                  <div className="reel-topics-panel">
                    <ReelTopicList
                      regularTopics={regularTopics}
                      singleTopics={singleTopics}
                      selectedTopic={selectedTopic}
                      topicTotal={topicTotal}
                      maxTopicCount={maxTopicCount}
                      showSingles={showSingles}
                      onToggleSingles={() => setShowSingles((value) => !value)}
                      onSelectTopic={(topic) => {
                        setSelectedTopic(topic);
                        promoteTopic(topic);
                        setSearchQuery('');
                      }}
                      emptyText={topicsEmptyText}
                    />
                  </div>
                  <div className="reel-cards-column">
                    {trimmedQuery && semanticUsable ? (
                      <>
                        <div className="reel-feed-title">
                          <strong>
                            {t('reels.searchResults', {
                              count: searchResults.length,
                            })}
                          </strong>
                          {searching && (
                            <span className="history-note">
                              {t('reels.searching')}
                            </span>
                          )}
                        </div>
                        {searchResults.length === 0 && !searching ? (
                          <p className="empty-note">{t('reels.searchEmpty')}</p>
                        ) : (
                          searchResults.map((entry, index) =>
                            renderEntryCard(entry, index),
                          )
                        )}
                      </>
                    ) : selectedTopic ? (
                      <>
                        <div className="reel-feed-title">
                          <strong>{humanizeTopic(selectedTopic)}</strong>
                          {selectedShare && (
                            <span className="history-note">
                              {selectedSharePercent}% · {selectedShare.reels_count}{' '}
                              Reels
                            </span>
                          )}
                        </div>
                        {entries.length === 0 ? (
                          <p className="empty-note">{t('reels.feedEmpty')}</p>
                        ) : (
                          entries.map((entry, index) =>
                            renderEntryCard(entry, index),
                          )
                        )}
                      </>
                    ) : (
                      <p className="empty-note">{t('reels.allTopics.empty')}</p>
                    )}
                  </div>
                </div>
              </section>
            </>
          ) : (
            <section className="reel-card reel-empty-state">
              <h4>{t('reels.empty.title')}</h4>
              <p className="history-note">{t('reels.empty.text')}</p>
            </section>
          )}
        </div>
      )}
    </section>
  );
}

interface ReelTopicListProps {
  regularTopics: ReelShareCount[];
  singleTopics: ReelShareCount[];
  selectedTopic: string | null;
  topicTotal: number;
  maxTopicCount: number;
  showSingles: boolean;
  onToggleSingles: () => void;
  onSelectTopic: (topic: string) => void;
  emptyText: string;
}

function ReelTopicList({
  regularTopics,
  singleTopics,
  selectedTopic,
  topicTotal,
  maxTopicCount,
  showSingles,
  onToggleSingles,
  onSelectTopic,
  emptyText,
}: ReelTopicListProps) {
  const { t } = useI18n();
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const positions = useRef(new Map<string, number>());

  const selectedSingle = selectedTopic
    ? (singleTopics.find((item) => item.topic === selectedTopic) ?? null)
    : null;
  const topItems = selectedSingle
    ? [selectedSingle, ...regularTopics]
    : regularTopics;
  const remainingSingles = singleTopics.filter(
    (item) => item.topic !== selectedSingle?.topic,
  );

  // FLIP animation: when a topic moves to the top, slide every changed row
  // from its previous position to the new one over the same 1600ms interval.
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    for (const [topic, node] of itemRefs.current) {
      if (node.isConnected) next.set(topic, node.offsetTop);
    }
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      for (const [topic, node] of itemRefs.current) {
        if (!node.isConnected) continue;
        const previous = positions.current.get(topic);
        const current = next.get(topic);
        if (
          previous !== undefined &&
          current !== undefined &&
          previous !== current &&
          typeof node.animate === 'function'
        ) {
          const delta = previous - current;
          node.animate(
            [
              { transform: `translateY(${delta}px)` },
              { transform: 'translateY(0)' },
            ],
            { duration: 1600, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          );
        }
      }
    }
    positions.current = next;
  });

  const setItemRef = (topic: string, node: HTMLButtonElement | null) => {
    if (node) itemRefs.current.set(topic, node);
    else itemRefs.current.delete(topic);
  };

  const renderItem = (item: ReelShareCount) => {
    const label = humanizeTopic(item.topic);
    const active = selectedTopic === item.topic;
    const percent = Math.round((item.reels_count / topicTotal) * 1000) / 10;
    const width = Math.round((item.reels_count / maxTopicCount) * 100);
    return (
      <button
        key={item.topic}
        ref={(node) => setItemRef(item.topic, node)}
        type="button"
        className={`reel-topic-item${active ? ' active' : ''}`}
        aria-pressed={active}
        onClick={() => onSelectTopic(item.topic)}
      >
        <span className="reel-topic-head">
          <span>{label}</span>
          <span className="history-note">
            {item.reels_count} · {percent}%
          </span>
        </span>
        <span className="reel-topic-track">
          <span className="reel-topic-fill" style={{ width: `${width}%` }} />
        </span>
      </button>
    );
  };

  return (
    <>
      {topItems.length === 0 && remainingSingles.length === 0 && (
        <p className="history-note">{emptyText}</p>
      )}
      {topItems.map(renderItem)}
      {remainingSingles.length > 0 && (
        <>
          <button
            type="button"
            className="reel-topic-group"
            aria-expanded={showSingles}
            onClick={onToggleSingles}
          >
            <span>
              {t('reels.allTopics.otherGroup', {
                count: remainingSingles.length,
              })}
            </span>
            <span aria-hidden="true">{showSingles ? '−' : '+'}</span>
          </button>
          {showSingles && remainingSingles.map(renderItem)}
        </>
      )}
    </>
  );
}

function errorText(raw: string, tr: (key: string) => string): string {
  if (raw.includes('reel_disabled')) return tr('reels.errorTextDisabled');
  if (raw.includes('reel_tool_missing')) return tr('reels.errorTools');
  if (raw.includes('ai_not_configured')) return tr('reels.errorProvider');
  if (raw.includes('reel_run_active')) return tr('reels.errorActive');
  return tr('reels.failed');
}

function downloadErrorText(
  raw: string,
  t: (key: MessageKey) => string,
): string {
  if (raw.includes('reel_disabled')) return t('reels.card.downloadDisabled');
  if (raw.includes('reel_rate_limited')) return t('reels.card.downloadRateLimited');
  if (raw.includes('reel_tool_missing')) return t('reels.card.downloadTools');
  if (
    raw.includes('reel_unavailable') ||
    raw.includes('reel_decode') ||
    raw.includes('reel_network') ||
    raw.includes('reel_timeout')
  ) {
    return t('reels.card.downloadUnavailable');
  }
  return t('reels.card.downloadFailed');
}
