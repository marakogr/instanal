import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { messages, type MessageKey } from './messages';

export const LOCALES = [
  { id: 'ru', label: 'Русский' },
  { id: 'en', label: 'English' },
  { id: 'uk', label: 'Українська' },
  { id: 'de', label: 'Deutsch' },
  { id: 'fr', label: 'Français' },
  { id: 'es', label: 'Español' },
  { id: 'tr', label: 'Türkçe' },
  { id: 'zh', label: '中文' },
  { id: 'ja', label: '日本語' },
] as const;

export type Locale = (typeof LOCALES)[number]['id'];
const STORAGE_KEY = 'instanal.locale';
const supported = new Set<string>(LOCALES.map((item) => item.id));

function detect(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && supported.has(saved)) return saved as Locale;
  } catch {
    // Fall through to the system language.
  }
  const language = navigator.language?.toLowerCase() ?? 'en';
  const base = language.split('-')[0] ?? 'en';
  if (supported.has(base)) return base as Locale;
  return 'en';
}

interface I18nValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detect);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice still applies to the current session.
    }
  }, []);

  const value = useMemo<I18nValue>(() => {
    const t: I18nValue['t'] = (key, params) => {
      const entry = messages[key] as Record<string, string>;
      const template = entry[locale] ?? entry.en ?? entry.ru ?? key;
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (_, name: string) =>
        String(params[name] ?? `{${name}}`),
      );
    };
    return { locale, setLocale, t };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}
