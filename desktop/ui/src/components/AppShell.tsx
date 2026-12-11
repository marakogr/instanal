import { useState, type ReactNode } from 'react';
import { Input } from '@fluentui/react-components';
import {
  Search20Regular,
  People20Regular,
  Settings20Regular,
} from '@fluentui/react-icons';
import { AddDataMenu, type ImportSource } from './AddDataMenu';
import { ChatAvatar } from '../features/import/ChatAvatar';
import type { ImportActivity } from '../features/import/ImportDialog';
import type { ConversationSummary } from '../data/native';

interface AppShellProps {
  conversations: readonly ConversationSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onImport: (source: ImportSource) => void;
  onSettings: () => void;
  activity?: ImportActivity | null;
  onCompare: () => void;
  compareActive: boolean;
  children: ReactNode;
}

function Logo() {
  return (
    <svg
      className="brand-mark"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.6" cy="6.4" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AppShell({
  conversations,
  selectedId,
  onSelect,
  onImport,
  onSettings,
  activity,
  onCompare,
  compareActive,
  children,
}: AppShellProps) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLocaleLowerCase('ru-RU');
  const visible = conversations.filter(
    (item) =>
      !normalized ||
      item.name.toLocaleLowerCase('ru-RU').includes(normalized) ||
      (item.username ?? '').toLocaleLowerCase('ru-RU').includes(normalized),
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <span className="wordmark">Instanal</span>
        </div>

        <Input
          className="search"
          size="medium"
          value={query}
          onChange={(_, data) => setQuery(data.value)}
          contentBefore={<Search20Regular />}
          placeholder="Поиск по чатам"
          aria-label="Поиск по чатам"
        />

        <button
          className="sidebar-nav-item"
          aria-current={compareActive ? 'page' : undefined}
          onClick={onCompare}
        >
          <People20Regular aria-hidden="true" />
          Сравнить друзей
        </button>
        <nav className="friend-nav" aria-label="Чаты">
          <div className="nav-heading">Чаты</div>
          {visible.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              className={`friend-row${conversation.id === selectedId && !compareActive ? ' selected' : ''}`}
              aria-current={
                conversation.id === selectedId && !compareActive
                  ? 'page'
                  : undefined
              }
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
          ))}
          {visible.length === 0 && (
            <p className="nav-empty">
              {conversations.length === 0
                ? 'Переписок пока нет'
                : 'Ничего не найдено'}
            </p>
          )}
        </nav>

        <div className="sidebar-footer">
          <AddDataMenu onChoose={onImport} upwards />
          <button className="sidebar-nav-item" onClick={onSettings}>
            <Settings20Regular aria-hidden="true" />
            Настройки
          </button>
        </div>
      </aside>
      <main id="main-content" className="main-content">
        {children}
      </main>
    </div>
  );
}
