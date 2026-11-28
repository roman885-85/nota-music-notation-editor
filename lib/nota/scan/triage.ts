/**
 * Приоритеты владельца (26.11.2026) для того, что сканер сказал о прочитанном PDF:
 *   1 — ноты и их «грамматика» (высоты, длительности, такты, голоса, ключ и размер);
 *   2 — вид и место нот: полное соответствие оригиналу (штили, флажки, дуги и лиги, линии);
 *   3 — остальные знаки и надписи, описывающие способ игры и рекомендации (слова под нотами, темп, оттенки, штрихи,
 *       переходы): в последнюю очередь, а что не прочиталось — пропускается С ЗАМЕЧАНИЯМИ.
 * Замечания и остаток знаков сортируются на «ноты и их вид» (noteIssues — их человек должен проверить, они решают,
 * открывать ли прочитанное с вопросом) и «пропущено» (skipped — перечень надписей и знаков игры, которые не вошли; не
 * мешают открыть ноты и не отправляют файл на распознавание по картинке). Сканер сам (Python tools/scan и TS) этого
 * не делает: его ворота остаются строгими, «чисто» — по-прежнему ни замечаний, ни остатка.
 */

/** Замечания о надписях и знаках игры (пункт 3). Всё остальное в замечаниях — ноты и их вид (пункты 1–2). */
const TEXT_PROBLEM = new RegExp(
  [
    "неразобранный текст", // шапка и ремарки над первой системой
    "слово оборвано",
    "слог",
    "в словах под нотами",
    "строка слов",
    "слоги строк",
    "куплет", // порядок куплетов, «под знаком повтора N куплетов»
    "в буквенном аккорде", // аккорд над нотами: надпись
    "оттенка", // два разных оттенка у одной ноты
    "транспонирующего инструмента", // ноты записаны как напечатаны — верно; пометка о строе
    "знак сеньо",
    "переход D\\.",
    "переход на коду",
    "кода не сыграется",
    "слово Fine",
    "порядок исполнения",
    "раздел «",
  ].join("|"),
)

/** Остаток знаков без места: надпись (буква без подписи или с подписью) и знаки игры — штрихи, вилки, оттенки (пункт 3). */
export function isTextLeft(label: string | null): boolean {
  return label === null || label.startsWith("t:")
}
export function isPlayMarkLeft(label: string | null): boolean {
  return label !== null && (label.startsWith("x:") || label === "wedge")
}

/**
 * Точки, чёрточки и «коробочки» до 2 pt без места (точка над «й», чёрточка переноса и подчёркивания в слове, мелкий мусор
 * вёрстки) — части надписей, а не нот: нотные линии, штили и дуги длиннее. По корпусу (эталоны 23.11) из 4 647 остатков вида r:box/r:v/r:h/line до 2 pt — 1 764.
 */
function isSpeck(label: string | null, l: readonly unknown[]): boolean {
  if (label === null || !(label.startsWith("r:") || label === "line")) return false
  return Math.max(Number(l[5]) || 0, Number(l[6]) || 0) <= 2.0
}

export type Triage = {
  /** Нарушения нот и их вида (пункты 1–2): ритм, голоса, высоты, лиги, штили, линии. */
  noteIssues: string[]
  /** Что не вошло (пункт 3): надписи, слова под нотами, знаки игры — с пояснением, что именно. */
  skipped: string[]
  /** Знаков нот и их вида без места в нотах (головки, штили, точки, дуги, линии). */
  leftNotes: number
  /** Сколько из noteIssues — замечания (а не остаток). */
  noteProblems: number
}

type Left = readonly (readonly unknown[])[]

export function triage(problems: readonly string[], left: Left, unread: readonly string[] = [], inStaff: readonly boolean[] = []): Triage {
  const noteIssues: string[] = []
  const skipped: string[] = []
  for (const p of problems) (TEXT_PROBLEM.test(p) ? skipped : noteIssues).push(p)
  const noteProblems = noteIssues.length
  let leftNotes = 0
  let leftText = 0
  let leftMarks = 0
  let leftUnknown = 0
  left.forEach((l, i) => {
    const label = (l[1] ?? null) as string | null
    // Неподписанный знак в нотном поле — возможно, нотный знак неизвестной формы, а не надпись: к нотам
    // (класс −1 — знак шрифта без класса: мелкие обрывки дуг, цифры в рамках; к нотам не относим)
    if (label === null && inStaff[i] && Number(l[2]) >= 0) leftUnknown++
    else if (isTextLeft(label) || isSpeck(label, l)) leftText++
    else if (isPlayMarkLeft(label)) leftMarks++
    else leftNotes++
  })
  if (leftUnknown) noteIssues.push(`знаков без подписи в нотном поле (форма не опознана — возможно, нотный знак): ${leftUnknown}`)
  leftNotes += leftUnknown
  if (leftNotes - leftUnknown) noteIssues.push(`знаков нот и их вида без места в нотах: ${leftNotes - leftUnknown}`)
  // строки шапки и ремарок, где не все знаки опознаны: сама надпись не вошла
  const seen = new Set<string>()
  for (const tx of unread) {
    const t = tx.replace(/\s+/g, " ").trim()
    if (!t || seen.has(t)) continue
    seen.add(t)
    skipped.push(`надпись не прочитана и пропущена: «${t.length > 70 ? `${t.slice(0, 70)}…` : t}»`)
  }
  if (leftText) skipped.push(`знаков надписей без места (пропущены): ${leftText}`)
  if (leftMarks) skipped.push(`знаков игры (штрихи, вилки) без места (пропущены): ${leftMarks}`)
  return { noteIssues, skipped, leftNotes, noteProblems }
}

/**
 * Файл «не нашего набора» (другой нотный шрифт и т. п.): нот и их вида без места слишком много — читать его надо
 * распознаванием по картинке. Надписи на это не влияют: ноты при них читаются верно.
 */
export const MAX_NOTE_LEFT = 20
export const MAX_NOTE_PROBLEMS = 12
export function isOurSet(t: Triage, bars: number): boolean {
  return bars > 0 && t.leftNotes <= MAX_NOTE_LEFT && t.noteProblems <= MAX_NOTE_PROBLEMS
}
