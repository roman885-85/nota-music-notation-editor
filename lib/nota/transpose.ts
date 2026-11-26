/**
 * Транспонування партитури Nota — зі збереженням правильного написання нот.
 *
 * Інтервал задається як у теорії музики: "M3" — велика терція вгору,
 * "-P5" — чиста квінта вниз, "m2", "A4", "d5", "P8". Нота рахується двома
 * числами: на скільки ступенів (щоб до → мі, а не до → фа♭) і на скільки
 * півтонів — тож фа♯ на велику терцію вгору дає ля♯, а не сі♭, і ключові
 * знаки міняються так, як їх переписав би музикант.
 *
 * Для кнопок «на півтон вище/нижче» є semitoneInterval: з кількох написань
 * вибирає те, де в ключі найменше знаків (ре♭ мажор, а не до♯ мажор).
 */

import { type Pitch, STEP_SEMITONES, parsePitch, formatPitch, diatonicOf, fromDiatonic, midiOf, keyTonic } from "./music"
import { cloneDoc } from "./score"
import type { NotaDoc, NotaEvent, NoteEvent } from "./types"

export type Interval = {
  /** На скільки ступенів (може бути від'ємним і більше октави). */
  steps: number
  /** На скільки півтонів. */
  semis: number
}

/** Місце натуральних ступенів на лінії квінт: до 0, ре 2, мі 4, фа −1, соль 1, ля 3, сі 5. */
const FIFTHS_OF_STEP = [0, 2, 4, -1, 1, 3, 5]
const PERFECT = new Set([0, 3, 4])

export function parseInterval(text: string): Interval | null {
  const m = /^([-+])?(P|M|m|AA|A|dd|d)(\d{1,2})$/.exec(text.trim())
  if (!m) return null
  const num = Number(m[3])
  if (num < 1) return null
  const d = num - 1
  const cls = d % 7
  let semis = STEP_SEMITONES[cls] + 12 * Math.floor(d / 7)
  const q = m[2]
  if (PERFECT.has(cls)) {
    if (q === "M" || q === "m") return null
    semis += q === "A" ? 1 : q === "AA" ? 2 : q === "d" ? -1 : q === "dd" ? -2 : 0
  } else {
    if (q === "P") return null
    semis += q === "m" ? -1 : q === "A" ? 1 : q === "AA" ? 2 : q === "d" ? -2 : q === "dd" ? -3 : 0
  }
  const sign = m[1] === "-" ? -1 : 1
  return { steps: sign * d, semis: sign * semis }
}

export function formatInterval(iv: Interval): string {
  const sign = iv.steps < 0 || (iv.steps === 0 && iv.semis < 0) ? -1 : 1
  const d = iv.steps * sign
  const semis = iv.semis * sign
  const cls = d % 7
  const diff = semis - (STEP_SEMITONES[cls] + 12 * Math.floor(d / 7))
  const q = PERFECT.has(cls)
    ? ({ [-2]: "dd", [-1]: "d", 0: "P", 1: "A", 2: "AA" } as Record<number, string>)[diff]
    : ({ [-3]: "dd", [-2]: "d", [-1]: "m", 0: "M", 1: "A", 2: "AA" } as Record<number, string>)[diff]
  return `${sign < 0 ? "-" : ""}${q ?? "?"}${d + 1}`
}

/** Зсув інтервалу по лінії квінт — на стільки зміниться кількість знаків у ключі. */
export function intervalFifths(iv: Interval): number {
  const cls = ((iv.steps % 7) + 7) % 7
  const natural = STEP_SEMITONES[cls]
  let alter = (((iv.semis - natural) % 12) + 12) % 12
  if (alter > 6) alter -= 12
  return FIFTHS_OF_STEP[cls] + 7 * alter
}

export function transposePitch(p: Pitch, iv: Interval): Pitch {
  const target = midiOf(p) + iv.semis
  const q = fromDiatonic(diatonicOf(p) + iv.steps)
  let alter = target - midiOf(q)
  // Більше двох знаків не пишуть: переписуємо енгармонічно на сусідній ступінь.
  let out: Pitch = { ...q, alter }
  while (alter > 2 || alter < -2) {
    const dir = alter > 0 ? 1 : -1
    out = fromDiatonic(diatonicOf(out) + dir)
    alter = target - midiOf(out)
    out.alter = alter
  }
  return { ...out, tie: p.tie, force: p.force }
}

const LETTER_STEP: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6, H: 6 }

function accText(alter: number): string {
  return alter > 0 ? "#".repeat(alter) : "b".repeat(-alter)
}

/**
 * Буквений акорд: "Am7", "D7/F#", "H7". Запис — англійський за будь-якого показу: «B» — сі, «Bb» — сі-бемоль, «H» —
 * теж сі (німецьке «H» — лише показ, meta.chordNames і chordLabel у mei.ts; так само читає букви імпорт MEI і
 * програвач). Раніше в нотах із показом «H» буква «B» транспонувалась як сі-бемоль: у нотах сайту так записано
 * сі — у дієзних тональностях (B7 у мі-мінорі), тож після зміни тональності акорд ставав на півтону нижчим.
 * names лишився для сумісності викликів: на запис він не впливає.
 */
