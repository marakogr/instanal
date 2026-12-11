import { Checkbox } from '@fluentui/react-components';
import type { Preview } from '../../data/native';

export function ManualImportPicker({
  preview,
  selected,
  busy,
  onChange,
}: {
  preview: Preview;
  selected: string[];
  busy: boolean;
  onChange: (ids: string[]) => void;
}) {
  return (
    <div className="dialog-stack">
      <p className="history-note">
        Это уже полученные сообщения, без загрузки остальной истории. Выберите,
        что сохранить.
      </p>
      <div className="history-selection-meta">
        <span>Выбрано: {selected.length}</span>
        <button
          className="history-link"
          disabled={busy}
          onClick={() =>
            onChange(
              preview.conversations
                .filter((item) => item.importable)
                .map((item) => item.id),
            )
          }
        >
          Выбрать все
        </button>
      </div>
      <div className="history-chat-list">
        {preview.conversations.map((item) => (
          <label key={item.id} className="history-chat-row">
            <Checkbox
              checked={selected.includes(item.id)}
              disabled={!item.importable || busy}
              onChange={(_, data) =>
                onChange(
                  data.checked === true
                    ? [...selected, item.id]
                    : selected.filter((id) => id !== item.id),
                )
              }
            />
            <span className="history-chat-name">
              <strong>{item.name}</strong>
              {item.is_group && <small>Группа</small>}
            </span>
            <span>{item.records}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
