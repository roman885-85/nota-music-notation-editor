/**
 * Доводка вже збережених творів: те саме, що тепер робить переведення, — для
 * нот, переведених раніше. Куплети → склади → такти (lib/nota/lyrics-repair.ts,
 * lib/nota/bar-repair.ts), повторюючи, доки є що міняти (не більше трьох
 * кругів): другий прогін repairStored уже нічого не змінює. Наприкінці —
 * переходи, записані текстом, стають знаками (lib/nota/nav-repair.ts).
 *
 * Тут лише чисті функції, без бази: застосовує їх scripts/apply-nota-repair.mts
 * (там же — які твори можна чіпати: лише «зроблено автоматично» і без жодної
 * правки людини в історії).
 *
 * Деякі твори краще не лагодити, а перевести наново (reconvertReason): там
 * давня доводка викинула справжні куплети (їхній текст лишився лише в журналі),
 * або слова з пісенника зсунуті на ноту знаками повтору. Доводка їх не чіпає.
 */

import { repairBars } from "./bar-repair"
import { repairNavigation } from "./nav-repair"
import { buildLexicon, repairSource, repairSyllables, repairVerses, type Lexicon } from "./lyrics-repair"
import { toNum } from "./music"
import { measureContexts } from "./score"
import type { NotaDoc, NotaEvent } from "./types"

export type { Lexicon }
export { buildLexicon }

/** Що з рядка nota_scores потрібно доводці. */
export type RepairContext = {
  /** nota_scores.source: omr, midi, abc, musicxml. */
  source: string
  /** nota_scores.source_file: розміри-уламки — лише в караоке (.kar). */
  sourceFile?: string
  /** nota_scores.log: чи слова зі скану PDF, чи давня доводка викинула куплети. */
  log?: string | null
  /** Словник точних джерел (buildLexicon): без нього правила обережніші. */
  lexicon?: Lexicon
}

export type RepairStage = "куплети" | "склади" | "такти" | "знаки"
export type RepairChange = { stage: RepairStage; text: string; kind?: string }
export type StoredRepair = {
  doc: NotaDoc
  /** Що змінено — для журналу твору. */
  changes: RepairChange[]
  /** Що лишено людині: вгадувати не стали. */
  left: string[]
}

/** Слова з розпізнавання: джерело omr або MIDI, куди слова перенесено з надрукованих нот. */
export function wordsRecognized(row: { source: string; log?: string | null }): boolean {
  return row.source === "omr" || /слова взято з надрукованих нот/.test(row.log ?? "")
}

/**
 * Давня доводка (до 28.09) прибирала «написи сторінки» — куплет, де мало
 * дефісів і складів менше 15 % усіх нот. У творах ABC (англійські гімни на
 * чотири голоси) так зникали справжні куплети, у розпізнаних — теж бувало.
 * Текст лишився лише в журналі, без складів — повернути можна лише
 * переведенням наново. У розпізнаному прибране бувало й сміттям — рахуємо
 * лише рядки від 8 слів.
 */
export function lostVerses(row: { source: string; log?: string | null }): string[] {
  const out: string[] = []
  const recognized = wordsRecognized(row)
  for (const line of (row.log ?? "").split("\n")) {
    const m = /з нот прибрано написи сторінки \(\d+\): (.*)$/.exec(line)
    if (!m) continue
    for (const part of m[1].split(" / ")) if (!recognized || part.trim().split(/\s+/).length >= 8) out.push(part)
  }
  return out
}

/**
 * Склади-знаки з тексту пісенника («‖:», «:‖», «–» окремою нотою), після яких у
 * куплеті ще є слова: кожен такий знак зсуває всі наступні склади на ноту.
 * Знак у самому кінці куплету нічого не зсуває — його прибирає доводка.
 */
function shiftingSigns(doc: NotaDoc): string[] {
  const out: string[] = []
  const verses: string[][] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e)
        (e.l ?? []).forEach((s, v) => {
          if (s && s !== "_") (verses[v] ??= []).push(s)
        })
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  for (const syl of verses) {
    if (!syl) continue
    syl.forEach((s, i) => {
      if (!/[\p{L}\p{N}]/u.test(s) && syl.slice(i + 1).some((x) => /\p{L}/u.test(x))) out.push(s)
    })
  }
  return out
}

/**
 * Чому твір краще перевести наново, ніж лагодити (null — лагодити):
 * - давня доводка викинула справжні куплети (lostVerses): повертає їх лише
 *   переведення (ABC — з файлу, розпізнане — ще раз Audiveris);
 * - пісня з MIDI, слова в яку вставлено з пісенника, а знаки повтору й тире
 *   з його тексту («‖:», «–») стали складами посеред куплету: кожен займає
 *   ноту, і всі наступні склади зсунуті на ноту. Прибрати знак — зсуву не
 *   виправить; новий replaceLyrics (lib/nota/omr-post.ts) ці знаки відкидає.
 */
export function reconvertReason(row: { kind: string; source: string; log?: string | null }, doc: NotaDoc | null): string | null {
  const lost = lostVerses(row)
  if (lost.length) return `давня доводка викинула справжні куплети (${lost.length}), текст лише в журналі: «${lost[0].slice(0, 60)}…»`
  if (row.kind === "song" && row.source === "midi" && /слова замінено текстом із пісенника/.test(row.log ?? "") && doc) {
    const signs = shiftingSigns(doc)
    if (signs.length) return `слова з пісенника зсунуті знаками-складами (${signs.length}: ${[...new Set(signs)].slice(0, 5).join(" ")})`
  }
  return null
}

