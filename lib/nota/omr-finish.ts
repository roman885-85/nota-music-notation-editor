/**
 * Доводка розпізнаного — те саме, що робить черга «Нот» (lib/nota-convert.ts), для нот, які людина
 * відкрила в редакторі сама (components/nota/recognize.ts): звірка з текстовим шаром PDF (слова беруться
 * надруковані, динаміка й сміття — геть), склади (знаки замість слів, хвости, латиниця) і
 * інструменти за змістом (розпізнавання пише кожній партії «голос»). Раніше редактор отримував
 * лише звірку — склади й інструменти лишались як від розпізнавання (30.09).
 */
import { checkAgainstOriginal } from "./original-check"
import { chooseInstruments } from "./auto-instruments"
import { repairSyllables } from "./lyrics-repair"
import type { PdfOriginal } from "./pdf-text"
import type { NotaDoc } from "./types"

export function finishRecognized(doc: NotaDoc, original: PdfOriginal | null): { doc: NotaDoc; notes: string[] } {
  let out = doc
  const notes: string[] = []
  if (original && (original.letters || original.noteHeads)) {
    const checked = checkAgainstOriginal(out, original)
    out = checked.doc
    notes.push(...checked.notes)
  }
  const syl = repairSyllables(out, { source: "omr" })
  out = syl.doc
  if (syl.changes.length) notes.push(`склади виправлено: ${syl.changes.length}`)
  const inst = chooseInstruments(out, { title: out.meta.title, labels: original?.staffLabels })
  out = inst.doc
  if (inst.changes.length) notes.push(`інструменти за змістом: ${inst.changes.join("; ")}`)
  return { doc: out, notes }
}
