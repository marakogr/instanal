import { useEffect, useState } from 'react';
import { Spinner, Tab, TabList } from '@fluentui/react-components';
import {
  MoreHorizontal20Regular,
  ArrowClockwise20Regular,
} from '@fluentui/react-icons';
import { ActionMenu } from '../../components/ActionMenu';
import { ChatAvatar } from '../import/ChatAvatar';
import { PeriodFilter, GranularitySelect } from '../../components/PeriodFilter';
import { CustomizeDashboard } from '../dashboard/CustomizeDashboard';
import { DashboardGrid } from '../dashboard/DashboardGrid';
import type { WidgetId } from '../dashboard/catalog';
import { ChatView } from '../messages/ChatView';
import { DeleteConversationDialog } from './DeleteConversationDialog';
import { ImportHistory } from '../import/ImportHistory';
import {
  native,
  type ConversationSummary,
  type DashboardData,
  type Granularity,
  type Period,
} from '../../data/native';
import { systemTimeZone } from '../../app/timezones';
import { demoDashboard, demoMessagePage } from './demo';

interface FriendViewProps {
  conversation: ConversationSummary;
  widgets: readonly WidgetId[];
  onWidgetsChange: (widgets: WidgetId[]) => void;
  isDemo: boolean;
  onDelete?: () => Promise<void>;
  onUpdate?: () => void;
  timezone?: string;
  granularity: Granularity;
  onGranularityChange: (granularity: Granularity) => void;
  deletionBlocked?: boolean;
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
  onWidgetsChange,
  isDemo,
  onDelete,
  onUpdate,
  timezone = systemTimeZone,
  granularity,
  onGranularityChange,
  deletionBlocked = false,
}: FriendViewProps) {
  const [tab, setTab] = useState<'overview' | 'messages' | 'imports'>(
    'overview',
  );
  const [period, setPeriod] = useState<Period>('all');
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <article className="conversation">
      <header className="conversation-header">
        <ChatAvatar
          name={conversation.name}
          group={conversation.is_group === true}
        />
        <div className="conversation-title">
          <h1>{conversation.name}</h1>
          {conversation.username &&
            conversation.username.toLocaleLowerCase() !==
              conversation.name.toLocaleLowerCase() && (
              <span>{conversation.username}</span>
            )}
        </div>
        <div className="conversation-actions">
          <button className="ui-button ui-button--primary" onClick={onUpdate}>
            <ArrowClockwise20Regular aria-hidden="true" />
            Обновить историю
          </button>
          <ActionMenu
            label="Действия чата"
            icon={<MoreHorizontal20Regular />}
            items={[
              {
                label: 'Настроить карточку',
                onSelect: () => setCustomizeOpen(true),
              },
              ...(onDelete
                ? [
                    {
                      label: 'Удалить чат',
                      onSelect: () => setDeleteOpen(true),
                      danger: true,
                      separated: true,
                      disabled: deletionBlocked,
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </header>

      <div className="conversation-toolbar">
        <TabList
          selectedValue={tab}
          onTabSelect={(_, item) =>
            setTab(
              item.value === 'messages'
                ? 'messages'
                : item.value === 'imports'
                  ? 'imports'
                  : 'overview',
            )
          }
        >
          <Tab value="overview">Обзор</Tab>
          <Tab value="messages">Сообщения</Tab>
          <Tab value="imports">История загрузок</Tab>
        </TabList>
        {tab === 'overview' && (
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
      ) : tab === 'imports' ? (
        <ImportHistory
          conversationId={conversation.id}
          isDemo={isDemo}
          timezone={timezone}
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
      <CustomizeDashboard
        widgets={widgets}
        onChange={onWidgetsChange}
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
      />
      {onDelete && (
        <DeleteConversationDialog
          name={conversation.name}
          onDelete={onDelete}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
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