/** Скільки триває п'єса (у цілих нотах). */
function totalLength(doc: NotaDoc): number {
  return measureContexts(doc).reduce((n, c) => n + toNum(c.length), 0)
}

/**
 * Караоке (.kar), переведене давнім імпортом: скільки тиші лишилось вписаної
 * навіть після доводки — у цілих нотах, порівняно з новим імпортом того самого
 * файлу (fresh). Такти, обрізані наступним розміром, давній імпорт добивав
 * паузами, а хорал із розмірами 15/4 · 5/2 · 18/4 ще й зсував риски. Від цілої
 * ноти й більше — такий твір краще перевести наново (для пісень це швидко:
 * лише MIDI, без розпізнавання).
 */
export function extraSilence(repaired: NotaDoc, fresh: NotaDoc): number {
  return totalLength(repaired) - totalLength(fresh)
}

/**
 * Довести збережений твір: куплети → склади → такти, доки є що міняти.
 * Чиста функція: вхідний документ не змінюється.
 */
export function repairStored(input: NotaDoc, ctx: RepairContext): StoredRepair {
  const recognized = wordsRecognized(ctx)
  const wordsSource = repairSource({ source: ctx.source, log: ctx.log })
  const karaoke = /\.kar$/i.test(ctx.sourceFile ?? "")
  const keepGaps = lostVerses(ctx).length > 0
  const changes: RepairChange[] = []
  // Що лишено людині — за останнім кругом (сталий стан); з попередніх — лише
  // те, що буває раз: «склад, мабуть, загублено» там, де прибрано знаки.
  const once: string[] = []
  let left: string[] = []
  let doc = input
  for (let round = 0; round < 3; round++) {
    const v = repairVerses(doc, { recognized, lexicon: ctx.lexicon, keepGaps })
    const s = repairSyllables(v.doc, { source: wordsSource, lexicon: ctx.lexicon })
    const b = repairBars(s.doc, { source: ctx.source, karaoke })
    for (const text of v.changes) changes.push({ stage: "куплети", text })
    s.changes.forEach((text, i) => changes.push({ stage: "склади", text, kind: s.kinds[i] }))
    for (const text of b.changes) changes.push({ stage: "такти", text })
    left = [...v.left, ...s.left, ...b.left]
    for (const x of left) if (x.startsWith(LOST_PREFIX) && !once.includes(x)) once.push(x)
    doc = b.doc
    if (!v.changes.length && !s.changes.length && !b.changes.length) break
  }
  // Переходи, записані текстом («D.S. al Fine» ремаркою), — знаками такту (п. 67).
  const nav = repairNavigation(doc)
  doc = nav.doc
  for (const text of nav.changes) changes.push({ stage: "знаки", text })
  return { doc, changes, left: [...once, ...left.filter((x) => !x.startsWith(LOST_PREFIX))] }
}

/** Так починається «склад, мабуть, загублено» (lib/nota/lyrics-repair.ts): буває лише в тому крузі, де прибрано знаки. */
const LOST_PREFIX = "після складу з дефісом прибрано знаки"

/** Скільки символів журналу — на одну доводку (поле log — TEXT, 64 КБ на все). */
const LOG_BLOCK_MAX = 6000

/**
 * Запис у журнал твору. Куплети — повністю: прибраний текст лишається лише
 * тут, щоб людина могла вписати його в редакторі. Склади — підсумком і
 * кількома прикладами, такти — як є, «людині» — що перевірити.
 */
export function repairLog(r: StoredRepair, when: string): string {
  const lines: string[] = []
  for (const c of r.changes) if (c.stage === "куплети") lines.push(`куплети: ${c.text}`)
  const syl = r.changes.filter((c) => c.stage === "склади")
  if (syl.length) {
    const kinds = new Map<string, number>()
    for (const c of syl) kinds.set(c.kind ?? "інше", (kinds.get(c.kind ?? "інше") ?? 0) + 1)
    const summary = [...kinds].map(([k, n]) => `${k} ${n}`).join(", ")
    lines.push(`склади (${summary}): ${syl.slice(0, 6).map((c) => c.text).join("; ")}${syl.length > 6 ? "; …" : ""}`)
  }
  for (const c of r.changes) if (c.stage === "такти") lines.push(`такти: ${c.text}`)
  for (const c of r.changes) if (c.stage === "знаки") lines.push(`знаки: ${c.text}`)
  for (const l of r.left) lines.push(`людині: ${l}`)
  const head = `Доводка ${when} (scripts/apply-nota-repair):`
  let out = [head, ...lines].join("\n")
  if (out.length > LOG_BLOCK_MAX) {
    // Куплети — цілком; решту вкорочуємо.
    const verses = lines.filter((l) => l.startsWith("куплети: "))
    const rest = lines.filter((l) => !l.startsWith("куплети: ")).map((l) => (l.length > 300 ? `${l.slice(0, 300)}…` : l))
    out = [head, ...verses, ...rest].join("\n")
    if (out.length > LOG_BLOCK_MAX) out = [head, ...verses, ...rest.slice(0, 10)].join("\n")
  }
  return out
}
