import { useState } from 'react';
import { Button, Checkbox } from '@fluentui/react-components';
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
      <Button
        appearance="secondary"
        icon={<Options24Regular />}
        onClick={() => setOpen(true)}
      >
        Настроить сравнение
      </Button>
      <Modal
        open={open}
        title="Графики сравнения"
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button onClick={() => onChange([...defaultComparisonWidgets])}>
              Стандартный набор
            </Button>
            <Button appearance="primary" onClick={() => setOpen(false)}>
              Готово
            </Button>
          </>
        }
      >
        <p className="dialog-text">
          Набор графиков общий для режима сравнения и сохраняется отдельно от
          карточек друзей.
        </p>
        <div className="widget-options">
          {comparisonCatalog.map((widget) => (
            <Checkbox
              key={widget.id}
              label={widget.title}
              checked={widgets.includes(widget.id)}
              onChange={(_, data) =>
                onChange(
                  sortComparisonWidgets(
                    data.checked === true
                      ? [...widgets, widget.id]
                      : widgets.filter((id) => id !== widget.id),
                  ),
                )
              }
            />
          ))}
        </div>
      </Modal>
    </>
  );
}