export function transposeChord(text: string, iv: Interval, names: "B" | "H" = "B"): string {
  void names
  const letter = (root: string, acc: string | undefined) => {
    const alter = acc ? (acc.startsWith("#") ? acc.length : -acc.length) : 0
    const p = transposePitch({ step: LETTER_STEP[root], alter, octave: 4 }, iv)
    return "CDEFGAB"[p.step] + accText(p.alter)
  }
  // Кілька акордів в одному записі («A7 Dm») — кожен окремо: раніше транспонувався лише перший.
  return text
    .split(/(\s+)/)
    .map((part) =>
      part
        .replace(/^([A-H])(##|#|bb|b)?/, (_, r: string, a: string | undefined) => letter(r, a))
        .replace(/\/([A-H])(##|#|bb|b)?/, (_, r: string, a: string | undefined) => `/${letter(r, a)}`),
    )
    .join("")
}

/** Новий ключ після транспонування: ±7 знаків максимум (далі — енгармонічна заміна). */
export function transposeKey(key: number, iv: Interval): number {
  return key + intervalFifths(iv)
}

function transposeEvents(events: NotaEvent[], iv: Interval, names: "B" | "H"): void {
  for (const e of events) {
    if ("tup" in e) {
      transposeEvents(e.e, iv, names)
      continue
    }
    if (!("n" in e)) {
      if (e.h) e.h = transposeChord(e.h, iv, names)
      continue
    }
    const note = e as NoteEvent
    note.n = note.n.map((t) => {
      const p = parsePitch(t)
      return p ? formatPitch(transposePitch(p, iv)) : t
    })
    if (note.h) note.h = transposeChord(note.h, iv, names)
  }
}

/**
 * Транспонувати всю партитуру (повертає нову, стару не чіпає).
 * @param interval — "M3", "-P5"… або готовий Interval.
 */
export function transposeDoc(doc: NotaDoc, interval: string | Interval): NotaDoc {
  const iv = typeof interval === "string" ? parseInterval(interval) : interval
  if (!iv) throw new Error(`Незрозумілий інтервал: ${String(interval)}`)
  const out = cloneDoc(doc)
  const names = out.meta.chordNames ?? "B"
  // Ударні не транспонуються: місце ноти на їхньому нотоносці — це інструмент, а не висота.
  const kit = new Set<number>()
  let n = 0
  for (const part of out.parts) for (const _ of part.staves) (part.kit ? kit.add(n) : 0, n++)
  for (const m of out.measures) {
    if (m.key !== undefined) m.key = transposeKey(m.key, iv)
    m.s.forEach((sm, s) => {
      if (!kit.has(s)) for (const v of sm?.v ?? []) transposeEvents(v, iv, names)
    })
  }
  return out
}

/** Перший ключ партитури (кількість знаків і лад). */
export function docKey(doc: NotaDoc): { key: number; mode: "major" | "minor" } {
  const m = doc.measures.find((x) => x.key !== undefined)
  return { key: m?.key ?? 0, mode: m?.mode ?? "major" }
}

/**
 * Інтервал на задану кількість півтонів із найзручнішим написанням для
 * цієї тональності: з варіантів (напр. +1 = мала секунда чи зб. пріма)
 * бере той, після якого в ключі найменше знаків.
 */
export function semitoneInterval(semis: number, key: number): Interval {
  const octaves = Math.floor(semis / 12)
  const within = semis - octaves * 12
  let best: Interval | null = null
  let bestScore = Infinity
  // cls 7 — октава: −1 півтон — це й «зменшена октава вниз» (ре → ре♭, 5 бемолів), а не лише «мала секунда вниз»
  // (ре → до♯, 7 дієзів). Без неї «Тональність −» з ре-мажору давала до♯-мажор, а ще раз — сі♯-мажор із 12 дієзами
  // (знайдено 26.11, гітарний урок про каподастр).
  for (let cls = 0; cls <= 7; cls++) {
    const a = within - (cls === 7 ? 12 : STEP_SEMITONES[cls])
    // До двох півтонів різниці: фа♯-мажор на тон угору — ля♭ (зменшена терція, 4 бемолі), а не соль♯ із 8 дієзами.
    if (Math.abs(a) > 2) continue
    const iv: Interval = { steps: cls + 7 * octaves, semis }
    const k = transposeKey(key, iv)
    // Менше знаків — краще; за рівних — без збільшених/зменшених інтервалів і з бемолями (як у збірках).
    const score = Math.abs(k) * 10 + Math.abs(a) * 3 + (k > 0 ? 1 : 0)
    if (score < bestScore) {
      bestScore = score
      best = iv
    }
  }
  return best ?? { steps: 0, semis }
}

/**
 * Інтервал, що переводить тональність key у нову тональність newKey
 * (кількість знаків), найближчим шляхом — вгору чи вниз не далі тритону.
 */
export function intervalToKey(key: number, newKey: number, mode: "major" | "minor" = "major"): Interval {
  const from = keyTonic(key, mode)
  const to = keyTonic(newKey, mode)
  let steps = to.step - from.step
  let semis = STEP_SEMITONES[to.step] + to.alter - (STEP_SEMITONES[from.step] + from.alter)
  // Звести до найближчого: −6…+6 півтонів.
  while (semis > 6) {
    semis -= 12
    steps -= 7
  }
  while (semis < -6) {
    semis += 12
    steps += 7
  }
  // Ступені мають іти в той самий бік, що й півтони.
  if (semis > 0 && steps < 0) steps += 7
  if (semis < 0 && steps > 0) steps -= 7
  return { steps, semis }
}

/** Транспонувати на кількість півтонів (для кнопок −/+) з правильним написанням. */
export function transposeBySemitones(doc: NotaDoc, semis: number): NotaDoc {
  if (!semis) return doc
  return transposeDoc(doc, semitoneInterval(semis, docKey(doc).key))
}
