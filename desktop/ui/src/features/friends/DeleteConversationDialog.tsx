import { useState } from 'react';
import { Modal } from '../../components/Modal';
import { useI18n } from '../../i18n';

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
  const { t } = useI18n();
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
    <Modal
      open={open}
      title={t('delete.title')}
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
            {t('common.cancel')}
          </button>
          <button
            className="ui-button ui-button--danger"
            disabled={busy}
            onClick={() => void remove()}
          >
            {t('common.delete')}
          </button>
        </>
      }
    >
      <p className="dialog-text">{t('delete.question', { name })}</p>
      <p className="history-note">{t('delete.note')}</p>
      {error && (
        <p className="form-error" role="alert">
          Не удалось удалить чат.
        </p>
      )}
      {busy && <p role="status">Удаляем…</p>}
    </Modal>
  );
}
