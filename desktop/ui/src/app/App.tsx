import { useCallback, useEffect, useRef, useState } from 'react';
import { FluentProvider, Spinner } from '@fluentui/react-components';
import { AppShell } from '../components/AppShell';
import {
  ImportDialog,
  type ImportRequest,
  type ImportActivity,
} from '../features/import/ImportDialog';
import { AddDataMenu, type ImportSource } from '../components/AddDataMenu';
import { SettingsDialog } from '../features/settings/SettingsDialog';
import { readTimeZone } from './timezones';
import { FriendView } from '../features/friends/FriendView';
import { ComparisonView } from '../features/comparison/ComparisonView';
import { demoConversations } from '../features/friends/demo';
import {
  isDesktop,
  native,
  type ConversationSummary,
  type Granularity,
} from '../data/native';
import {
  layoutStorageKey,
  readLayouts,
  serializeLayouts,
  widgetsForFriend,
  type FriendLayouts,
} from '../features/dashboard/layout';
import type { WidgetId } from '../features/dashboard/catalog';
import { theme } from './theme';
import '../components/controls.css';

function initialLayouts(): FriendLayouts {
  try {
    return readLayouts(localStorage.getItem(layoutStorageKey));
  } catch {
    return {};
  }
}

function initialGranularity(): Granularity {
  try {
    const saved = localStorage.getItem('instanal.granularity');
    if (saved === 'day' || saved === 'week' || saved === 'month') return saved;
  } catch {
    // Default stays usable when storage is unavailable.
  }
  return 'week';
}

export function App() {
  const [conversations, setConversations] = useState<
    ConversationSummary[] | null
  >(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<'friends' | 'compare'>('friends');
  const [layouts, setLayouts] = useState(initialLayouts);
  const [importOpen, setImportOpen] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [timezone, setTimezone] = useState(readTimeZone);
  const [granularity, setGranularity] = useState(initialGranularity);
  const [importRequest, setImportRequest] = useState<ImportRequest | null>(
    null,
  );
  const [activity, setActivity] = useState<ImportActivity | null>(null);
  const nextRequest = useRef(0);

  function openImport(source: ImportSource, preferred?: ConversationSummary) {
    setImportOpen(true);
    if (activity) return;
    nextRequest.current += 1;
    setImportRequest({
      id: nextRequest.current,
      source,
      conversation: preferred
        ? {
            route: null,
            source_id: preferred.id,
            name: preferred.name,
            username: preferred.username,
            is_group: preferred.is_group,
          }
        : undefined,
    });
  }

  function changeTimezone(zone: string) {
    setTimezone(zone);
    try {
      localStorage.setItem('instanal.timezone', zone);
    } catch {
      /* Current-session settings remain usable. */
    }
  }

  function changeGranularity(next: Granularity) {
    setGranularity(next);
    try {
      localStorage.setItem('instanal.granularity', next);
    } catch {
      /* Current-session settings remain usable. */
    }
  }

  const reload = useCallback(async () => {
    try {
      const list = isDesktop()
        ? await native.listConversations()
        : [...demoConversations];
      setConversations(list);
      setSelectedId((current) =>
        list.some((item) => item.id === current)
          ? current
          : (list[0]?.id ?? null),
      );
      setLoadError(false);
    } catch {
      setLoadError(true);
      setConversations([]);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  function updateWidgets(widgets: WidgetId[]) {
    if (!selectedId) return;
    const next = { ...layouts, [selectedId]: widgets };
    setLayouts(next);
    try {
      localStorage.setItem(layoutStorageKey, serializeLayouts(next));
    } catch {
      // A read-only profile still works for the current session.
    }
  }

  const conversation =
    conversations?.find((item) => item.id === selectedId) ?? null;

  return (
    <FluentProvider theme={theme} className="app-provider">
      <a className="skip-link" href="#main-content">
        К содержимому
      </a>
      <AppShell
        conversations={conversations ?? []}
        selectedId={selectedId}
        onSelect={(id) => {
          setView('friends');
          setSelectedId(id);
        }}
        onImport={openImport}
        onSettings={() => setSettingsOpen(true)}
        activity={activity}
        onCompare={() => setView('compare')}
        compareActive={view === 'compare'}
      >
        {conversations === null ? (
          <Spinner label="Открываем локальную библиотеку" />
        ) : view === 'compare' ? (
          <ComparisonView
            conversations={conversations}
            isDemo={!isDesktop()}
            timezone={timezone}
            granularity={granularity}
            onGranularityChange={changeGranularity}
          />
        ) : conversation ? (
          <FriendView
            key={conversation.id}
            conversation={conversation}
            widgets={widgetsForFriend(layouts, conversation.id)}
            onWidgetsChange={updateWidgets}
            isDemo={!isDesktop()}
            timezone={timezone}
            granularity={granularity}
            onGranularityChange={changeGranularity}
            onUpdate={() => openImport('instagram', conversation)}
            deletionBlocked={activity?.conversationId === conversation.id}
            onDelete={
              isDesktop()
                ? async () => {
                    if (activity?.conversationId === conversation.id)
                      throw new Error('capture_active');
                    await native.deleteConversation(conversation.id);
                    await reload();
                  }
                : undefined
            }
          />
        ) : (
          <section className="empty-state">
            <h1>Аналитика переписки</h1>
            <p>
              {loadError
                ? 'Не удалось открыть локальную библиотеку.'
                : 'Добавьте переписку из Instagram или из файла, чтобы увидеть статистику.'}
            </p>
            <AddDataMenu onChoose={openImport} />
          </section>
        )}
      </AppShell>
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={reload}
        request={importRequest}
        onActivity={setActivity}
        onViewStatistics={async (id) => {
          await reload();
          setView('friends');
          setSelectedId(id);
        }}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        timezone={timezone}
        onTimezoneChange={changeTimezone}
      />
    </FluentProvider>
  );
}
