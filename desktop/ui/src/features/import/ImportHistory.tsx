import { useEffect, useState } from 'react';
import { Spinner } from '@fluentui/react-components';
import { native, type ImportEvent } from '../../data/native';

interface ImportHistoryProps {
  conversationId: string;
  isDemo: boolean;
  timezone?: string;
}

export function ImportHistory({
  conversationId,
  isDemo,
  timezone,
}: ImportHistoryProps) {
  const [events, setEvents] = useState<ImportEvent[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setEvents(null);
    setError(false);
    if (isDemo) {
      setEvents([]);
      return;
    }
    native
      .importHistory(conversationId)
      .then((history) => {
        if (!cancelled) setEvents(history);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, isDemo]);

  if (error)
    return <p className="empty-note">Не удалось прочитать историю загрузок.</p>;
  if (!events) return <Spinner size="small" label="Читаем историю загрузок" />;
  if (events.length === 0)
    return (
      <p className="empty-note">
        {isDemo
          ? 'История загрузок доступна в установленном приложении.'
          : 'Этот чат ещё не загружался.'}
      </p>
    );

  return (
    <div className="messages imports">
      <table>
        <caption>История загрузок этого чата</caption>
        <thead>
          <tr>
            <th scope="col">Когда</th>
            <th scope="col" className="numeric">
              Добавлено
            </th>
            <th scope="col" className="numeric">
              Обновлено
            </th>
            <th scope="col" className="numeric">
              Без изменений
            </th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id}>
              <td className="nowrap">
                {new Intl.DateTimeFormat('ru-RU', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: timezone,
                }).format(new Date(event.imported_at))}
              </td>
              <td className="numeric">{event.added}</td>
              <td className="numeric">{event.updated}</td>
              <td className="numeric">{event.unchanged}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
