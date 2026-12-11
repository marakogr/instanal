import { useState } from 'react';
import { Modal } from '../../components/Modal';

interface DeleteConversationDialogProps {
  name: string;
  onDelete: () => Promise<void>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DeleteConversationDialog({
  name,
  onDelete,
  open,
  onOpenChange,
}: DeleteConversationDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function remove() {
    setBusy(true);
    setError(false);
    try {
      await onDelete();
      onOpenChange(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        title="Удалить чат?"
        className="history-wizard"
        canClose={!busy}
        onClose={() => onOpenChange(false)}
        actions={
          <>
            <button
              className="ui-button"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Отмена
            </button>
            <button
              className="ui-button ui-button--danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              Удалить
            </button>
          </>
        }
      >
        <p className="dialog-text">Удалить чат с {name} из приложения?</p>
        <p className="history-note">
          Переписка и статистика удалятся только с этого компьютера. Сам чат в
          Instagram и исходный файл останутся без изменений.
        </p>
        {error && (
          <p className="form-error" role="alert">
            Не удалось удалить чат.
          </p>
        )}
        {busy && <p role="status">Удаляем…</p>}
      </Modal>
    </>
  );
}
