import { useState } from 'react';
import { Search20Regular, Info20Regular } from '@fluentui/react-icons';
import type {
  BrowserChat,
  HistorySelection,
  LoadOutcome,
  Preview,
} from '../../data/native';
import { ChatAvatar } from './ChatAvatar';
import {
  dateInput,
  historySelection,
  presetDates,
  readableDate,
  type PeriodPreset,
} from './history-period';
import './history-wizard.css';
export { historySelection } from './history-period';

export function chatKey(chat: BrowserChat): string {
  if (chat.source_id) return `source:${chat.source_id}`;
  return chat.route ?? '';
}

export function browserChats(
  chats: BrowserChat[],
  preview: Preview | null,
): BrowserChat[] {
  const result = new Map(chats.map((chat) => [chatKey(chat), chat]));
  for (const conversation of preview?.conversations ?? []) {
    const key = `source:${conversation.id}`;
    if (!result.has(key))
      result.set(key, {
        route: null,
        source_id: conversation.id,
        name: conversation.name,
        username: conversation.username,
        is_group: conversation.is_group,
      });
  }
  return [...result.values()];
}

const reasons: Record<string, string> = {
  date_reached: 'Достигнута начальная дата',
  history_start: 'Достигнуто начало истории',
  stalled: 'Нет новых страниц — полнота не подтверждена',
  scroll_unavailable: 'Не найдено поле прокрутки — нужна ручная загрузка',
  cancelled: 'Остановлено пользователем — загружена часть истории',
  timeout: 'Истекло время старой записи — загружена часть истории',
  rate_limited: 'Instagram ограничил запросы — повторите позже',
  login_required: 'Нужен вход или ручная проверка в Instagram',
  navigation_changed: 'Открыт другой чат — загрузка остановлена',
  size_limit: 'Достигнут лимит объёма — загружена часть истории',
  browser_error: 'Ошибка браузера — полнота не подтверждена',
  server_error: 'Ошибка сервера Instagram — загружена часть истории',
  chat_unavailable:
    'Чат не открылся автоматически и не был открыт вручную за отведённое время — повторите загрузку',
  identity_mismatch:
    'Идентификатор открытого чата не совпал с выбранным — сообщения не сохранены',
};

export function LoadReport({
  outcomes,
  chats,
}: {
  outcomes: LoadOutcome[];
  chats: BrowserChat[];
}) {
  if (!outcomes.length) return null;
  return (
    <div className="dialog-stack" role="status" aria-live="polite">
      {outcomes.map((item) => (
        <p key={item.target_key} className="dialog-text">
          <strong>
            {chats.find((chat) => chatKey(chat) === item.target_key)?.name ??
              'Чат'}
          </strong>
          {' — '}
          {reasons[item.reason] ?? 'Загрузка неполная'} · найдено сообщений:{' '}
          {item.messages}
        </p>
      ))}
    </div>
  );
}

