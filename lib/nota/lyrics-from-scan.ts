/**
 * Слова з надрукованих нот для нот без слів (MIDI): із розпізнаних PDF твору вибрати найкраще
 * перенесення (журнал, п. 26). Та сама логіка для черги (lib/nota-convert.ts, addLyricsFromScan) і
 * для пробного прогону (scripts/check-lyrics-transfer.mts) — щоб перевіряти рівно те, що робить сайт.
 *
 * Кандидати: кожен PDF окремо і (коли їх кілька) усі разом по черзі — буває друга сторінка
 * (продовження), а буває той самий твір з іншої збірки. Слова розпізнаного PDF спершу
 * виправляються за текстом самого PDF (набраного в нотній програмі), потім переносяться.
 */
import { sameWorkFile, transferLyrics, type TransferResult } from "./lyrics-transfer"
import { verifyLyrics } from "./lyrics-verify"
import { melodyToVoiceOne, vocalMelody } from "./melody-voice"
import { mxlToNota } from "./omr-join"
import { checkAgainstPrinted, fillFromPrinted } from "./printed-check"
import { addVocalStaff } from "./vocal-staff"
import type { PdfOriginal } from "./pdf-text"
import type { NotaDoc } from "./types"

export type RecognizedScan = { file: string; mxl: ArrayBuffer[]; original: PdfOriginal | null }

export const scanFileName = (f: string) => f.split("?")[0].split("/").pop() ?? "score.pdf"

export async function lyricsFromScans(
  doc: NotaDoc,
  recognized: RecognizedScan[],
  opts: { title?: string; lang?: string; sourceFile: string },
): Promise<{ best: TransferResult | null; notes: string[]; failed: string[] }> {
  const candidates = recognized.map((r) => [r])
  if (recognized.length > 1) candidates.push(recognized)
  let best: TransferResult | null = null
  let notes: string[] = []
  const failed: string[] = []
  for (const c of candidates) {
    let scanned: NotaDoc
    try {
      scanned = await mxlToNota(
        c.flatMap((r) => r.mxl),
        scanFileName(c[0].file),
        { lang: opts.lang },
      )
    } catch (err) {
      failed.push(`${scanFileName(c[0].file)}: ${(err as Error).message.slice(0, 120)}`)
      continue
    }
    const original = c.length === 1 ? c[0].original : null
    let verified: string[] = []
    if (original?.syllables.length) {
      const checked = verifyLyrics(scanned, original.syllables)
      scanned = checked.doc
      verified = checked.notes.map((n) => `PDF для слів — ${n}`)
    }
    const same = { title: opts.title, sameFile: c.every((r) => sameWorkFile(r.file, opts.sourceFile)) }
    let t = transferLyrics(doc, scanned, same)
    // Мелодія MIDI розсипана по голосах (фортепіанний виклад на одному нотоносці, мелодія подвоєна
    // супроводом): знайти її за вокальною лінією скану, зібрати в перший голос і перенести ще раз.
    if (!t.accepted) {
      const tune = vocalMelody(doc, scanned)
      const revoiced = tune ? melodyToVoiceOne(doc, tune.staff, tune.notes) : null
      const again = revoiced ? transferLyrics(revoiced, scanned, same) : null
      if (tune && again?.accepted) {
        t = again
        verified = [...verified, `мелодію MIDI (нотоносець ${tune.staff + 1}; збіг із вокальною лінією PDF ${Math.round(tune.rate * 100)} %) зібрано в перший голос — була розкидана по голосах`]
      }
    }
    // Набраний PDF: діри в куплетах — надрукованим текстом, де нот рівно стільки, скільки пропущено
    // складів; далі кожен куплет — проти точного тексту, і що не читається, як надруковано, — геть.
    if (t.accepted && original?.syllables.length) {
      const fill = fillFromPrinted(t.doc, original.syllables)
      if (fill.filled) {
        t = { ...t, doc: fill.doc, stats: { ...t.stats, placed: t.stats.placed + fill.filled } }
        verified = [...verified, `діри в куплетах заповнено надрукованим текстом: ${fill.filled} складів`]
      }
      const chk = checkAgainstPrinted(t.doc, original.syllables)
      const kept = chk.checks.filter((x) => x.kept)
      const dropped = chk.checks.filter((x) => !x.kept)
      const why = dropped.map((x) => `куплет ${x.verse + 1}: ${x.why}`).join("; ")
      if (!kept.length) t = { ...t, doc, accepted: false, moved: 0, why: `перенесене не читається, як надруковано в PDF (${why})` }
      else {
        t = { ...t, doc: chk.doc, stats: { ...t.stats, placed: kept.reduce((n, x) => n + x.syllables, 0), versesPlaced: kept.length } }
        const removed = kept.reduce((n, x) => n + (x.removed ?? 0), 0)
        if (removed) verified = [...verified, `прибрано слова, яких у надрукованому немає (домисли розпізнавання): ${removed} складів`]
        if (dropped.length) verified = [...verified, `звірено з надрукованим текстом — не перенесено ${why}`]
      }
    }
    // Слова нота-в-ноту не лягли (фортепіанний MIDI: мелодія іншим ритмом), а PDF набраний і його
    // вокальна строка збігається з MIDI — додати її окремою партією «Голос» зі словами.
    if (!t.accepted && original?.syllables.length) {
      const vocal = addVocalStaff(doc, scanned)
      const full = vocal ? fillFromPrinted(vocal.doc, original.syllables) : null
      const chk = full ? checkAgainstPrinted(full.doc, original.syllables) : null
      const kept = chk?.checks.filter((x) => x.kept) ?? []
      if (vocal && chk && kept.length) {
        t = {
          ...t,
          doc: chk.doc,
          accepted: true,
          why: undefined,
          moved: vocal.notes,
          stats: { ...t.stats, placed: kept.reduce((n, x) => n + x.syllables, 0), versesPlaced: kept.length, where: "окрема партія «Голос» з PDF" },
        }
        verified = [
          ...verified,
          `слова — окремою партією «Голос» з надрукованих нот над нотами MIDI (вокальна строка збігається з MIDI на ${Math.round(vocal.rate * 100)} %, нот ${vocal.notes}${vocal.corrected ? `, висот узято з MIDI: ${vocal.corrected}` : ""}); ноти MIDI — як були`,
        ]
      }
    }
    const score = (x: TransferResult) => (x.accepted ? 1e6 : 0) + (x.accepted ? x.stats.placed : x.stats.aligned)
    if (!best || score(t) > score(best)) {
      best = t
      notes = verified
    }
  }
  return { best, notes, failed }
}
