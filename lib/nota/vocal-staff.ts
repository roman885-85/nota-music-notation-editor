/**
 * Партія «Голос» зі словами з надрукованих нот — над нотами з MIDI (журнал, п. 26).
 *
 * Багато PDF у «Нотах» — вокальна строка зі словами (іноді з акордами), а MIDI до них —
 * фортепіанний виклад: мелодія там з іншим ритмом (на три склади PDF — дві ноти MIDI) і
 * подвоєна супроводом, тож слова нота-в-ноту на MIDI не лягають (lib/nota/lyrics-transfer.ts
 * чесно відмовляє). Але сама вокальна строка PDF розпізнається добре: у «Скоро день тот придёт»
 * 116 голівок із 116 надрукованих, і 95 % її нот звучать у MIDI в ту саму мить тією самою
 * висотою. Тоді її можна додати окремою партією «Голос» — як у збірці: мелодія зі словами
 * зверху, супровід під нею. Ноти MIDI не змінюються.
 *
 * Умови (інакше null): вокальна строка збігається з MIDI щонайменше на 90 % нот
 * (lib/nota/melody-voice.ts, vocalMelody — він же дає зсув у часі, затакт); висоти, яких у MIDI в
 * ту мить немає, але є сусідня (до двох півтонів — розпізнавання схибило зі знаком), беруться з
 * MIDI, і таких не більше 10 %; тривалості без тріолей (такт будується з простих тривалостей).
 */
import { alignedDurations } from "./edit"
import { vocalMelody } from "./melody-voice"
import { add, cmp, durOfValue, formatDur, frac, midiOf, parsePitch, sub, toNum, type Frac } from "./music"
import { cloneDoc, flattenVoice, measureContexts } from "./score"
import type { Clef, NotaDoc, NotaEvent, NoteEvent, RestEvent } from "./types"

type VocalNote = { t: number; d: number; name: string; midi: number; l?: (string | null)[] }

/** Вокальна строка скану: голос із найбільшою кількістю складів; ліги зведено, склади — з першої ноти. */
function vocalLine(scan: NotaDoc): { notes: VocalNote[]; clef: Clef } | null {
  const ctx = measureContexts(scan)
  let best: { notes: VocalNote[]; syl: number; staff: number } | null = null
  const staves = Math.max(0, ...scan.measures.map((m) => m.s.length))
  for (let s = 0; s < staves; s++) {
    const voices = Math.max(0, ...scan.measures.map((m) => m.s[s]?.v.length ?? 0))
    for (let v = 0; v < voices; v++) {
      const notes: VocalNote[] = []
      let open: VocalNote | null = null
      let tuplet = false
      scan.measures.forEach((m, mi) => {
        for (const f of flattenVoice(m.s[s]?.v[v] ?? [], ctx[mi].length, { m: mi, s, v })) {
          if (f.tuplet) tuplet = true
          const e = f.ev
          if (!("n" in e) || e.grace) {
            open = null
            continue
          }
          const top = e.n[e.n.length - 1]
          const name = top.replace(/~$/, "")
          const p = parsePitch(name)
          if (!p) {
            open = null
            continue
          }
          const t = toNum(add(ctx[mi].start, f.onset))
          const d = toNum(f.dur)
          const hasSyl = !!e.l?.some((x) => x && x !== "_")
          if (open && open.name === name && Math.abs(open.t + open.d - t) < 1e-9 && !hasSyl) open.d += d
          else notes.push((open = { t, d, name, midi: midiOf(p), ...(hasSyl ? { l: [...e.l!] } : {}) }))
          if (!top.endsWith("~")) open = null
        }
      })
      const syl = notes.filter((n) => n.l).length
      if (!tuplet && syl > (best?.syl ?? 7)) best = { notes, syl, staff: s }
    }
  }
  if (!best) return null
  const clef = measureContexts(scan)[0]?.clefs[best.staff] ?? "G"
  return { notes: best.notes, clef }
}

