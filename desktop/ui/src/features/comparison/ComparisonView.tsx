import { useEffect, useState } from 'react';
import { Checkbox, Tab, TabList } from '@fluentui/react-components';
import { PeriodFilter, GranularitySelect } from '../../components/PeriodFilter';
import { ComparisonCustomize } from './ComparisonCustomize';
import { ComparisonGrid } from './ComparisonGrid';
import {
  comparisonFriendsKey,
  comparisonWidgetsKey,
  readComparisonFriends,
  readComparisonWidgets,
} from './layout';
import type { ComparisonWidgetId } from './catalog';
import { systemTimeZone } from '../../app/timezones';
import {
  native,
  type ComparisonEntry,
  type ComparisonReelProfile,
  type ConversationSummary,
  type Granularity,
  type Period,
} from '../../data/native';
import { demoDashboard, demoReelProfiles } from '../friends/demo';
import { loadComparisonReelProfiles } from './profiles';
import { AnalyzeTab } from '../ai/AnalyzeTab';
import { useI18n } from '../../i18n';

interface ComparisonViewProps {
  conversations: readonly ConversationSummary[];
  isDemo: boolean;
  timezone?: string;
  granularity: Granularity;
  onGranularityChange: (granularity: Granularity) => void;
  customizeRequest?: number;
  onCustomizeConsumed?: () => void;
}

function initialFriends(
  conversations: readonly ConversationSummary[],
): string[] {
  try {
    const saved = readComparisonFriends(
      localStorage.getItem(comparisonFriendsKey),
    ).filter((id) => conversations.some((item) => item.id === id));
    if (saved.length >= 2) return saved.slice(0, 4);
  } catch {
    // Ignore storage failures and fall back to the first conversations.
  }
  return conversations.slice(0, 2).map((item) => item.id);
}

function initialWidgets(): readonly ComparisonWidgetId[] {
  try {
    return readComparisonWidgets(localStorage.getItem(comparisonWidgetsKey));
  } catch {
    return readComparisonWidgets(null);
  }
}

export function ComparisonView({
  conversations,
  isDemo,
  timezone = systemTimeZone,
  granularity,
  onGranularityChange,
  customizeRequest = 0,
  onCustomizeConsumed,
}: ComparisonViewProps) {
  const [selected, setSelected] = useState(() => initialFriends(conversations));
  const [widgets, setWidgets] =
    useState<readonly ComparisonWidgetId[]>(initialWidgets);
  const [period, setPeriod] = useState<Period>('all');
  const [entries, setEntries] = useState<ComparisonEntry[]>([]);
  const [profiles, setProfiles] = useState<ComparisonReelProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'overview' | 'analysis'>('overview');
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const { t, locale } = useI18n();

  useEffect(() => {
    if (customizeRequest > 0) {
      setCustomizeOpen(true);
      onCustomizeConsumed?.();
    }
  }, [customizeRequest, onCustomizeConsumed]);

  useEffect(() => {
    try {
      localStorage.setItem(comparisonFriendsKey, JSON.stringify(selected));
    } catch {
      // Session-only selection still works.
    }
  }, [selected]);

  useEffect(() => {
    try {
      localStorage.setItem(comparisonWidgetsKey, JSON.stringify(widgets));
    } catch {
      // Session-only widgets still work.
    }
  }, [widgets]);

  useEffect(() => {
    let cancelled = false;
    if (selected.length < 2) {
      setEntries([]);
      setProfiles([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);

    const load = async () => {
      try {
        const next = isDemo
          ? selected
              .map((id) => {
                const conversation = conversations.find(
                  (item) => item.id === id,
                );
                const dashboard = demoDashboard(
                  id,
                  period,
                  timezone,
                  granularity,
                );
                if (!conversation || !dashboard) return null;
                return {
                  id,
                  name: conversation.name,
                  username: conversation.username,
                  is_group: conversation.is_group,
                  dashboard,
                } satisfies ComparisonEntry;
              })
              .filter((entry): entry is ComparisonEntry => entry !== null)
          : await native.compare(selected, period, timezone, granularity);
        const nextProfiles = isDemo
          ? demoReelProfiles(selected, period)
          : await loadComparisonReelProfiles(next, period, timezone).catch(
              () => [] as ComparisonReelProfile[],
            );
        if (!cancelled) {
          setEntries(next);
          setProfiles(nextProfiles);
        }
      } catch {
        if (!cancelled) {
          setError('Не удалось посчитать сравнение.');
          setProfiles([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [conversations, isDemo, period, selected, timezone, granularity]);

  function toggle(id: string, checked: boolean) {
    setSelected((current) => {
      if (checked) {
        if (current.length >= 4 || current.includes(id)) return current;
        return [...current, id];
      }
      return current.filter((value) => value !== id);
    });
  }

  const full = selected.length >= 4;

  return (
    <article className="conversation comparison">
      <header className="conversation-header">
        <div className="conversation-title">
          <h1>Сравнение друзей</h1>
          <span>Reels, реакции и активность рядом</span>
        </div>
      </header>

      <div className="conversation-toolbar">
        <TabList
          selectedValue={mode}
          onTabSelect={(_, item) =>
            setMode(item.value === 'analysis' ? 'analysis' : 'overview')
          }
        >
          <Tab value="overview">{t('tabs.overview')}</Tab>
          <Tab value="analysis">{t('tabs.analysis')}</Tab>
        </TabList>
        {mode === 'overview' && (
          <div className="toolbar-filters">
            <PeriodFilter
              value={period}
              onChange={setPeriod}
              timezone={timezone}
            />
            <GranularitySelect
              value={granularity}
              onChange={onGranularityChange}
            />
          </div>
        )}
      </div>

      <div className="compare-picker" role="group" aria-label="Кого сравниваем">
        {conversations.map((conversation) => {
          const checked = selected.includes(conversation.id);
          return (
            <Checkbox
              key={conversation.id}
              label={`${conversation.name}${
                conversation.username ? ` (${conversation.username})` : ''
              }`}
              checked={checked}
              disabled={!checked && full}
              onChange={(_, data) =>
                toggle(conversation.id, data.checked === true)
              }
            />
          );
        })}
      </div>

      {mode === 'analysis' ? (
        <AnalyzeTab
          kind="comparison"
          run={(mode) =>
            native.analyzeComparison(
              selected,
              period,
              timezone,
              granularity,
              mode,
              locale,
            )
          }
        />
      ) : error ? (
        <p className="empty-note">{error}</p>
      ) : (
        <ComparisonGrid
          entries={entries}
          profiles={profiles}
          widgets={widgets}
          loading={loading}
          granularity={granularity}
        />
      )}
      <ComparisonCustomize
        open={customizeOpen}
        widgets={widgets}
        onChange={setWidgets}
        onClose={() => setCustomizeOpen(false)}
      />
    </article>
  );
}