export function BrowserHistoryPicker({
  chats,
  busy,
  onLoad,
  onRefresh,
  onManual,
  initialSelection,
  preferredChat,
}: {
  chats: BrowserChat[];
  busy: boolean;
  onLoad: (selection: HistorySelection) => void;
  onRefresh?: () => void;
  onManual?: () => void;
  initialSelection?: HistorySelection | null;
  preferredChat?: BrowserChat | null;
}) {
  const today = dateInput(new Date());
  const [selected, setSelected] = useState(
    initialSelection?.targets[0]
      ? chatKey(initialSelection.targets[0])
      : preferredChat
        ? chatKey(preferredChat)
        : '',
  );
  const [query, setQuery] = useState('');
  const [preset, setPreset] = useState<PeriodPreset>(
    initialSelection ? 'custom' : 'year',
  );
  const [from, setFrom] = useState(
    initialSelection
      ? dateInput(new Date(initialSelection.from_ms))
      : presetDates('year').from,
  );
  const [through, setThrough] = useState(
    initialSelection
      ? dateInput(new Date(initialSelection.until_ms - 1))
      : today,
  );
  const chosen = chats.find((chat) => chatKey(chat) === selected);
  const selection = historySelection(chosen ? [chosen] : [], from, through);
  const visible = chats.filter((chat) =>
    `${chat.name} ${chat.username ?? ''}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );

  function choosePreset(value: PeriodPreset) {
    setPreset(value);
    if (value !== 'custom') {
      const dates = presetDates(value);
      setFrom(dates.from);
      setThrough(dates.through);
    }
  }

  return (
    <div className="history-picker">
      <label className="history-search">
        <Search20Regular aria-hidden="true" />
        <input
          type="search"
          aria-label="Поиск чата"
          placeholder="Поиск"
          value={query}
          disabled={busy}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="history-selection-meta">
        <span role="status">Выбрано: {chosen ? 1 : 0} из 1</span>
        <button
          type="button"
          className="history-link"
          disabled={busy || !chosen}
          onClick={() => setSelected('')}
        >
          Снять выбор
        </button>
      </div>
      <div
        className="history-chat-list"
        role="radiogroup"
        aria-label="Чат для загрузки"
      >
        {visible.map((chat) => {
          const name = chat.name.trim() || chat.username || 'Чат';
          const duplicate =
            name.replace(/^@/, '').toLocaleLowerCase() ===
            chat.username?.replace(/^@/, '').toLocaleLowerCase();
          return (
            <label className="history-chat-row" key={chatKey(chat)}>
              <ChatAvatar name={name} group={chat.is_group === true} />
              <span className="history-chat-name">
                <strong>{name}</strong>
                {chat.username && !duplicate && <span>{chat.username}</span>}
                {chat.is_group && <small>Группа</small>}
              </span>
              <input
                type="radio"
                name="history-chat"
                checked={selected === chatKey(chat)}
                value={chatKey(chat)}
                disabled={busy}
                onChange={() => setSelected(chatKey(chat))}
              />
            </label>
          );
        })}
        {!visible.length && (
          <p className="history-note">
            {chats.length
              ? 'Ничего не найдено. Попробуйте другое имя или ник.'
              : 'Пока не нашли чаты. Откройте переписки в браузере и обновите список.'}
          </p>
        )}
      </div>
      <p className="history-note">
        Список может быть неполным.{' '}
        {onRefresh && (
          <button
            type="button"
            className="history-link"
            disabled={busy}
            onClick={onRefresh}
          >
            Обновить список
          </button>
        )}
      </p>
      <section className="history-period-section" aria-label="Период загрузки">
        <h3>Период</h3>
        <div className="history-presets">
          {(
            [
              ['month', 'Месяц'],
              ['year', 'Год'],
              ['all', 'Всё время'],
              ['custom', 'Свой период'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={preset === value}
              disabled={busy}
              onClick={() => choosePreset(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {preset === 'custom' ? (
          <div className="history-date-fields">
            <label>
              С даты
              <input
                aria-label="С даты"
                type="date"
                value={from}
                max={through}
                disabled={busy}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label>
              По дату включительно
              <input
                aria-label="По дату включительно"
                type="date"
                value={through}
                min={from}
                max={today}
                disabled={busy}
                onChange={(event) => setThrough(event.target.value)}
              />
            </label>
          </div>
        ) : (
          <p className="history-date-summary">
            {preset === 'all'
              ? 'Вся доступная история'
              : `${readableDate(new Date(`${from}T00:00:00`).getTime())} — ${readableDate(new Date(`${through}T00:00:00`).getTime())}`}
          </p>
        )}
      </section>
      {chosen && !selection && (
        <p className="form-error" role="alert">
          Проверьте даты: начало периода не должно быть позже окончания.
        </p>
      )}
      <p className="history-browser-warning">
        <Info20Regular aria-hidden="true" />
        <span>Откроется браузер. Не переключайте в нём чаты.</span>
      </p>
      <button
        type="button"
        className="history-primary"
        disabled={busy || !selection}
        onClick={() => {
          if (selection) onLoad(selection);
        }}
      >
        Загрузить {chosen ? '1 чат' : 'чат'}
      </button>
      <p className="history-note history-single-note">
        За один раз можно загрузить один чат.
      </p>
      {onManual && (
        <details className="history-other">
          <summary>Другие способы загрузки</summary>
          <p>
            Браузер уже получил часть сообщений. Их можно сохранить без загрузки
            остальной истории.
          </p>
          <button
            type="button"
            className="history-link"
            disabled={busy}
            onClick={onManual}
          >
            Сохранить уже полученные сообщения
          </button>
        </details>
      )}
    </div>
  );
}
