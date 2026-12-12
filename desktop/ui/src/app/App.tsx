import { useCallback, useEffect, useRef, useState } from 'react';
import { FluentProvider, Spinner } from '@fluentui/react-components';
import { AppShell } from '../components/AppShell';
import {
  ImportDialog,
  type ImportRequest,
  type ImportActivity,
} from '../features/import/ImportDialog';
import { DemoImportDialog } from '../features/import/DemoImportDialog';
import { AddDataMenu, type ImportSource } from '../components/AddDataMenu';
import { SettingsDialog } from '../features/settings/SettingsDialog';
import { readTimeZone } from './timezones';
import { FriendView } from '../features/friends/FriendView';
import { CustomizeDashboard } from '../features/dashboard/CustomizeDashboard';
import { DeleteConversationDialog } from '../features/friends/DeleteConversationDialog';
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
import { ChartThemeContext, darkTheme } from './theme';
import { useI18n } from '../i18n';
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

function isDemoUi(): boolean {
  const env = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
  if (!env?.DEV) return false;
  try {
    return localStorage.getItem('instanal.demoUi') === '1';
  } catch {
    return false;
  }
}

export function App() {
  const demoUi = useRef(isDemoUi()).current;
  const [demoImported, setDemoImported] = useState(!demoUi);
  const [revealed, setRevealed] = useState<string[]>([]);
  const [conversations, setConversations] = useState<
    ConversationSummary[] | null
  >(demoUi ? [] : null);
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
  const [customizeFor, setCustomizeFor] = useState<ConversationSummary | null>(
    null,
  );
  const [deleteFor, setDeleteFor] = useState<ConversationSummary | null>(null);
  const [comparisonCustomizeRequest, setComparisonCustomizeRequest] =
    useState(0);
  const nextRequest = useRef(0);
  const { t } = useI18n();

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
    if (demoImported) void reload();
  }, [demoImported, reload]);

  function updateWidgetsFor(id: string, widgets: WidgetId[]) {
    const next = { ...layouts, [id]: widgets };
    setLayouts(next);
    try {
      localStorage.setItem(layoutStorageKey, serializeLayouts(next));
    } catch {
      // A read-only profile still works for the current session.
    }
  }

  const visibleConversations = demoUi
    ? (conversations ?? []).filter((item) => revealed.includes(item.id))
    : conversations;
  const conversation =
    visibleConversations?.find((item) => item.id === selectedId) ?? null;

  return (
    <FluentProvider theme={darkTheme} className="app-provider">
      <ChartThemeContext.Provider value={darkTheme}>
        <a className="skip-link" href="#main-content">
          К содержимому
        </a>
        <AppShell
          conversations={visibleConversations ?? []}
          selectedId={selectedId}
          onSelect={(id) => {
            setView('friends');
            setSelectedId(id);
          }}
          onImport={openImport}
          onSettings={() => setSettingsOpen(true)}
          onUpdate={(item) => openImport('instagram', item)}
          onCustomize={setCustomizeFor}
          onDelete={setDeleteFor}
          activity={activity}
          onCompare={() => setView('compare')}
          compareActive={view === 'compare'}
          onComparisonCustomize={() => {
            setView('compare');
            setComparisonCustomizeRequest((value) => value + 1);
          }}
        >
          {conversations === null ? (
            <Spinner label="Открываем локальную библиотеку" />
          ) : view === 'compare' ? (
            <ComparisonView
              conversations={visibleConversations ?? []}
              isDemo={!isDesktop()}
              timezone={timezone}
              granularity={granularity}
              onGranularityChange={changeGranularity}
              customizeRequest={comparisonCustomizeRequest}
              onCustomizeConsumed={() => setComparisonCustomizeRequest(0)}
            />
          ) : conversation ? (
            <FriendView
              key={conversation.id}
              conversation={conversation}
              widgets={widgetsForFriend(layouts, conversation.id)}
              isDemo={!isDesktop()}
              timezone={timezone}
              granularity={granularity}
              onGranularityChange={changeGranularity}
            />
          ) : (
            <section className="empty-state">
              <h1>{t('empty.title')}</h1>
              <p>
                {loadError
                  ? 'Не удалось открыть локальную библиотеку.'
                  : t('empty.text')}
              </p>
              <AddDataMenu onChoose={openImport} />
            </section>
          )}
        </AppShell>
        {isDesktop() && !demoUi ? (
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
        ) : (
          <DemoImportDialog
            open={importOpen}
            onOpenChange={setImportOpen}
            request={importRequest}
            onActivity={setActivity}
            resolveCount={
              demoUi
                ? async (id) => {
                    if (!id) return null;
                    const list = await native.listConversations();
                    return list.find((item) => item.id === id)?.records ?? null;
                  }
                : undefined
            }
            onViewStatistics={(id) => {
              setView('friends');
              setSelectedId(id);
              if (demoUi) {
                setRevealed((current) =>
                  current.includes(id) ? current : [...current, id],
                );
                setDemoImported(true);
              }
            }}
          />
        )}
        {customizeFor && (
          <CustomizeDashboard
            open
            widgets={widgetsForFriend(layouts, customizeFor.id)}
            onChange={(widgets) => updateWidgetsFor(customizeFor.id, widgets)}
            onClose={() => setCustomizeFor(null)}
          />
        )}
        {deleteFor && (
          <DeleteConversationDialog
            open
            name={deleteFor.name}
            onOpenChange={(next) => {
              if (!next) setDeleteFor(null);
            }}
            onDelete={async () => {
              if (isDesktop()) await native.deleteConversation(deleteFor.id);
              setDeleteFor(null);
              await reload();
            }}
          />
        )}
        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          timezone={timezone}
          onTimezoneChange={changeTimezone}
          onDataChanged={reload}
        />
      </ChartThemeContext.Provider>
    </FluentProvider>
  );
}
