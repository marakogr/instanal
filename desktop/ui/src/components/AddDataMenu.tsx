import { Add20Regular } from '@fluentui/react-icons';
import { useI18n } from '../i18n';

export type ImportSource = 'instagram';

export function AddDataMenu({
  onChoose,
  compact = false,
  primary = true,
}: {
  onChoose: (source: ImportSource) => void;
  compact?: boolean;
  primary?: boolean;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={`ui-button${primary ? ' ui-button--primary' : ''}${compact ? ' ui-button--icon' : ''}`}
      aria-label={t('nav.addData')}
      onClick={() => onChoose('instagram')}
    >
      {compact ? <Add20Regular aria-hidden="true" /> : t('nav.addData')}
    </button>
  );
}
