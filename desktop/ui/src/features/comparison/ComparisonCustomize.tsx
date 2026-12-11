import { useState } from 'react';
import { Options24Regular } from '@fluentui/react-icons';
import { Modal } from '../../components/Modal';
import {
  defaultComparisonWidgets,
  sortComparisonWidgets,
  comparisonCatalog,
  type ComparisonWidgetId,
} from './catalog';

interface ComparisonCustomizeProps {
  widgets: readonly ComparisonWidgetId[];
  onChange: (widgets: ComparisonWidgetId[]) => void;
}

export function ComparisonCustomize({
  widgets,
  onChange,
}: ComparisonCustomizeProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button className="ui-button" onClick={() => setOpen(true)}>
        <Options24Regular aria-hidden="true" />
        Настроить сравнение
      </button>
      <Modal
        open={open}
        title="Графики сравнения"
        className="history-wizard"
        onClose={() => setOpen(false)}
        actions={
          <div className="dialog-button-row">
            <button
              className="ui-button"
              onClick={() => onChange([...defaultComparisonWidgets])}
            >
              Стандартный набор
            </button>
            <button
              className="ui-button ui-button--primary"
              onClick={() => setOpen(false)}
            >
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
    </>
  );
}
