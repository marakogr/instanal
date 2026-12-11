import { ActionMenu } from './ActionMenu';

export type ImportSource = 'instagram' | 'file';
export function AddDataMenu({
  onChoose,
  upwards = false,
}: {
  onChoose: (source: ImportSource) => void;
  upwards?: boolean;
}) {
  return (
    <ActionMenu
      label="Добавить данные"
      text="Добавить данные"
      primary
      upwards={upwards}
      items={[
        { label: 'Из Instagram', onSelect: () => onChoose('instagram') },
        { label: 'Из файла', onSelect: () => onChoose('file') },
      ]}
    />
  );
}
