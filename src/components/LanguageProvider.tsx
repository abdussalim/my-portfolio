'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { translations } from '@/data/content';

export type Lang = 'en' | 'id';

interface LanguageContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  t: (key: string) => string;
  loc: <T>(obj?: Record<Lang, T> | null) => T | '';
}

const LANG_KEY = 'portfolio-language';
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(LANG_KEY);
      if (stored === 'id') {
        setLangState('id');
        document.documentElement.lang = 'id';
      }
    } catch {
      /* storage unavailable */
    }
  }, []);

  const setLang = useCallback((next: Lang) => {
    const safe: Lang = next === 'id' ? 'id' : 'en';
    setLangState(safe);
    document.documentElement.lang = safe;
    try {
      window.localStorage.setItem(LANG_KEY, safe);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'en' ? 'id' : 'en');
  }, [lang, setLang]);

  const t = useCallback(
    (key: string) => {
      const dict = translations as Record<Lang, Record<string, string>>;
      return dict[lang]?.[key] ?? dict.en?.[key] ?? '';
    },
    [lang],
  );

  const loc = useCallback(
    <T,>(obj?: Record<Lang, T> | null): T | '' => {
      if (!obj) return '';
      return obj[lang] ?? obj.en ?? '';
    },
    [lang],
  );

  const value = useMemo(() => ({ lang, setLang, toggleLang, t, loc }), [lang, setLang, toggleLang, t, loc]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within LanguageProvider');
  return ctx;
}
