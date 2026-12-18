import { useEffect, useState } from 'react';
import { Spinner, Tab, TabList } from '@fluentui/react-components';
import { ArrowDownload24Regular } from '@fluentui/react-icons';
import { PeriodFilter, GranularitySelect } from '../../components/PeriodFilter';
import { DashboardGrid } from '../dashboard/DashboardGrid';
import type { WidgetId } from '../dashboard/catalog';
import { ChatView } from '../messages/ChatView';
import { AnalyzeTab } from '../ai/AnalyzeTab';
import { ReelsPanel } from '../reels/ReelsPanel';
import {
  isDesktop,
  native,
  type ConversationSummary,
  type DashboardData,
  type Granularity,
  type Period,
} from '../../data/native';
import { buildReportFileStem, buildReportHtml } from '../share/report';
import { systemTimeZone } from '../../app/timezones';
import { demoDashboard, demoMessagePage } from './demo';
import { useI18n } from '../../i18n';

interface FriendViewProps {
  conversation: ConversationSummary;
  widgets: readonly WidgetId[];
  isDemo: boolean;
  timezone?: string;
  granularity: Granularity;
  onGranularityChange: (granularity: Granularity) => void;
}

function coverageLabel(
  first: number | null,
  last: number | null,
  timezone: string,
): string | null {
  if (first === null || last === null) return null;
  const format = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: timezone,
  });
  return `${format.format(new Date(first))} — ${format.format(new Date(last))}`;
}

export function FriendView({
  conversation,
  widgets,
  isDemo,
  timezone = systemTimeZone,
  granularity,
  onGranularityChange,
}: FriendViewProps) {
  const [tab, setTab] = useState<'overview' | 'messages' | 'analysis' | 'reels'>(
    'overview',
  );
  const [period, setPeriod] = useState<Period>('all');
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t, locale } = useI18n();

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);

    const load = async () => {
      try {
        const next = isDemo
          ? demoDashboard(conversation.id, period, timezone, granularity)
          : await native.dashboard(
              conversation.id,
              period,
              timezone,
              granularity,
            );
        if (!cancelled)
          setData(next ?? { ...emptyDashboard, records: conversation.records });
      } catch {
        if (!cancelled) setError('Не удалось прочитать аналитику разговора.');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    conversation.id,
    conversation.records,
    isDemo,
    period,
    timezone,
    granularity,
  ]);

  async function saveReport() {
    if (!data) return;
    const input = {
      name: conversation.name,
      data,
      period,
      granularity,
      timezone,
      isGroup: conversation.is_group === true,
      widgets,
    };
    try {
      await native.saveReport(
        `${buildReportFileStem(input)}.html`,
        buildReportHtml(input),
      );
    } catch {
      setError('Не удалось сохранить HTML-отчёт.');
    }
  }

  return (
    <article className="conversation">
      <h1 className="sr-only">{conversation.name}</h1>

      <div className="conversation-toolbar">
        <TabList
          selectedValue={tab}
          onTabSelect={(_, item) => {
            const value = String(item.value);
            if (value === 'messages') setTab('messages');
            else if (value === 'analysis') setTab('analysis');
            else if (value === 'reels') setTab('reels');
            else setTab('overview');
          }}
        >
          <Tab value="overview">{t('tabs.overview')}</Tab>
          <Tab value="messages">{t('tabs.messages')}</Tab>
          <Tab value="analysis">{t('tabs.analysis')}</Tab>
          <Tab value="reels">{t('tabs.reels')}</Tab>
        </TabList>
        {tab === 'overview' && (
          <div className="toolbar-filters">
            {data && isDesktop() && (
              <button
                className="ui-button ui-button--icon"
                title="Скачать HTML-отчёт"
                aria-label="Скачать HTML-отчёт"
                onClick={() => void saveReport()}
              >
                <ArrowDownload24Regular aria-hidden="true" />
              </button>
            )}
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

      {tab === 'messages' ? (
        <ChatView
          conversationId={conversation.id}
          ownerId={conversation.owner_id}
          friendName={conversation.name}
          isGroup={conversation.is_group === true}
          participants={conversation.participants}
          isDemo={isDemo}
          demoPage={(page, pageSize) =>
            demoMessagePage(conversation.id, page, pageSize)
          }
        />
      ) : tab === 'reels' ? (
        <ReelsPanel
          conversationId={conversation.id}
          friendName={conversation.name}
          timezone={timezone}
        />
      ) : tab === 'analysis' ? (
        <AnalyzeTab
          kind="conversation"
          conversationId={conversation.id}
          run={(mode) =>
            native.analyzeConversation(
              conversation.id,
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
      ) : !data ? (
        <Spinner size="small" label="Считаем" />
      ) : (
        <>
          <DashboardGrid
            friendName={conversation.name}
            data={data}
            granularity={granularity}
            isGroup={conversation.is_group === true}
            widgets={widgets}
          />
          <footer className="conversation-meta">
            {coverageLabel(
              data.coverage.first_ms,
              data.coverage.last_ms,
              timezone,
            ) && (
              <>
                {coverageLabel(
                  data.coverage.first_ms,
                  data.coverage.last_ms,
                  timezone,
                )}{' '}
                ·{' '}
              </>
            )}
            {data.records.toLocaleString('ru-RU')} записей ·{' '}
            {data.text_messages.toLocaleString('ru-RU')} текстовых ·{' '}
            {data.system_messages.toLocaleString('ru-RU')} служебных
          </footer>
        </>
      )}
    </article>
  );
}

const emptyDashboard: DashboardData = {
  activity: [],
  reactions_by_me_types: [],
  reactions_by_friend_types: [],
  totals: {
    total: 0,
    sent: 0,
    received: 0,
    reaction_rate: null,
    reactions_by_me: 0,
    reactions_by_friend: 0,
  },
  records: 0,
  text_messages: 0,
  system_messages: 0,
  coverage: { first_ms: null, last_ms: null },
};
