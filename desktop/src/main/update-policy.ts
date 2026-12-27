/**
 * Коли програма сама питає сайт про нову версію і коли знову питає про неї людину.
 *
 * Власник 25.11.2026: «nota не обновилась в программах». До 1.0.21 програма питала сайт лише під час запуску й не
 * частіше ніж раз на 20 годин, а поки була відкрита — ніколи: нова версія приходила хіба наступного дня. Тепер —
 * під час кожного запуску (якщо від минулої перевірки минула година) і кожні 3 години, поки програма відкрита.
 * Щоб часті перевірки не набридали, «Пізніше» на питання про нову версію відкладає питання про неї на добу,
 * «Пропустити цю версію» — назавжди (з меню «Перевірити оновлення…» питання є завжди).
 *
 * Тут лише рішення, без Electron, — їх перевіряє desktop/scripts/update-check.mjs.
 */

/** Запуск програми: питати сайт, якщо від минулої перевірки минуло стільки. */
export const UPDATE_MIN_GAP_MS = 3600_000
/** Поки програма відкрита — питати сайт так часто. */
export const UPDATE_EVERY_MS = 3 * 3600_000
/** «Пізніше» — не питати людину про ту саму версію стільки часу. */
export const LATER_MS = 20 * 3600_000
/** Оновлення доповнень і нові набори звуків — як і раніше, раз на добу. */
export const ADDONS_EVERY_MS = 20 * 3600_000

export type UpdateMemory = {
  lastUpdateCheck?: number
  skipVersion?: string
  laterVersion?: string
  laterAt?: number
  lastAddonCheck?: number
}

/** Пора самій програмі спитати сайт про нову версію. */
export function updateDue(m: UpdateMemory, now: number, minGap = UPDATE_MIN_GAP_MS): boolean {
  return now - (m.lastUpdateCheck ?? 0) >= minGap
}

/** Чи показувати людині питання про цю версію: з меню — завжди; само — ні після «Пропустити», ні до доби після «Пізніше». */
export function shouldAsk(m: UpdateMemory, version: string, now: number, manual: boolean): boolean {
  if (manual) return true
  if (m.skipVersion === version) return false
  if (m.laterVersion === version && now - (m.laterAt ?? 0) < LATER_MS) return false
  return true
}

/** Пора перевірити доповнення й набори звуків (раз на добу; до 1.0.21 мітки не було — рахуємо від перевірки оновлень). */
export function addonsDue(m: UpdateMemory, now: number): boolean {
  return now - (m.lastAddonCheck ?? m.lastUpdateCheck ?? 0) >= ADDONS_EVERY_MS
}

/** Скільки тексту про нову версію вміщає системне вікно-питання: довше — і кнопки внизу з'їжджають за край екрана. */
export const NOTES_MAX = 900

/**
 * Опис випуску для вікна «Вийшла нова версія»: коротка частина — до першого підзаголовка («### …»), цілими абзацами й не
 * довша за NOTES_MAX. Повний опис буває на кілька екранів (сторінка /notes/desktop і GitHub), а системне вікно не
 * гортається. Позначки розмітки (**, `) прибираються: вікно показує простий текст.
 */
export function briefNotes(notes: string, max = NOTES_MAX): string {
  const plain = notes
    .split(/^#{2,6}\s/m)[0]
    .replace(/\*\*|`/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Рядки в файлі перенесено на 120 знаках — у вузькому вікні системи це рвані рядки: абзац і пункт — одним рядком.
    .replace(/(?<!\n)\n(?!\s*\n|\s*[-•] )[ \t]*/g, " ")
    .trim()
  if (plain.length <= max) return plain
  let out = ""
  // Абзаци й пункти переліку — цілими, поки вміщаються.
  for (const part of plain.split(/\n(?=\s*\n|\s*[-•] )/)) {
    if (out.length + part.length + 1 > max) break
    out += `${out ? "\n" : ""}${part}`
  }
  return `${(out || plain.slice(0, max)).trimEnd()}\n…`
}
