/**
 * Ключові знаки в розпізнаному (журнал 25.11.2026, продовження «доробки розпізнавання»). На 64 PDF з відомими нотами
 * 142 з 168 помилок висоти на півтон стояли в тактах, де Audiveris прочитав ключові знаки не так, — і завжди губив
 * ОДИН знак (бемолів 2 замість 3, діезів 0 замість 1), ніколи не додавав зайвого. Два види:
 *  - у творі дві тональності, що різняться одним знаком того самого виду (−3 і −2), і зміна не стоїть за подвійною
 *    рискою чи кінцем розділу — це загублений знак у кількох рядках: правильна та, де знаків більше;
 *  - тональність одна на весь твір, але останнє співзвуччя твору — не тонічне тризвуччя ні мажору, ні паралельного
 *    мінору, а тонічне тризвуччя тональності з одним знаком більше (гімн кінчається тонікою) — знак загублено в усіх
 *    рядках. Саме тризвуччя, а не нижня нота: у творі для двох-трьох голосів нижній голос — не бас (ля-бемоль мажор із
 *    до внизу), а перший звук часто домінанта, яка й є тонікою хибної тональності, — його не питаємо.
 * Тоді ноти ступеня, якому додався знак, отримують його — лише ті, біля яких у друку немає власного знака (і перед
 * якими в такті немає знака на тій самій висоті).
 */
import { ACC } from "./musicxml-import"
import { add, cmp, formatPitch, midiOf, parsePitch, ZERO, type Frac } from "./music"
import { eventDur, measureContexts } from "./score"
import type { NotaDoc, NotaEvent, NotaMeasure, NoteEvent } from "./types"

/** Порядок знаків: бемолі — сі мі ля ре соль до фа, діези — фа до соль ре ля мі сі (0 — до … 6 — сі). */
const FLATS = [6, 2, 5, 1, 4, 0, 3]
const SHARPS = [3, 0, 4, 1, 5, 2, 6]

/** Тонічні тризвуччя (класи висот) мажору й паралельного мінору тональності з k знаками (+ діези, − бемолі). */
function triads(k: number): number[][] {
  const major = (((7 * k) % 12) + 12) % 12
  const minor = (major + 9) % 12
  return [
    [major, (major + 4) % 12, (major + 7) % 12],
    [minor, (minor + 3) % 12, (minor + 7) % 12],
  ]
}

/** Співзвуччя (класи висот) вміщається в тонічне тризвуччя тональності k. */
const fits = (k: number, chord: number[]) => chord.length > 0 && triads(k).some((t) => chord.every((pc) => t.includes(pc)))

/** Ступені й знаки, що додаються при переході від k до k2 (k2 — більше знаків того самого виду). */
function added(k: number, k2: number): { step: number; alter: number }[] {
  const out: { step: number; alter: number }[] = []
  if (k2 < 0) for (let i = Math.max(0, -k); i < -k2; i++) out.push({ step: FLATS[i], alter: -1 })
  else for (let i = Math.max(0, k); i < k2; i++) out.push({ step: SHARPS[i], alter: 1 })
  return out
}

const isSectionEnd = (m: NotaMeasure | undefined) => !!m && (m.bar === "double" || m.bar === "final" || m.bar === "heavy" || m.repEnd !== undefined || m.brk === "section")

/** Ноти такту по нотоносцях у порядку часу (з тріолями й форшлагами). */
function staffNotes(doc: NotaDoc, m: number): { s: number; onset: Frac; ev: NoteEvent }[] {
  const len = measureContexts(doc)[m].length
  const out: { s: number; onset: Frac; ev: NoteEvent }[] = []
  doc.measures[m].s.forEach((sm, s) =>
    sm.v.forEach((voice) => {
      let pos: Frac = ZERO
      const walk = (e: NotaEvent) => {
        if ("tup" in e) {
          for (const x of e.e) walk(x)
          return
        }
        if ("n" in e) out.push({ s, onset: pos, ev: e })
        pos = add(pos, eventDur(e, len))
      }
      voice.forEach(walk)
    }),
  )
  return out.sort((a, b) => a.s - b.s || cmp(a.onset, b.onset))
}

