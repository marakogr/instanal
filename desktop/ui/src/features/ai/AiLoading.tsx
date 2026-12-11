import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/messages';

const PHRASES: MessageKey[] = [
  'ai.loading.collect',
  'ai.loading.rhythm',
  'ai.loading.reactions',
  'ai.loading.coverage',
  'ai.loading.summary',
];

export function AiLoading() {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(
      () => setIndex((value) => (value + 1) % PHRASES.length),
      2600,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="ai-loading" role="status" aria-live="polite">
      <span className="ai-loading__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="ai-loading__phrase" key={index}>
        {t(PHRASES[index] ?? 'ai.loading.collect')}
      </span>
    </div>
  );
}
