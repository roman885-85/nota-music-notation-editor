/**
 * Звірка розпізнаного з оригіналом.
 *
 * Власник (29.09): «для достовірності правильного розпізнавання нот потрібно порівнювати
 * розпізнаний документ з оригіналом». Для PDF, набраних у нотних програмах, оригінал є
 * точно — у текстовому шарі (lib/nota/pdf-text.ts). Звіряємо три речі:
 * - слова: вирівнюємо розпізнані склади з надрукованими й беремо надруковані
 *   (lib/nota/lyrics-verify.ts);
 * - ноти: скільки голівок нот надруковано і скільки розпізнано — загублена система чи
 *   сторінка, подвоєний нотоносець видно одразу;
 * - нотоносці: скільки партій підписано в першій системі і скільки вийшло.
 * Що не зійшлося — у «сумнівах»: такий твір не показується відвідувачам, доки його не
 * перегляне людина (статус «звірити з оригіналом»).
 */
import { verifyLyrics, type LyricsCheck } from "./lyrics-verify"
import { cloneDoc } from "./score"
import type { PdfOriginal } from "./pdf-text"
import type { NotaDoc, NotaEvent } from "./types"

export type OriginalCheck = {
  lyrics: LyricsCheck | null
  /** Голівки нот: надруковано / розпізнано (null — нотного шрифту в PDF не видно). */
  heads: { original: number; recognized: number } | null
  /** Партії: підписи нотоносців першої системи / скільки партій розпізнано (null — підписів немає). */
  parts: { labels: string[]; recognized: number } | null
  /** Що не зійшлося з оригіналом (порожньо — усе зійшлося). */
  doubts: string[]
}

/** Надруковані голівки нот: кожна нота акорду окремо, форшлаги теж. */
export function countNoteHeads(doc: NotaDoc): number {
  let n = 0
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e) n += e.n.length
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return n
}

/**
 * Похибка голівок, з якою ще можна показувати. Менше надрукованого на 12 % — загублено
 * ноти. Більше — не завжди вада: у хорі на двох нотоносцях унісон двох голосів надруковано
 * однією голівкою, а в розпізнаному це дві ноти, тож угору допуск ширший — 30 %.
 */
const HEADS_LOST = 0.12
const HEADS_EXTRA = 0.3
/**
 * Підписи, за якими число партій звіряти можна: хорові голоси й звичайні інструменти хорових
 * партитур. В оркестрових партитурах підписи двоярусні («Малые» + «I», «II») — там рахунок
 * за підписами ненадійний, лише для відома.
 */
const VOICE_LABEL = /^(soprano|sopr|alto|tenor|ten|bass|baritone|bar|voice|melody|piano|pno|organ|choir|s|a|t|b|сопрано|альт|тенор|бас|баритон|голос|мелодия|мелодія|фортепиано|фортепіано|орган|хор|с|а|т|б)\.?\s*(i{1,3}|[12])?\.?$/i
/** Нижче цієї частки підтверджених складів слова вважаються не розпізнаними. */
const LYRICS_CONFIRMED_MIN = 0.6

export function checkAgainstOriginal(input: NotaDoc, original: PdfOriginal): { doc: NotaDoc; check: OriginalCheck; notes: string[] } {
  const notes: string[] = []
  const doubts: string[] = []

  let lyr: { doc: NotaDoc; check: LyricsCheck | null; notes: string[] }
  if (original.noLyrics) {
    // Інструментальний твір: усе, що розпізнано як слова («mp», «mf», «pizz.»), — сміття.
    const cleaned = cloneDoc(input)
    let removed = 0
    const walk = (list: NotaEvent[]) => {
      for (const e of list) {
        if ("tup" in e) walk(e.e)
        else if ("n" in e && e.l) {
          removed += e.l.filter((x) => x && x !== "_").length
          delete e.l
        }
      }
    }
    for (const m of cleaned.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
    lyr = removed
      ? { doc: cleaned, check: null, notes: [`слова: в оригіналі слів під нотами немає (інструментальний твір) — прибрано розпізнане як слова: ${removed}`] }
      : { doc: input, check: null, notes: [] }
  } else lyr = verifyLyrics(input, original.syllables)
  notes.push(...lyr.notes)
  const doc = lyr.doc
  if (lyr.check && lyr.check.recognized >= 20 && lyr.check.confirmed < LYRICS_CONFIRMED_MIN) {
    doubts.push(`слова: з надрукованими збіглося лише ${Math.round(lyr.check.confirmed * 100)} % розпізнаних складів`)
  }

  let heads: OriginalCheck["heads"] = null
  if (original.noteHeads >= 30) {
    heads = { original: original.noteHeads, recognized: countNoteHeads(doc) }
    const diff = heads.recognized / heads.original - 1
    const line = `ноти: надруковано ${heads.original} голівок нот, розпізнано ${heads.recognized} (${diff >= 0 ? "+" : "−"}${Math.abs(Math.round(diff * 100))} %)`
    notes.push(line)
    if (diff < -HEADS_LOST || diff > HEADS_EXTRA) doubts.push(line)
  }

  let parts: OriginalCheck["parts"] = null
  if (original.staffLabels.length) {
    parts = { labels: original.staffLabels, recognized: doc.parts.length }
    const line = `партії: в оригіналі ${parts.labels.length} (${parts.labels.join(", ")}), розпізнано ${parts.recognized}`
    notes.push(line)
    // Підпис — один на нотоносець; у розпізнаному партія буває з двох нотоносців (фортепіано,
    // хор на двох нотоносцях однією партією) — тож збіг або з партіями, або з нотоносцями.
    const staves = doc.parts.reduce((n, p) => n + p.staves.length, 0)
    const voices = parts.labels.every((l) => l.split(/\s+(?=\S{2,})/).every((w) => VOICE_LABEL.test(w.trim())))
    if (voices && parts.labels.length !== parts.recognized && parts.labels.length !== staves) doubts.push(line)
  }

  if (doubts.length) notes.push(`НЕ ЗІЙШЛОСЯ З ОРИГІНАЛОМ — потрібен погляд людини: ${doubts.join("; ")}`)
  return { doc, check: { lyrics: lyr.check, heads, parts, doubts }, notes }
}
