import { Add20Regular } from '@fluentui/react-icons';
import { ActionMenu } from './ActionMenu';
import { useI18n } from '../i18n';

export type ImportSource = 'instagram' | 'file';

export function AddDataMenu({
  onChoose,
  compact = false,
  upwards = false,
  primary = true,
}: {
  onChoose: (source: ImportSource) => void;
  compact?: boolean;
  upwards?: boolean;
  primary?: boolean;
}) {
  const { t } = useI18n();
  return (
    <ActionMenu
      label={t('nav.addData')}
      text={compact ? undefined : t('nav.addData')}
      icon={compact ? <Add20Regular /> : undefined}
      primary={primary}
      upwards={upwards}
      items={[
        {
          label: t('nav.fromInstagram'),
          onSelect: () => onChoose('instagram'),
        },
        { label: t('nav.fromFile'), onSelect: () => onChoose('file') },
      ]}
    />
  );
}
