import { Modal } from '../../components/Modal';
import {
  defaultComparisonWidgets,
  sortComparisonWidgets,
  comparisonCatalog,
  type ComparisonWidgetId,
} from './catalog';

interface ComparisonCustomizeProps {
  open: boolean;
  widgets: readonly ComparisonWidgetId[];
  onChange: (widgets: ComparisonWidgetId[]) => void;
  onClose: () => void;
}

export function ComparisonCustomize({
  open,
  widgets,
  onChange,
  onClose,
}: ComparisonCustomizeProps) {
  return (
    <Modal
      open={open}
      title="Графики сравнения"
      className="history-wizard"
      onClose={onClose}
      actions={
        <div className="dialog-button-row">
          <button
            className="ui-button"
            onClick={() => onChange([...defaultComparisonWidgets])}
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
        Набор графиков общий для режима сравнения и сохраняется отдельно от
        карточек чатов.
      </p>
      <div className="widget-options">
        {comparisonCatalog.map((widget) => (
          <label key={widget.id} className="widget-option">
            <input
              type="checkbox"
              checked={widgets.includes(widget.id)}
              onChange={(event) =>
                onChange(
                  sortComparisonWidgets(
                    event.target.checked
                      ? [...widgets, widget.id]
                      : widgets.filter((id) => id !== widget.id),
                  ),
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
