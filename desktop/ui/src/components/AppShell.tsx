import type { ReactNode } from 'react';
import {
  MoreHorizontal20Regular,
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

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-mark" src="/instanal-icon.svg" alt="" />
          <span className="wordmark">Instanal</span>
        </div>

        <nav className="friend-nav" aria-label={t('nav.chats')}>
          <div className="compare-row">
            <button
              className="sidebar-nav-item compare-nav"
              aria-current={compareActive ? 'page' : undefined}
              onClick={onCompare}
            >
              <span className="compare-icon">
                <People20Regular aria-hidden="true" />
              </span>
              {t('nav.compare')}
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
          {conversations.map((conversation) => (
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
          ))}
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
            <button className="sidebar-nav-item" onClick={onSettings}>
              <Settings20Regular aria-hidden="true" />
              {t('nav.settings')}
            </button>
            <AddDataMenu onChoose={onImport} compact upwards primary={false} />
          </div>
        </div>
      </aside>
      <main id="main-content" className="main-content">
        {children}
      </main>
    </div>
  );
}
