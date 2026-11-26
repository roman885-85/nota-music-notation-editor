import type { Locale } from "@/lib/i18n"

/**
 * Назви нот і ладів мовою сторінки: «соль мажор», «соль мажор», «G major».
 * Індекс — півтони від до (0 = до / C).
 */
export const NOTE_NAMES: Record<Locale, string[]> = {
  uk: ["до", "до-дієз", "ре", "мі-бемоль", "мі", "фа", "фа-дієз", "соль", "ля-бемоль", "ля", "сі-бемоль", "сі"],
  ru: ["до", "до-диез", "ре", "ми-бемоль", "ми", "фа", "фа-диез", "соль", "ля-бемоль", "ля", "си-бемоль", "си"],
  en: ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"],
}

export const MODE_NAMES: Record<Locale, { major: string; minor: string }> = {
  uk: { major: "мажор", minor: "мінор" },
  ru: { major: "мажор", minor: "минор" },
  en: { major: "major", minor: "minor" },
}

export function noteName(semitone: number, lang: Locale = "uk"): string {
  return NOTE_NAMES[lang][((semitone % 12) + 12) % 12]
}

// ── Тональність для підпису: «ля-мажор» + 2 → «си-мажор» ─────────────────────

const PARSE: [RegExp, number][] = [
  [/^до[-\s]?диез/, 1],
  [/^ре[-\s]?бемоль/, 1],
  [/^до/, 0],
  [/^ре[-\s]?диез/, 3],
  [/^ми[-\s]?бемоль|^мі[-\s]?бемоль/, 3],
  [/^ре/, 2],
  [/^ми|^мі/, 4],
  [/^фа[-\s]?диез/, 6],
  [/^соль[-\s]?бемоль/, 6],
  [/^фа/, 5],
  [/^соль[-\s]?диез/, 8],
  [/^ля[-\s]?бемоль/, 8],
  [/^соль/, 7],
  [/^ля[-\s]?диез/, 10],
  [/^си[-\s]?бемоль|^сі[-\s]?бемоль/, 10],
  [/^ля/, 9],
  [/^си|^сі/, 11],
]

/** Назва тональності після транспонування; null — коли збірник пише щось складніше. */
export function transposeKey(tune: string, semitones: number, lang: Locale = "uk"): string | null {
  const t = tune.trim().toLowerCase()
  if (!t || /[а-я]\)/.test(t)) return null
  const mode = /минор|мінор/.test(t) ? "minor" : /мажор/.test(t) ? "major" : ""
  const hit = PARSE.find(([re]) => re.test(t))
  if (!hit || !mode) return null
  return `${noteName(hit[1] + semitones, lang)} ${MODE_NAMES[lang][mode]}`
}