/** Останнє співзвуччя твору: класи висот нот, що звучать у мить останньої ноти (такти без нот наприкінці — пропуск). */
function finalChord(doc: NotaDoc): number[] | null {
  const ctx = measureContexts(doc)
  for (let m = doc.measures.length - 1; m >= 0; m--) {
    const notes = staffNotes(doc, m).filter((x) => !x.ev.grace && !x.ev.cue)
    if (!notes.length) continue
    const t = notes.reduce((best, x) => (cmp(x.onset, best) > 0 ? x.onset : best), notes[0].onset)
    const len = ctx[m].length
    const sounding = notes.filter((x) => cmp(x.onset, t) <= 0 && cmp(add(x.onset, eventDur(x.ev, len)), t) > 0)
    const pcs = new Set(sounding.flatMap((x) => x.ev.n.map((p) => parsePitch(p)).filter((p) => !!p).map((p) => midiOf(p!) % 12)))
    return pcs.size ? [...pcs] : null
  }
  return null
}

export type KeyReport = { changes: string[] }

export function fixKeys(doc: NotaDoc, report: KeyReport = { changes: [] }): NotaDoc {
  if (!doc.measures.length) return doc
  const ctx = measureContexts(doc)
  const keys = ctx.map((c) => c.key)
  const distinct = [...new Set(keys)]
  let target: number | null = null
  let why = ""
  const chord = finalChord(doc)
  if (distinct.length === 2) {
    const [a, b] = [...distinct].sort((x, y) => Math.abs(x) - Math.abs(y))
    const oneMore = Math.abs(b) === Math.abs(a) + 1 && (a === 0 || Math.sign(a) === Math.sign(b))
    const realChange = keys.some((k, i) => i > 0 && k !== keys[i - 1] && isSectionEnd(doc.measures[i - 1]))
    // Останнє співзвуччя — тоніка лише тональності з меншою кількістю знаків? Тоді, може, справжня модуляція — не чіпаємо.
    const bassAgainst = chord !== null && fits(a, chord) && !fits(b, chord)
    if (oneMore && !realChange && !bassAgainst) {
      target = b
      why = "у кількох рядках загублено знак"
    }
  } else if (distinct.length === 1 && chord !== null) {
    const k = distinct[0]
    if (!fits(k, chord)) {
      const cands = (k === 0 ? [1, -1] : [k + Math.sign(k)]).filter((k2) => Math.abs(k2) <= 7 && fits(k2, chord))
      if (cands.length === 1) {
        target = cands[0]
        why = "останнє співзвуччя — тоніка тональності з одним знаком більше"
      }
    }
  }
  if (target === null) return doc
  let notes = 0
  const bars: number[] = []
  doc.measures.forEach((measure, m) => {
    if (keys[m] === target) return
    const adds = added(keys[m], target!)
    if (!adds.length) return
    // Знак у друку на тій самій висоті раніше в такті діє до кінця такту.
    const carried = new Set<string>()
    let staff = -1
    for (const { s, ev } of staffNotes(doc, m)) {
      if (s !== staff) {
        staff = s
        carried.clear()
      }
      const printed = (ev as { [ACC]?: (string | null)[] })[ACC]
      ev.n = ev.n.map((text, k) => {
        const p = parsePitch(text)
        if (!p) return text
        const here = `${p.step}|${p.octave}`
        if (printed?.[k]) {
          carried.add(here)
          return text
        }
        const add1 = adds.find((x) => x.step === p.step)
        if (!add1 || carried.has(here) || p.alter !== 0) return text
        notes++
        return formatPitch({ ...p, alter: add1.alter })
      })
    }
    if (!bars.includes(m + 1)) bars.push(m + 1)
  })
  // Тональність — одна на всі ті такти.
  doc.measures.forEach((measure) => {
    if (measure.key !== undefined) measure.key = target!
  })
  if (doc.measures[0].key === undefined) doc.measures[0].key = target
  report.changes.push(
    `ключові знаки: ${target > 0 ? `${target} дієз(и)` : `${-target} бемол(і)`} (${why}); ноти, що отримали знак: ${notes}; такти ${bars.slice(0, 12).join(", ")}${bars.length > 12 ? "…" : ""}`,
  )
  return doc
}
