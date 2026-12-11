import { Modal } from '../../components/Modal';
import {
  defaultWidgets,
  sortWidgets,
  widgetCatalog,
  type WidgetId,
} from './catalog';

export function CustomizeDashboard({
  widgets,
  onChange,
  open,
  onClose,
}: {
  widgets: readonly WidgetId[];
  onChange: (widgets: WidgetId[]) => void;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="Графики этого чата"
      onClose={onClose}
      className="history-wizard"
      actions={
        <div className="dialog-button-row">
          <button
            className="ui-button"
            onClick={() => onChange([...defaultWidgets])}
          >
            Стандартный набор
          </button>
          <button className="ui-button ui-button--primary" onClick={onClose}>
            Готово
          </button>
        </div>
      }
    >
      <p className="history-note">
        Настройка сохраняется только для выбранного чата.
      </p>
      <div className="widget-options">
        {widgetCatalog.map((widget) => (
          <label key={widget.id} className="widget-option">
            <input
              type="checkbox"
              checked={widgets.includes(widget.id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? sortWidgets([...widgets, widget.id])
                    : widgets.filter((id) => id !== widget.id),
                )
              }
            />
            {widget.title}
          </label>
        ))}
      </div>
    </Modal>
  );
}
