import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from 'react';
import { Button, Spinner } from '@fluentui/react-components';
import { ArrowUp20Regular, Open20Regular } from '@fluentui/react-icons';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  isDesktop,
  native,
  type Message,
  type MessagePage,
} from '../../data/native';

const PAGE_SIZE = 30;

function formatDay(timestamp: number): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(timestamp));
}

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

function isInstagramLink(url: string): boolean {
  return /^https:\/\/(www\.)?instagram\.com\//.test(url);
}

async function openInstagram(url: string) {
  if (!isInstagramLink(url)) return;
  if (isDesktop()) {
    try {
      await openUrl(url);
      return;
    } catch {
      // Fall through when the desktop opener plugin is unavailable.
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

async function followLink(event: MouseEvent<HTMLAnchorElement>, url: string) {
  if (!isDesktop()) return;
  event.preventDefault();
  await openInstagram(url);
}

function linkify(text: string, key: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, index) => {
    if (!/^https?:\/\//.test(part))
      return <span key={`${key}-${index}`}>{part}</span>;
    const clean = part.replace(/[),.!?]+$/, '');
    return (
      <a
        key={`${key}-${index}`}
        href={clean}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(event) => void followLink(event, clean)}
      >
        {clean}
      </a>
    );
  });
}

function attachmentLabel(message: Message): string {
  switch (message.kind) {
    case 'reel':
      return 'Reel на Instagram';
    case 'share':
      return 'Вложение';
    case 'image':
      return 'Фото';
    default:
      return 'Открыть в Instagram';
  }
}

interface ChatViewProps {
  conversationId: string;
  ownerId: string | null;
  friendName: string;
  isGroup: boolean;
  participants: Record<string, string>;
  isDemo: boolean;
  demoPage: (page: number, pageSize: number) => MessagePage;
}

export function ChatView({
  conversationId,
  ownerId,
  friendName,
  isGroup,
  participants,
  isDemo,
  demoPage,
}: ChatViewProps) {
  const [pages, setPages] = useState<MessagePage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (page: number) => {
      try {
        setLoading(true);
        setError(null);
        const result = isDemo
          ? demoPage(page, PAGE_SIZE)
          : await native.messagePage(conversationId, page, PAGE_SIZE);
        setPages((current) => (page === 1 ? [result] : [...current, result]));
      } catch {
        setError('Не удалось прочитать сообщения.');
      } finally {
        setLoading(false);
      }
    },
    [conversationId, demoPage, isDemo],
  );

  useEffect(() => {
    setPages([]);
    void load(1);
  }, [load]);

  const total = pages[0]?.total ?? 0;
  const loaded = pages.reduce((sum, page) => sum + page.rows.length, 0);
  const rows = useMemo(
    () =>
      pages
        .flatMap((page) => page.rows)
        .filter((message) => message.kind !== 'system')
        .sort((left, right) =>
          left.timestamp_ms === right.timestamp_ms
            ? left.id.localeCompare(right.id)
            : left.timestamp_ms - right.timestamp_ms,
        ),
    [pages],
  );

  if (error) return <p className="empty-note">{error}</p>;
  if (pages.length === 0)
    return <Spinner size="small" label="Загружаем сообщения" />;

  let lastDay = '';
  return (
    <div className="chat">
      <div className="chat-toolbar">
        <span>Сообщения</span>
        <span>
          {loaded} из {total.toLocaleString('ru-RU')}
        </span>
      </div>
      <div className="chat-feed">
        {loaded < total && (
          <Button
            appearance="subtle"
            size="small"
            icon={<ArrowUp20Regular />}
            disabled={loading}
            onClick={() => void load(pages.length + 1)}
          >
            {loading ? 'Загружаем' : 'Показать более ранние'}
          </Button>
        )}
        {rows.map((message) => {
          const day = formatDay(message.timestamp_ms);
          const showDay = day !== lastDay;
          lastDay = day;
          const own = message.sender_id === ownerId;
          const sender =
            message.sender_name ??
            participants[message.sender_id] ??
            'Участник';
          const link =
            message.shared_url && isInstagramLink(message.shared_url)
              ? message.shared_url
              : null;
          return (
            <div key={message.id}>
              {showDay && <div className="chat-date">{day}</div>}
              <div className={`chat-row${own ? ' own' : ''}`}>
                <div className="chat-bubble">
                  {!own && isGroup && (
                    <span className="chat-sender">{sender}</span>
                  )}
                  {message.kind !== 'text' && link ? (
                    <a
                      className="chat-attachment"
                      href={link}
                      target="_blank"
                      rel="noreferrer noopener"
                      onClick={(event) => void followLink(event, link)}
                    >
                      <span>{attachmentLabel(message)}</span>
                      <Open20Regular />
                    </a>
                  ) : null}
                  {message.text && (
                    <p
                      className={message.kind === 'text' ? '' : 'chat-caption'}
                    >
                      {linkify(message.text, message.id)}
                    </p>
                  )}
                  {message.kind !== 'text' && !message.text && !link && (
                    <p className="chat-caption">{attachmentLabel(message)}</p>
                  )}
                  {message.reactions.length > 0 && (
                    <div className="chat-reactions">
                      {message.reactions.map((reaction, index) => (
                        <span
                          key={`${reaction.sender_id}-${index}`}
                          className="chat-reaction"
                          title={
                            reaction.sender_id === ownerId
                              ? 'Вы'
                              : (participants[reaction.sender_id] ?? friendName)
                          }
                        >
                          {reaction.emoji}
                        </span>
                      ))}
                    </div>
                  )}
                  <span className="chat-time">
                    {formatTime(message.timestamp_ms)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
        {rows.length === 0 && (
          <p className="empty-note">Сообщений для показа нет.</p>
        )}
      </div>
    </div>
  );
}
