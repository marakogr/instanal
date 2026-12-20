import { useState, type ReactNode } from 'react';
import {
  MoreHorizontal20Regular,
  PanelLeftContract20Regular,
  PanelLeftExpand20Regular,
  People20Regular,
  Settings20Regular,
} from '@fluentui/react-icons';
import { ActionMenu } from './ActionMenu';
import { AddDataMenu, type ImportSource } from './AddDataMenu';
import { ChatAvatar } from '../features/import/ChatAvatar';
import type { ImportActivity } from '../features/import/ImportDialog';
import type { ConversationSummary } from '../data/native';
import { useI18n } from '../i18n';

interface AppShellProps {
  conversations: readonly ConversationSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onImport: (source: ImportSource) => void;
  onSettings: () => void;
  onUpdate: (conversation: ConversationSummary) => void;
  onCustomize: (conversation: ConversationSummary) => void;
  onDelete: (conversation: ConversationSummary) => void;
  activity?: ImportActivity | null;
  onCompare: () => void;
  onComparisonCustomize: () => void;
  compareActive: boolean;
  children: ReactNode;
}

export const sidebarCollapsedKey = 'instanal.sidebarCollapsed';

function initialCollapsed(): boolean {
  try {
    return localStorage.getItem(sidebarCollapsedKey) === '1';
  } catch {
    return false;
  }
}

export function AppShell({
  conversations,
  selectedId,
  onSelect,
  onImport,
  onSettings,
  onUpdate,
  onCustomize,
  onDelete,
  activity,
  onCompare,
  onComparisonCustomize,
  compareActive,
  children,
}: AppShellProps) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(initialCollapsed);

  function toggleSidebar() {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(sidebarCollapsedKey, next ? '1' : '0');
      } catch {
        // The toggle still works for this session without storage.
      }
      return next;
    });
  }

  const toggleLabel = collapsed
    ? t('nav.expandSidebar')
    : t('nav.collapseSidebar');

  return (
    <div className={`app-shell${collapsed ? ' app-shell--collapsed' : ''}`}>
      <aside className="sidebar" aria-label={t('nav.sidebar')}>
        <div className="brand">
          <img className="brand-mark" src="/instanal-icon.svg" alt="" />
          <span className="wordmark">Instanal</span>
          <button
            type="button"
            className="sidebar-toggle"
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            aria-controls="app-sidebar-nav"
            title={toggleLabel}
            onClick={toggleSidebar}
          >
            {collapsed ? (
              <PanelLeftExpand20Regular aria-hidden="true" />
            ) : (
              <PanelLeftContract20Regular aria-hidden="true" />
            )}
          </button>
        </div>

        <nav
          id="app-sidebar-nav"
          className="friend-nav"
          aria-label={t('nav.chats')}
        >
          <div className="compare-row">
            <button
              type="button"
              className="sidebar-nav-item compare-nav"
              aria-label={t('nav.compare')}
              aria-current={compareActive ? 'page' : undefined}
              title={collapsed ? t('nav.compare') : undefined}
              onClick={onCompare}
            >
              <span className="compare-icon">
                <People20Regular aria-hidden="true" />
              </span>
              <span className="sidebar-label">{t('nav.compare')}</span>
            </button>
            <ActionMenu
              label="Действия сравнения"
              icon={<MoreHorizontal20Regular />}
              items={[
                {
                  label: 'Настроить сравнение',
                  onSelect: onComparisonCustomize,
                },
              ]}
            />
          </div>
          {conversations.map((conversation) => {
            const label = conversation.username
              ? `${conversation.name} (${conversation.username})`
              : conversation.name;
            return (
              <div
                key={conversation.id}
                className={`friend-row${conversation.id === selectedId && !compareActive ? ' selected' : ''}`}
                aria-current={
                  conversation.id === selectedId && !compareActive
                    ? 'page'
                    : undefined
                }
              >
                <button
                  type="button"
                  className="friend-row__main"
                  aria-label={collapsed ? label : undefined}
                  title={collapsed ? label : undefined}
                  onClick={() => onSelect(conversation.id)}
                >
                  <ChatAvatar
                    name={conversation.name}
                    group={conversation.is_group === true}
                    loading={activity?.conversationId === conversation.id}
                    progress={activity?.percent}
                    paused={activity?.paused}
                  />
                  <span className="friend-label">
                    <strong>{conversation.name}</strong>
                    {conversation.username &&
                    conversation.username.toLocaleLowerCase() !==
                      conversation.name.toLocaleLowerCase() ? (
                      <span className="nick">{conversation.username}</span>
                    ) : null}
                  </span>
                </button>
                <span className="friend-row__menu">
                  <ActionMenu
                    label={`${t('nav.actions')}: ${conversation.name}`}
                    icon={<MoreHorizontal20Regular />}
                    items={[
                      {
                        label: t('nav.update'),
                        onSelect: () => onUpdate(conversation),
                      },
                      {
                        label: t('nav.customize'),
                        onSelect: () => onCustomize(conversation),
                      },
                      {
                        label: t('nav.delete'),
                        onSelect: () => onDelete(conversation),
                        danger: true,
                        separated: true,
                        disabled: activity?.conversationId === conversation.id,
                      },
                    ]}
                  />
                </span>
              </div>
            );
          })}
          {conversations.length === 0 && (
            <p className="nav-empty">
              {conversations.length === 0
                ? t('nav.emptyChats')
                : t('nav.nothingFound')}
            </p>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-footer-actions">
            <button
              type="button"
              className="sidebar-nav-item"
              aria-label={t('nav.settings')}
              title={collapsed ? t('nav.settings') : undefined}
              onClick={onSettings}
            >
              <Settings20Regular aria-hidden="true" />
              <span className="sidebar-label">{t('nav.settings')}</span>
            </button>
            <AddDataMenu onChoose={onImport} compact primary={false} />
          </div>
        </div>
      </aside>
      <main id="main-content" className="main-content">
        {children}
      </main>
    </div>
  );
}
