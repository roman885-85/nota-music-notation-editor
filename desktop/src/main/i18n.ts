/**
 * Мова меню й вікон програми — ті самі словники, що й на сайті (ключ —
 * українська фраза). Мова — з налаштувань, інакше за мовою системи.
 */

import { app } from "electron"
import { format, type TranslateVars } from "@/lib/i18n"
import ru from "@/lib/dicts/ru"
import en from "@/lib/dicts/en"
import type { Lang } from "../shared/ipc"

const DICTS: Record<Lang, Record<string, string> | null> = { uk: null, ru, en }

export function systemLang(): Lang {
  const list = [...app.getPreferredSystemLanguages(), app.getLocale()].map((x) => x.toLowerCase())
  for (const l of list) {
    if (l.startsWith("uk")) return "uk"
    if (l.startsWith("ru") || l.startsWith("be")) return "ru"
    if (l.startsWith("en")) return "en"
  }
  return "en"
}

export function translator(lang: Lang) {
  const dict = DICTS[lang]
  return (text: string, vars?: TranslateVars) => format((dict && dict[text]) || text, vars)
}

export type Tr = ReturnType<typeof translator>