/** Події такту [from, to) голосу з нот (початок і кінець — у цілих нотах від початку твору). */
function measureEvents(notes: { start: Frac; end: Frac; name: string; l?: (string | null)[] }[], from: Frac, to: Frac): NotaEvent[] | null {
  const out: NotaEvent[] = []
  let pos = from
  const rest = (a: Frac, b: Frac) => {
    for (const d of alignedDurations(sub(a, from), sub(b, from))) out.push({ d: formatDur(d), r: true } as RestEvent)
  }
  for (const n of notes) {
    if (cmp(n.end, from) <= 0 || cmp(n.start, to) >= 0) continue
    const a = cmp(n.start, from) > 0 ? n.start : from
    const b = cmp(n.end, to) < 0 ? n.end : to
    if (cmp(a, pos) < 0) return null
    if (cmp(a, pos) > 0) rest(pos, a)
    const whole = durOfValue(sub(b, a))
    const pieces = whole ? [whole] : alignedDurations(sub(a, from), sub(b, from))
    const tieOut = cmp(n.end, to) > 0
    pieces.forEach((d, i) => {
      const tie = i < pieces.length - 1 || tieOut
      const ev: NoteEvent = { d: formatDur(d), n: [n.name + (tie ? "~" : "")] }
      if (i === 0 && cmp(a, n.start) === 0 && n.l) ev.l = [...n.l]
      out.push(ev)
    })
    pos = b
  }
  if (cmp(pos, to) < 0) rest(pos, to)
  if (out.every((e) => "r" in e)) return [{ d: "m", r: true } as RestEvent]
  return out
}

/** Написання висоти з MIDI-документа для ноти, що звучить у мить t (для виправлення знаку). */
function midiNames(doc: NotaDoc): { t: number; midi: number; name: string }[] {
  const ctx = measureContexts(doc)
  const out: { t: number; midi: number; name: string }[] = []
  doc.measures.forEach((m, mi) =>
    m.s.forEach((sm, s) =>
      sm.v.forEach((v, vi) => {
        for (const f of flattenVoice(v, ctx[mi].length, { m: mi, s, v: vi })) {
          const e = f.ev
          if (!("n" in e)) continue
          for (const raw of e.n) {
            const name = raw.replace(/~$/, "")
            const p = parsePitch(name)
            if (p) out.push({ t: toNum(add(ctx[mi].start, f.onset)), midi: midiOf(p), name })
          }
        }
      }),
    ),
  )
  return out
}

/**
 * Додати над нотами MIDI партію «Голос» — вокальну строку розпізнаного PDF зі словами. null — не
 * годиться (див. умови в описі файла). corrected — скільки висот узято з MIDI.
 */
export function addVocalStaff(doc: NotaDoc, scan: NotaDoc): { doc: NotaDoc; notes: number; corrected: number; rate: number } | null {
  const line = vocalLine(scan)
  if (!line || line.notes.length < 8) return null
  const tune = vocalMelody(doc, scan)
  if (!tune || tune.rate < 0.9) return null
  const names = midiNames(doc)
  const near = 1 / 64
  let corrected = 0
  const notes = line.notes.map((n) => {
    const t = n.t + tune.shift
    const here = names.filter((x) => Math.abs(x.t - t) <= near)
    let name = n.name
    if (!here.some((x) => x.midi === n.midi)) {
      const close = here.filter((x) => Math.abs(x.midi - n.midi) <= 2).sort((a, b) => Math.abs(a.midi - n.midi) - Math.abs(b.midi - n.midi))
      if (close.length) {
        name = close[0].name
        corrected++
      }
    }
    // Час — у цілих нотах MIDI-документа; до 1/3840 (так рахує lib/nota/lyrics-transfer.ts).
    const q = (x: number) => frac(Math.round(x * 3840), 3840)
    return { start: q(t), end: q(t + n.d), name, l: n.l }
  })
  if (corrected > line.notes.length * 0.1) return null
  if (notes.some((n) => cmp(n.start, frac(0)) < 0)) return null
  for (let i = 1; i < notes.length; i++) if (cmp(notes[i - 1].end, notes[i].start) > 0) return null
  const ctx = measureContexts(doc)
  const staff: NotaEvent[][] = []
  for (let mi = 0; mi < doc.measures.length; mi++) {
    const from = ctx[mi].start
    const ev = measureEvents(notes, from, add(from, ctx[mi].length))
    if (!ev) return null
    staff.push(ev)
  }
  const last = ctx[ctx.length - 1]
  if (notes.some((n) => cmp(n.end, add(last.start, last.length)) > 0)) return null
  const out = cloneDoc(doc)
  out.parts.unshift({ id: `P${out.parts.length + 1}`, name: "Голос", program: 53, staves: [{ clef: line.clef }] })
  out.measures.forEach((m, mi) => m.s.unshift({ v: [staff[mi]] }))
  return { doc: out, notes: notes.length, corrected, rate: tune.rate }
}
