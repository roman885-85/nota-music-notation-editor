/**
 * Заміна components/i18n/lang-provider для програми на комп'ютері: ті самі
 * useT/useLang, але словник — вбудований (мова з меню програми), без Next.
 */

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { localePath, makeT, type Locale, type T } from "@/lib/i18n"
import type { LibraryText } from "@/lib/nota/sound-library"
import ru from "@/lib/dicts/ru"
import en from "@/lib/dicts/en"

const DICTS: Record<Locale, Record<string, string> | null> = { uk: null, ru, en }

/** Слова, яких у словнику немає: назви інструментів, що прийшли з каталогом бібліотеки (sounds.ts). */
export function addWords(list: readonly LibraryText[]) {
  for (const w of list) {
    ;(ru as Record<string, string>)[w.uk] ??= w.ru
    ;(en as Record<string, string>)[w.uk] ??= w.en
  }
}

type LangValue = { lang: Locale; t: T; href: (path: string) => string }

const LangContext = createContext<LangValue>({ lang: "uk", t: makeT(null), href: (p) => p })

export function tFor(lang: Locale): T {
  return makeT(DICTS[lang])
}

export function LangProvider({ lang, children }: { lang: Locale; children: ReactNode }) {
  const value = useMemo<LangValue>(() => ({ lang, t: tFor(lang), href: (path) => localePath(lang, path) }), [lang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export function useLang(): Locale {
  return useContext(LangContext).lang
}

export function useT(): T {
  return useContext(LangContext).t
}

export function useLocalePath(): (path: string) => string {
  return useContext(LangContext).href
}
