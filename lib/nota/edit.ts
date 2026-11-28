/**
 * Правки партитури Nota — чисті функції: (партитура, виділення, …) →
 * нова партитура й нове виділення. Стара партитура не змінюється, тож
 * відміна й повтор — просто список попередніх версій (див. History).
 *
 * Набір нот — як у MuseScore: курсор стоїть на події; «ввести ноту»
 * записує її поверх того, що було (паузи чи ноти) на її тривалість, решту
 * доповнює паузами й переводить курсор далі. Нота, що не вміщається в
 * такт, переноситься в наступний під лігою. Кожен такт завжди повний.
 */

import { clefForProgram, defaultSounds, ENSEMBLES, instrumentLabel, lineSounds } from "./instruments"
import { drumKey, drumPos } from "./drums"
import {
  type Frac,
  type Pitch,
  type Dur,
  frac,
  add,
  sub,
  cmp,
  mul,
  div,
  ZERO,
  STEP_SEMITONES,
  parsePitch,
  formatPitch,
  parseDur,
  formatDur,
  durValue,
  durOfValue,
  splitValue,
  diatonicOf,
  fromDiatonic,
  midiOf,
  keyAlter,
  measureLength,
} from "./music"
import { type EventPath, type MeasureContext, cloneDoc, eventAt, eventDur, flattenVoice, measureContexts, staffCount } from "./score"
import { lyricSyllables } from "./syllables"
import type {
  Articulation,
  Barline,
  Clef,
  Jump,
  Mode,
  NotaDoc,
  NotaEvent,
  NotaMeasure,
  NotaPart,
  NoteEvent,
  NoteHead,
  FermataKind,
  RestEvent,
  TabDef,
  Tempo,
  TupletEvent,
} from "./types"
import { NOTA_VERSION } from "./types"

/** Виділення: подія (і, в акорді, одна її нота) або кілька тактів. */
export type Selection = {
  path: EventPath
  /** Нота акорду; без неї — уся подія. */
  note?: number
  /** Діапазон тактів [від, до] включно — для копіювання, видалення тактів. */
  range?: [number, number]
  /** Курсор за останньою подією партитури: наступна нота додасть новий такт. */
  after?: boolean
}

/** hint — коротке пояснення людині, що сталося (чи чому нічого): редактор показує його підказкою. */
export type EditResult = { doc: NotaDoc; sel: Selection | null; hint?: string }

// ── Нова партитура ─────────────────────────────────────────────────────────────

export type NewScoreOptions = {
  title?: string
  /**
   * "choir" — хор SATB на двох нотоносцях, "choir4" — чотири нотоносці,
   * "melody", "piano", "melody-piano"; для інструментів — "solo" (один
   * інструмент), "solo-piano" (інструмент і фортепіано) та готові склади
   * "strings4", "brass4", "winds4".
   */
  template?: "choir" | "choir4" | "melody" | "piano" | "melody-piano" | "solo" | "solo-piano" | "strings4" | "brass4" | "winds4" | "band" | "guitar" | "drums"
  /** Інструмент солюючої партії (програма General MIDI) — для "solo" і "solo-piano". */
  program?: number
  key?: number
  mode?: Mode
  time?: string
  measures?: number
  bpm?: number
}

/** Партії для одного інструмента (з фортепіано чи без). */
function soloParts(t: "solo" | "solo-piano", program: number): NotaPart[] {
  const solo: NotaPart = {
    id: "P1",
    name: instrumentLabel(program),
    abbr: "",
    program,
    staves: [{ clef: clefForProgram(program) }],
  }
  if (t === "solo") return [solo]
  return [solo, { id: "P2", name: "Фортепіано", abbr: "Ф-но", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }]
}

/** Готовий склад ансамблю: кожен інструмент — окрема партія зі своїм ключем. */
function ensembleParts(id: string): NotaPart[] {
  const set = ENSEMBLES.find((e) => e.id === id)
  if (!set) return [{ id: "P1", name: "Мелодія", abbr: "", program: 0, staves: [{ clef: "G" }] }]
  return set.parts.map((p, i) => ({
    id: `P${i + 1}`,
    name: p.name,
    abbr: "",
    program: p.program,
    ...(p.kit ? { kit: true } : {}),
    staves: p.kit ? [{ clef: "perc" as const }] : p.program === 0 ? [{ clef: "G" as const }, { clef: "F" as const }] : [{ clef: clefForProgram(p.program) }],
  }))
}

export function newScore(opts: NewScoreOptions = {}): NotaDoc {
  const t = opts.template ?? "choir"
  const parts: NotaPart[] =
    t === "choir"
      ? [
          { id: "P1", name: "Жіночі голоси", abbr: "Ж.", program: 52, staves: [{ clef: "G", voices: ["S", "A"] }] },
          { id: "P2", name: "Чоловічі голоси", abbr: "Ч.", program: 52, staves: [{ clef: "F", voices: ["T", "B"] }] },
        ]
      : t === "choir4"
        ? [
            { id: "P1", name: "Сопрано", abbr: "С.", program: 52, staves: [{ clef: "G", voices: ["S"] }] },
            { id: "P2", name: "Альт", abbr: "А.", program: 52, staves: [{ clef: "G", voices: ["A"] }] },
            { id: "P3", name: "Тенор", abbr: "Т.", program: 52, staves: [{ clef: "G8", voices: ["T"] }] },
            { id: "P4", name: "Бас", abbr: "Б.", program: 52, staves: [{ clef: "F", voices: ["B"] }] },
          ]
        : t === "piano"
          ? [{ id: "P1", name: "Фортепіано", abbr: "Ф-но", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }]
          : t === "melody-piano"
            ? [
                { id: "P1", name: "Мелодія", abbr: "Мел.", program: 52, staves: [{ clef: "G", voices: ["Mel"] }] },
                { id: "P2", name: "Фортепіано", abbr: "Ф-но", program: 0, staves: [{ clef: "G" }, { clef: "F" }] },
              ]
            : t === "solo" || t === "solo-piano"
              ? soloParts(t, opts.program ?? 73)
              : t === "strings4" || t === "brass4" || t === "winds4" || t === "band"
                ? ensembleParts(t)
                : t === "guitar"
                  ? // Гітарний режим (п. 70): ноти в ключі з вісімкою, табулатура під ними (стандартний строй).
                    [{ id: "P1", name: "Гітара", abbr: "Гіт.", program: 24, staves: [{ clef: "G8", tab: {} }] }]
                  : t === "drums"
                    ? // Ударна установка: нотоносець з ударним ключем, місце ноти — інструмент (lib/nota/drums.ts).
                      [{ id: "P1", name: "Ударні", abbr: "Уд.", program: 0, kit: true, staves: [{ clef: "perc" }] }]
                    : [{ id: "P1", name: "Мелодія", abbr: "", program: 0, staves: [{ clef: "G" }] }]
  const staves = parts.reduce((n, p) => n + p.staves.length, 0)
  const twoVoices = t === "choir"
  const measures: NotaMeasure[] = []
  for (let i = 0; i < (opts.measures ?? 8); i++) {
    const m = emptyMeasure(staves)
    if (twoVoices) for (const sm of m.s) sm.v.push([{ d: "m", r: true, hide: true }])
    measures.push(m)
  }
  measures[0].key = opts.key ?? 0
  measures[0].mode = opts.mode ?? "major"
  measures[0].time = opts.time ?? "4/4"
  if (opts.bpm) measures[0].tempo = { bpm: opts.bpm, beat: "4" }
  return { nota: NOTA_VERSION, meta: { title: opts.title ?? "Без назви" }, parts: parts.map(withSounds), measures }
}

/**
 * Партія з явним «Як звучить» (NotaPart.sounds): не задано — типове для її інструмента.
 * Редактор пише його в кожну партію, яку створює, і при зміні інструмента: інакше твір із
 * MIDI на сайті при читанні вважає партію без sounds перекладеною з MIDI («звучить як
 * записано», lib/nota/midi-import.ts soundsAsWritten), і контрабас, доданий руками, після
 * збереження грав октавою вище, ніж до нього. Типове значення звучить так само, як
 * незаписане (lib/nota/instruments.ts lineSounds), тож більше нічого не змінюється.
 */
export function withSounds<P extends Omit<NotaPart, "id"> | NotaPart>(part: P): P {
  if (part.kit || part.sounds !== undefined) return part
  // Як звучить насправді (гітара в скрипковому ключі — октавою нижче, lib/nota/instruments.ts guitarNotation).
  return { ...part, sounds: lineSounds(part, part.program ?? 0) }
}

/** Усі партії — з явним «Як звучить» (withSounds): так зберігає редактор на сайті. */
export function explicitSounds(doc: NotaDoc): NotaDoc {
  if (doc.parts.every((p) => p.kit || p.sounds !== undefined)) return doc
  return { ...doc, parts: doc.parts.map(withSounds) }
}

export function emptyMeasure(staves: number): NotaMeasure {
  return { s: Array.from({ length: staves }, () => ({ v: [[{ d: "m", r: true } as RestEvent]] })) }
}

// ── Час усередині голосу ────────────────────────────────────────────────────────

/** Верхній рівень голосу з часом: звичайні події й тріолі цілими. */
type Slot = { item: NotaEvent; onset: Frac; dur: Frac }

function slots(voice: NotaEvent[], len: Frac): Slot[] {
  const out: Slot[] = []
  let pos: Frac = ZERO
  for (const item of voice) {
    let dur: Frac
    if ("tup" in item) {
      dur = ZERO
      const scale = frac(item.tup[1], item.tup[0])
      for (const inner of item.e) dur = add(dur, mul(eventDur(inner, len), scale))
    } else dur = eventDur(item, len)
    out.push({ item, onset: pos, dur })
    pos = add(pos, dur)
  }
  return out
}

function isMultiple(pos: Frac, unit: Frac): boolean {
  const q = div(pos, unit)
  return q.d === 1
}

/**
 * Розкласти проміжок [from, to) на тривалості, вирівняні по долях (як
 * пише музикант: восьма, чверть, половинна, а не «половинна з двома
 * крапками» посеред такту).
 */
export function alignedDurations(from: Frac, to: Frac): Dur[] {
  const out: Dur[] = []
  let p = from
  let guard = 0
  while (cmp(p, to) < 0 && guard++ < 64) {
    let picked: Dur | null = null
    for (const base of [1, 2, 4, 8, 16, 32, 64]) {
      const v = frac(1, base)
      if (cmp(add(p, v), to) <= 0 && isMultiple(p, v)) {
        picked = { base, dots: 0 }
        break
      }
    }
    if (!picked) {
      // Не на межі 1/64 (після 64-ї з крапкою) — решту кількома тривалостями: 19/128 → восьма + 64-та з крапкою.
      // Раніше бралась лише одна, і коли однією не записати, нічого не поверталось — набір падав.
      out.push(...splitValue(sub(to, p)))
      break
    }
    out.push(picked)
    p = add(p, durValue(picked))
  }
  // Сусідні однакові з вирівняною крапкою (чверть + восьма на долі) лишаємо окремо — так читається ясніше.
  return out
}

function restsFor(from: Frac, to: Frac, hide?: boolean): RestEvent[] {
  return alignedDurations(from, to).map((d) => ({ d: formatDur(d), r: true, ...(hide ? { hide: true } : {}) }))
}

/** Порожній голос чи голос лише з пауз — одна пауза на весь такт. */
function tidyVoice(voice: NotaEvent[], len: Frac): NotaEvent[] {
  if (voice.length > 1 && voice.every((e) => "r" in e && !e.dyn && !e.txt && !e.art?.length)) {
    const hide = voice.every((e) => (e as RestEvent).hide)
    const total = slots(voice, len).reduce((n, s) => add(n, s.dur), ZERO)
    if (cmp(total, len) === 0) return [{ d: "m", r: true, ...(hide ? { hide: true } : {}) }]
  }
  return voice
}

/**
 * Записати події з тривалостями поверх голосу, починаючи з onset. Те, що
 * накрито, зникає; хвіст накритої події стає паузою. Тріоль, яку зачепило,
 * зникає цілком (її решта — паузи). Повертає новий голос.
 */
function overwrite(voice: NotaEvent[], len: Frac, onset: Frac, items: { ev: NotaEvent; dur: Frac }[], hideRests: boolean, keepRests = false): NotaEvent[] {
  const total = items.reduce((n, x) => add(n, x.dur), ZERO)
  const end = add(onset, total)
  const out: NotaEvent[] = []
  let pos: Frac = ZERO
  let inserted = false
  const insert = () => {
    if (inserted) return
    if (cmp(pos, onset) < 0) out.push(...restsFor(pos, onset, hideRests))
    for (const x of items) out.push(x.ev)
    pos = end
    inserted = true
  }
  for (const s of slots(voice, len)) {
    const sEnd = add(s.onset, s.dur)
    if (cmp(sEnd, onset) <= 0) {
      out.push(s.item)
      pos = sEnd
      continue
    }
    if (cmp(s.onset, end) >= 0) {
      insert()
      if (cmp(pos, s.onset) < 0) out.push(...restsFor(pos, s.onset, hideRests))
      out.push(s.item)
      pos = sEnd
      continue
    }
    // Подія перетинається з новим відрізком.
    if (cmp(s.onset, onset) < 0) {
      // Починається раніше: лишаємо її початок (скорочуємо до onset).
      const keep = sub(onset, s.onset)
      if (!("tup" in s.item)) {
        const d = durOfValue(keep)
        if (d) out.push({ ...s.item, d: formatDur(d) } as NotaEvent)
        else out.push(...restsFor(s.onset, onset, hideRests || ("r" in s.item && !!s.item.hide)))
      } else out.push(...restsFor(s.onset, onset, hideRests))
      pos = onset
    }
    insert()
    if (cmp(sEnd, end) > 0) {
      const hide = hideRests || ("r" in s.item && !!(s.item as RestEvent).hide)
      out.push(...restsFor(end, sEnd, hide))
      pos = sEnd
    }
  }
  insert()
  if (cmp(pos, len) < 0) out.push(...restsFor(pos, len, hideRests))
  // keepRests — набрана пауза: лишається такою, як її набрали (у порожньому такті «0» дає паузу на долю, а не
  // знову паузу на весь такт, і набір іде далі по долях, як у MuseScore). Інакше такт із самих пауз — одна пауза.
  return keepRests ? out : tidyVoice(out, len)
}

// ── Навігація ──────────────────────────────────────────────────────────────────

function voiceOf(doc: NotaDoc, p: EventPath): NotaEvent[] | undefined {
  return doc.measures[p.m]?.s[p.s]?.v[p.v]
}

/** Початок події від початку такту. */
export function onsetOf(doc: NotaDoc, p: EventPath, ctx = measureContexts(doc)): Frac {
  const v = voiceOf(doc, p)
  if (!v) return ZERO
  const f = flattenVoice(v, ctx[p.m].length, { m: p.m, s: p.s, v: p.v }).find((x) => x.path.i === p.i && (x.path.t ?? -1) === (p.t ?? -1))
  return f?.onset ?? ZERO
}

/** Подія, що звучить у момент onset (або перша після). */
export function pathAtOnset(doc: NotaDoc, m: number, s: number, v: number, onset: Frac, ctx = measureContexts(doc)): EventPath {
  const voice = doc.measures[m]?.s[s]?.v[v] ?? doc.measures[m]?.s[s]?.v[0] ?? []
  const vi = doc.measures[m]?.s[s]?.v[v] ? v : 0
  const flat = flattenVoice(voice, ctx[m]?.length ?? frac(1), { m, s, v: vi })
  let best = flat[0]?.path ?? { m, s, v: vi, i: 0 }
  for (const f of flat) {
    if (cmp(f.onset, onset) <= 0) best = f.path
    else break
  }
  return best
}

/** Наступна подія в тому самому голосі (через такти); null — кінець. */
export function nextPath(doc: NotaDoc, p: EventPath, ctx = measureContexts(doc)): EventPath | null {
  const voice = voiceOf(doc, p)
  if (voice) {
    const flat = flattenVoice(voice, ctx[p.m].length, { m: p.m, s: p.s, v: p.v })
    const k = flat.findIndex((x) => x.path.i === p.i && (x.path.t ?? -1) === (p.t ?? -1))
    if (k >= 0 && k + 1 < flat.length) return flat[k + 1].path
  }
  for (let m = p.m + 1; m < doc.measures.length; m++) {
    const v = doc.measures[m].s[p.s]?.v[p.v] ? p.v : 0
    if (doc.measures[m].s[p.s]?.v[v]?.length) return firstPath(doc.measures[m].s[p.s].v[v], m, p.s, v)
  }
  return null
}

function firstPath(voice: NotaEvent[], m: number, s: number, v: number): EventPath {
  const e = voice[0]
  return e && "tup" in e ? { m, s, v, i: 0, t: 0 } : { m, s, v, i: 0 }
}

export function prevPath(doc: NotaDoc, p: EventPath, ctx = measureContexts(doc)): EventPath | null {
  const voice = voiceOf(doc, p)
  if (voice) {
    const flat = flattenVoice(voice, ctx[p.m].length, { m: p.m, s: p.s, v: p.v })
    const k = flat.findIndex((x) => x.path.i === p.i && (x.path.t ?? -1) === (p.t ?? -1))
    if (k > 0) return flat[k - 1].path
  }
  for (let m = p.m - 1; m >= 0; m--) {
    const v = doc.measures[m].s[p.s]?.v[p.v] ? p.v : 0
    const vv = doc.measures[m].s[p.s]?.v[v]
    if (vv?.length) {
      const flat = flattenVoice(vv, ctx[m].length, { m, s: p.s, v })
      return flat[flat.length - 1].path
    }
  }
  return null
}

/** Той самий момент на нотоносці вище/нижче. */
export function staffPath(doc: NotaDoc, p: EventPath, delta: number, ctx = measureContexts(doc)): EventPath {
  const s = Math.max(0, Math.min(staffCount(doc) - 1, p.s + delta))
  return pathAtOnset(doc, p.m, s, 0, onsetOf(doc, p, ctx), ctx)
}

/** Перейти до іншого голосу того самого нотоносця (створити другий, якщо його нема — див. addVoice). */
export function voicePath(doc: NotaDoc, p: EventPath, v: number, ctx = measureContexts(doc)): EventPath {
  return pathAtOnset(doc, p.m, p.s, v, onsetOf(doc, p, ctx), ctx)
}

// ── Висоти ─────────────────────────────────────────────────────────────────────

/** Нота з назвою ступеня (0 — до … 6 — сі), найближча до попередньої, зі знаком за ключем. */
export function pitchNear(step: number, key: number, near: Pitch | null, clef: Clef = "G"): Pitch {
  // Без попередньої ноти — середина нотоносця. Ключ із вісімкою знизу (G8 — гітара, тенор; F8) — октавою нижче, згори
  // (G8va) — вище: раніше перша літера на гітарному нотоносці давала ноту на октаву вище (до другої октави, 8-й лад
  // першої струни), бо октава бралась як у звичайному скрипковому ключі (знайдено 26.11, гітарні уроки).
  const shift = clef === "G8" || clef === "F8" ? -1 : clef === "G8va" ? 1 : 0
  const ref = near ?? { step: clef === "F" || clef === "F8" ? 3 : clef.startsWith("C") ? 0 : 6, alter: 0, octave: (clef === "F" || clef === "F8" ? 3 : 4) + shift }
  const refD = diatonicOf(ref)
  let best: Pitch | null = null
  for (let oct = ref.octave - 1; oct <= ref.octave + 1; oct++) {
    const p = { step, alter: keyAlter(key, step), octave: oct }
    if (!best || Math.abs(diatonicOf(p) - refD) < Math.abs(diatonicOf(best) - refD)) best = p
  }
  return best!
}

/** Верхня лінія нотоносця в кожному ключі — номер ступеня (diatonicOf): скрипковий — фа другої октави… */
const TOP_LINE: Record<Clef, number> = { G: 38, perc: 38, G8: 31, G8va: 45, F: 26, F8: 19, F3: 28, C1: 36, C2: 34, C3: 32, C4: 30, C5: 28 }

/**
 * Висота в місці нотоносця (контекстне меню: «Поставити ноту сюди»): steps — на скільки ступенів нижче верхньої лінії
 * (лінія чи проміжок — один ступінь, вище верхньої лінії — від'ємне); знак — з тональності.
 */
export function pitchAtStaffStep(clef: Clef, key: number, steps: number): Pitch {
  const p = fromDiatonic((TOP_LINE[clef] ?? 38) - steps)
  return { ...p, alter: keyAlter(key, p.step) }
}

/** Остання нота перед подією в цьому голосі (для вибору октави). */
function noteBefore(doc: NotaDoc, p: EventPath, ctx: MeasureContext[]): Pitch | null {
  let q: EventPath | null = p
  for (let guard = 0; q && guard < 256; guard++) {
    const e = eventAt(doc, q)
    if (e && "n" in e && e.n.length && q !== p) return parsePitch(e.n[0])
    q = prevPath(doc, q, ctx)
  }
  return null
}

function spell(midi: number, preferFlats: boolean): Pitch {
  const octave = Math.floor(midi / 12) - 1
  const pc = midi - (octave + 1) * 12
  const natural = STEP_SEMITONES.indexOf(pc)
  if (natural >= 0) return { step: natural, alter: 0, octave }
  if (preferFlats) {
    const step = STEP_SEMITONES.indexOf(pc + 1)
    return { step, alter: -1, octave }
  }
  const step = STEP_SEMITONES.indexOf(pc - 1)
  return { step, alter: 1, octave }
}

type PitchFn = (p: Pitch, key: number) => Pitch

/** Змінити висоти виділених нот (усього акорду чи однієї ноти). */
// ── Ліги ───────────────────────────────────────────────────────────────────────

/** Ноти голосу підряд через такти (тріолі розгорнуто, форшлаги — ні): де шукати продовження ліги. */
type TieRef = { m: number; i: number; t?: number; ev: NoteEvent | RestEvent }
function tieStream(doc: NotaDoc, s: number, v: number): TieRef[] {
  const out: TieRef[] = []
  doc.measures.forEach((mm, m) => {
    ;(mm.s[s]?.v[v] ?? []).forEach((e, i) => {
      if ("tup" in e) e.e.forEach((x, t) => out.push({ m, i, t, ev: x }))
      else if (!("n" in e && e.grace)) out.push({ m, i, ev: e })
    })
  })
  return out
}
const bare = (t: string) => t.replace(/[!~]/g, "")

/**
 * Висота залигованої ноти міняється разом з усім ланцюжком ліги (як у MuseScore): інакше перша половина ноти,
 * перенесеної лігою через риску, ішла вгору, а друга лишалась, і ліга вела «в нікуди».
 */
function followTies(doc: NotaDoc, p: EventPath, from: string, to: string) {
  const stream = tieStream(doc, p.s, p.v)
  const k = stream.findIndex((x) => x.m === p.m && x.i === p.i && (x.t ?? -1) === (p.t ?? -1))
  if (k < 0) return
  const swap = (ev: NoteEvent | RestEvent, old: string) => {
    if (!("n" in ev)) return false
    const j = ev.n.findIndex((t) => bare(t) === old)
    if (j < 0) return false
    const tie = ev.n[j].endsWith("~")
    ev.n[j] = formatPitch({ ...parsePitch(to)!, tie: tie || undefined })
    return true
  }
  // уперед — поки нота залигована далі
  let tied = (stream[k].ev as NoteEvent).n?.some((t) => bare(t) === bare(to) && t.endsWith("~"))
  for (let q = k + 1; tied && q < stream.length; q++) {
    const ev = stream[q].ev
    if (!swap(ev, from)) break
    tied = "n" in ev && ev.n.some((t) => bare(t) === bare(to) && t.endsWith("~"))
  }
  // назад — поки попередня нота лігою веде сюди
  for (let q = k - 1; q >= 0; q--) {
    const ev = stream[q].ev
    if (!("n" in ev) || !ev.n.some((t) => bare(t) === from && t.endsWith("~"))) break
    swap(ev, from)
  }
}

function mapPitches(doc: NotaDoc, sel: Selection, fn: PitchFn): EditResult {
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  const e = eventAt(out, sel.path)
  if (!e || !("n" in e)) return { doc, sel }
  const key = ctx[sel.path.m]?.key ?? 0
  const moved: [string, string][] = []
  e.n = e.n.map((t, k) => {
    if (sel.note !== undefined && sel.note !== k) return t
    const p = parsePitch(t)
    if (!p) return t
    const q = fn(p, key)
    const next = formatPitch({ ...q, tie: p.tie, force: undefined })
    if (bare(next) !== bare(t)) moved.push([bare(t), bare(next)])
    return next
  })
  for (const [from, to] of moved) followTies(out, sel.path, from, to)
  return { doc: out, sel }
}

/**
 * Ліги без продовження: наступна нота голосу — інша висота, пауза чи кінець. Ліга в кінці такту перед вольтою,
 * за повтором чи на його початку — не така (вона веде в іншу вольту чи на повтор).
 */
export function danglingTies(doc: NotaDoc): Set<string> {
  const out = new Set<string>()
  const staves = staffCount(doc)
  for (let s = 0; s < staves; s++) {
    const voices = Math.max(0, ...doc.measures.map((m) => m.s[s]?.v.length ?? 0))
    for (let v = 0; v < voices; v++) {
      const st = tieStream(doc, s, v)
      st.forEach((x, k) => {
        if (!("n" in x.ev)) return
        const nx = st[k + 1]
        const lastInMeasure = !nx || nx.m !== x.m
        const m = doc.measures[x.m]
        const after = doc.measures[x.m + 1]
        if (lastInMeasure && (m.repEnd || after?.ending || after?.repStart || m.ending)) return
        for (const t of x.ev.n) {
          if (!t.endsWith("~")) continue
          const ok = nx && "n" in nx.ev && nx.ev.n.some((u) => bare(u) === bare(t))
          if (!ok) out.add(`${s}|${v}|${x.m}|${x.i}|${x.t ?? -1}|${bare(t)}`)
        }
      })
    }
  }
  return out
}

/** Зняти ліги за ключами danglingTies (копія документа — лише якщо є що знімати). */
function dropTies(doc: NotaDoc, keys: Set<string>): NotaDoc {
  if (!keys.size) return doc
  const out = cloneDoc(doc)
  for (const key of keys) {
    const [s, v, m, i, t, pitch] = key.split("|")
    const e = out.measures[+m]?.s[+s]?.v[+v]?.[+i]
    const ev = e && "tup" in e ? e.e[+t] : e
    if (ev && "n" in ev) ev.n = ev.n.map((u) => (bare(u) === pitch && u.endsWith("~") ? u.slice(0, -1) : u))
  }
  return out
}

/** На півтон вище/нижче: вгору — дієзом, вниз — бемолем (у бемольному ключі — бемолями). */
export function semitone(doc: NotaDoc, sel: Selection, delta: 1 | -1): EditResult {
  return mapPitches(doc, sel, (p, key) => spellInKey(midiOf(p) + delta, key, delta))
}

/** Висота midi нотою в тональності key (поза гамою — дієзи, при бемольних ключах — бемолі): клік по грифу. */
export function pitchOfMidi(midi: number, key: number): Pitch {
  return spellInKey(midi, key, key < 0 ? -1 : 1)
}

/** Висота midi, записана нотою гами (ключові знаки), а поза гамою — зі знаком у бік руху delta. */
function spellInKey(midi: number, key: number, delta: number): Pitch {
  const inKey = [0, 1, 2, 3, 4, 5, 6].map((step) => ({ step, alter: keyAlter(key, step) }))
  // Спершу — нота гами (ключові знаки), потім — зі знаком у бік руху.
  for (const s of inKey) {
    const oct = Math.floor((midi - STEP_SEMITONES[s.step] - s.alter) / 12) - 1
    const q = { step: s.step, alter: s.alter, octave: oct }
    if (midiOf(q) === midi) return q
  }
  return spell(midi, delta < 0 || key < 0)
}

/**
 * Нота з грифа (п. 70, гриф у редакторі): нота k стає висотою струни string на ладу — midi уже з
 * каподастром і строєм — і грається на цій струні.
 */
export function setFretPosition(doc: NotaDoc, sel: Selection, k: number, string: number, midi: number): EditResult {
  const one = { ...sel, note: k }
  const r = mapPitches(doc, one, (p, key) => (midiOf(p) === midi ? p : spellInKey(midi, key, key < 0 ? -1 : 1)))
  return { doc: setString(r.doc, one, k, string).doc, sel }
}

/** На ступінь гами вище/нижче (зі знаками ключа). */
export function diatonic(doc: NotaDoc, sel: Selection, delta: number): EditResult {
  return mapPitches(doc, sel, (p, key) => {
    const q = fromDiatonic(diatonicOf(p) + delta)
    return { ...q, alter: keyAlter(key, q.step) }
  })
}

export function octave(doc: NotaDoc, sel: Selection, delta: number): EditResult {
  return mapPitches(doc, sel, (p) => ({ ...p, octave: p.octave + delta }))
}

/** Знак альтерації прямо: −2…+2 (0 — бекар). */
export function setAlter(doc: NotaDoc, sel: Selection, alter: number): EditResult {
  return mapPitches(doc, sel, (p) => ({ ...p, alter }))
}

/** Енгармонічна заміна: до♯ ↔ ре♭. */
export function respell(doc: NotaDoc, sel: Selection): EditResult {
  return mapPitches(doc, sel, (p) => {
    const midi = midiOf(p)
    for (const d of [1, -1, 2, -2]) {
      const q = fromDiatonic(diatonicOf(p) + d)
      const alter = midi - midiOf({ ...q, alter: 0 })
      if (Math.abs(alter) <= 2 && (Math.abs(alter) < 2 || Math.abs(p.alter) === 2)) return { ...q, alter }
    }
    return p
  })
}

// ── Введення нот ───────────────────────────────────────────────────────────────

export type EnterOptions = {
  /** Тривалість: "4", "8.", … */
  dur: string
  /** Пауза замість ноти. */
  rest?: boolean
  /** Струна (клік по грифу): нота грається на ній, а не там, де розклала б сама табулатура. */
  strNo?: number
}

/**
 * Записати ноту (висоти pitches) чи паузу на місце курсору, тривалістю
 * opts.dur, і перевести курсор далі. Нота довша за решту такту
 * переноситься в наступний такт під лігою; за останнім тактом додається
 * новий.
 */
export function enter(doc: NotaDoc, sel: Selection, pitches: Pitch[], opts: EnterOptions): EditResult {
  const out = cloneDoc(doc)
  let ctx = measureContexts(out)
  let p = sel.path
  if (sel.after) {
    p = nextPath(out, p, ctx) ?? appendAndFirst(out, p)
    ctx = measureContexts(out)
  }
  const base = eventAt(out, p)
  const inTuplet = p.t !== undefined
  // У тріолі тривалість не міняємо — лише висоту на місці.
  if (inTuplet) {
    const group = voiceOf(out, p)?.[p.i] as TupletEvent
    const inner = group.e[p.t!]
    const next: NoteEvent | RestEvent = opts.rest || !pitches.length ? { d: inner.d, r: true } : { d: inner.d, n: pitches.map(formatPitch), ...(opts.strNo && pitches.length === 1 ? { strNo: [opts.strNo] } : {}) }
    carry(inner, next)
    group.e[p.t!] = next
    const np = nextPath(out, p, ctx)
    return { doc: out, sel: np ? { path: np } : { path: p, after: true } }
  }
  const d = parseDur(opts.dur)
  if (!d) return { doc, sel }
  let remaining = durValue(d)
  let onset = onsetOf(out, p, ctx)
  let first = true
  let lastPath: EventPath = p
  for (let guard = 0; cmp(remaining, ZERO) > 0 && guard < 64; guard++) {
    const len = ctx[p.m].length
    const room = sub(len, onset)
    const take = cmp(remaining, room) <= 0 ? remaining : room
    const pieces = durOfValue(take) ? [durOfValue(take)!] : alignedDurations(onset, add(onset, take))
    // Записати нічим (тривалості дрібніші за 64-ту) — такт лишаємо як є, а не ламаємо.
    if (!pieces.length || cmp(pieces.reduce((n, pd) => add(n, durValue(pd)), ZERO), take) !== 0) return { doc, sel }
    const more = cmp(remaining, take) > 0
    const items = pieces.map((pd, k) => {
      const lastPiece = k === pieces.length - 1 && !more
      const ev: NoteEvent | RestEvent =
        opts.rest || !pitches.length
          ? { d: formatDur(pd), r: true }
          : { d: formatDur(pd), n: pitches.map((q) => formatPitch({ ...q, tie: !lastPiece || undefined, force: q.force })), ...(opts.strNo && pitches.length === 1 ? { strNo: [opts.strNo] } : {}) }
      return { ev: ev as NotaEvent, dur: durValue(pd) }
    })
    if (first && base) carry(base, items[0].ev as NoteEvent | RestEvent)
    const voice = out.measures[p.m].s[p.s].v[p.v]
    const hide = p.v > 0 && voice.every((e) => "r" in e && e.hide)
    // Пауза в наборі (0) не згортається з рештою тиші такту в паузу на весь такт: раніше в порожньому такті «0»
    // не лишав нічого видимого й перескакував на наступний такт — почати такт з паузи набором було неможливо.
    const nv = overwrite(voice, len, onset, items, hide && !!opts.rest, !!opts.rest || !pitches.length)
    out.measures[p.m].s[p.s].v[p.v] = nv
    const idx = indexAtOnset(nv, len, onset)
    lastPath = { m: p.m, s: p.s, v: p.v, i: idx + pieces.length - 1 }
    remaining = sub(remaining, take)
    first = false
    if (cmp(remaining, ZERO) > 0) {
      if (p.m + 1 >= out.measures.length) out.measures.push(emptyMeasure(staffCount(out)))
      ctx = measureContexts(out)
      const v = out.measures[p.m + 1].s[p.s].v[p.v] ? p.v : ensureVoice(out, p.m + 1, p.s, p.v)
      p = { m: p.m + 1, s: p.s, v, i: 0 }
      onset = ZERO
    }
  }
  ctx = measureContexts(out)
  const np = nextPath(out, lastPath, ctx)
  return { doc: out, sel: np ? { path: np } : { path: lastPath, after: true } }
}

function indexAtOnset(voice: NotaEvent[], len: Frac, onset: Frac): number {
  const ss = slots(voice, len)
  const k = ss.findIndex((s) => cmp(s.onset, onset) === 0)
  return k < 0 ? 0 : k
}

/** Перенести на нову подію те, що не залежить від висоти: слова, динаміку, ремарки… */
function carry(from: NoteEvent | RestEvent, to: NoteEvent | RestEvent) {
  for (const k of ["dyn", "txt", "tempo", "hp", "art"] as const) if (from[k] !== undefined) (to as Record<string, unknown>)[k] = from[k]
  if ("n" in from && "n" in to) {
    for (const k of ["l", "h", "sl"] as const) if (from[k] !== undefined) (to as Record<string, unknown>)[k] = from[k]
  }
}

function ensureVoice(doc: NotaDoc, m: number, s: number, v: number): number {
  const sm = doc.measures[m].s[s]
  while (sm.v.length <= v) sm.v.push([{ d: "m", r: true, hide: sm.v.length > 0 }])
  return v
}

function appendAndFirst(doc: NotaDoc, p: EventPath): EventPath {
  doc.measures.push(emptyMeasure(staffCount(doc)))
  const m = doc.measures.length - 1
  const v = ensureVoice(doc, m, p.s, p.v)
  return { m, s: p.s, v, i: 0 }
}

/** Ввести ноту за назвою ступеня (0 — до … 6 — сі): октава — найближча до попередньої ноти. */
export function enterStep(doc: NotaDoc, sel: Selection, step: number, opts: EnterOptions): EditResult {
  const ctx = measureContexts(doc)
  const mc = ctx[sel.path.m]
  const near = noteBefore(doc, sel.path, ctx)
  const p = pitchNear(step, mc?.key ?? 0, near, mc?.clefs[sel.path.s] ?? "G")
  return enter(doc, sel, [p], opts)
}

/** Поля ноти, що йдуть поряд із висотами n (k-те — для n[k]): аплікатура, струна, лад, клавіша ударних, голівка. */
const PER_PITCH = ["fing", "strNo", "fret", "dk", "heads"] as const

/**
 * Переставити поля поряд із висотами слідом за новим порядком n: order[k] — звідки нова k-та висота (−1 — нова,
 * її поля порожні). Без цього струна й лад акорду після «додати ноту» (висоти сортуються) чи «прибрати ноту»
 * діставались сусідній висоті — табулатура перекладала акорд на інші струни (знайдено 26.11, гітарні уроки).
 */
function reorderPerPitch(e: NoteEvent, order: number[]): void {
  const rec = e as unknown as Record<string, unknown>
  for (const f of PER_PITCH) {
    const arr = rec[f] as unknown[] | undefined
    if (!arr) continue
    const next = order.map((from) => (from >= 0 ? (arr[from] ?? null) : null))
    if (next.some((x) => x != null)) rec[f] = next
    else delete rec[f]
  }
}

/**
 * Додати до події ноту (акорд): step — ступінь; нота ставиться найближче над верхньою. strNo — струна нової ноти
 * (з грифа: Shift+клік чи «акорд»), інакше її вибере табулатура.
 */
export function addToChord(doc: NotaDoc, sel: Selection, pitch: Pitch, strNo?: number): EditResult {
  const out = cloneDoc(doc)
  const e = eventAt(out, sel.path)
  if (!e) return { doc, sel }
  if ("r" in e) {
    const ev = e as unknown as NoteEvent
    delete (ev as unknown as Partial<RestEvent>).r
    delete (ev as unknown as Partial<RestEvent>).hide
    ev.n = [formatPitch(pitch)]
    if (strNo) ev.strNo = [strNo]
    return { doc: out, sel: { path: sel.path, note: 0 } }
  }
  const items = e.n.map((t, k) => ({ t, p: parsePitch(t), k }))
  if (items.some((x) => x.p && midiOf(x.p) === midiOf(pitch))) return { doc, sel }
  items.push({ t: formatPitch(pitch), p: pitch, k: -1 })
  items.sort((a, b) => (a.p && b.p ? diatonicOf(a.p) - diatonicOf(b.p) || a.p.alter - b.p.alter : 0))
  e.n = items.map((x) => x.t)
  reorderPerPitch(e, items.map((x) => x.k))
  const at = items.findIndex((x) => x.k === -1)
  if (strNo) {
    const arr = e.strNo ?? e.n.map(() => null)
    arr[at] = strNo
    e.strNo = arr
  }
  return { doc: out, sel: { path: sel.path, note: at } }
}

/**
 * Ударні: поставити ударний у виділену подію чи прибрати його (як ноту в акорді). Пауза стає
 * нотою; прибрали останній — знову пауза. Місце на нотоносці — з таблиці (lib/nota/drums.ts).
 */
export function toggleDrum(doc: NotaDoc, sel: Selection, key: number, dur = "4"): EditResult {
  const { pos, dk } = drumPos(key)
  const first = eventAt(doc, sel.path)
  if (sel.after || !first || "r" in first) {
    // Пауза (чи пауза на весь такт) — нота тривалістю dur, решта такту — паузи, як при наборі.
    const r = enter(doc, sel, [parsePitch(pos)!], { dur: first && "r" in first && first.d !== "m" ? first.d : dur })
    const at = sel.after ? prevPath(r.doc, r.sel?.path ?? sel.path) ?? sel.path : sel.path
    const ev = eventAt(r.doc, at)
    if (ev && "n" in ev && dk != null) ev.dk = [dk]
    return { doc: r.doc, sel: { path: at } }
  }
  const out = cloneDoc(doc)
  const e = eventAt(out, sel.path)
  if (!e || "r" in e) return { doc, sel }
  const keys = e.n.map((t, k) => drumKey(t, e.dk?.[k]))
  const at = keys.indexOf(key)
  let items = e.n.map((t, k) => ({ t, dk: e.dk?.[k] ?? null }))
  if (at >= 0) items.splice(at, 1)
  else items.push({ t: pos, dk: dk ?? null })
  if (!items.length) {
    const rest = e as unknown as RestEvent & Partial<NoteEvent>
    delete rest.n
    delete rest.dk
    delete rest.l
    rest.r = true
    return { doc: out, sel: { path: sel.path } }
  }
  items = items.sort((a, b) => diatonicOf(parsePitch(a.t)!) - diatonicOf(parsePitch(b.t)!))
  e.n = items.map((x) => x.t)
  if (items.some((x) => x.dk != null)) e.dk = items.map((x) => x.dk)
  else delete e.dk
  return { doc: out, sel: { path: sel.path } }
}

/**
 * Набір ударних: удар key на місце курсору тривалістю opts.dur, курсор — далі (як enter для нот). Клавішу
 * ударного, що ділить місце на нотоносці з іншим (удар по ободу, римшот, дзвін райда), пишемо в ноту (dk).
 */
export function enterDrum(doc: NotaDoc, sel: Selection, key: number, opts: EnterOptions): EditResult {
  const { pos, dk } = drumPos(key)
  const r = enter(doc, sel, [parsePitch(pos)!], opts)
  const at = sel.after ? (prevPath(r.doc, r.sel?.path ?? sel.path) ?? sel.path) : sel.path
  const ev = eventAt(r.doc, at)
  if (ev && "n" in ev) {
    if (dk != null) ev.dk = [dk]
    else delete ev.dk
  }
  return r
}

/** Додати інтервал до акорду: 3 — терція вгору від верхньої ноти, −3 — униз від нижньої. */
export function addInterval(doc: NotaDoc, sel: Selection, interval: number): EditResult {
  const e = eventAt(doc, sel.path)
  if (!e || !("n" in e) || !e.n.length) return { doc, sel }
  const ctx = measureContexts(doc)
  const key = ctx[sel.path.m]?.key ?? 0
  const list = e.n.map((t) => parsePitch(t)!).filter(Boolean)
  const from = sel.note !== undefined ? list[sel.note] : interval > 0 ? list[list.length - 1] : list[0]
  const steps = interval > 0 ? interval - 1 : interval + 1
  const q = fromDiatonic(diatonicOf(from) + steps)
  return addToChord(doc, sel, { ...q, alter: keyAlter(key, q.step) })
}

/** Видалити: ноту акорду — лише її; подію — стає паузою; другий голос — невидимою паузою. */
export function remove(doc: NotaDoc, sel: Selection): EditResult {
  const out = cloneDoc(doc)
  const e = eventAt(out, sel.path)
  if (!e) return { doc, sel }
  if ("n" in e && sel.note !== undefined && e.n.length > 1) {
    const gone = sel.note
    reorderPerPitch(e, e.n.map((_, k) => k).filter((k) => k !== gone))
    e.n.splice(gone, 1)
    return { doc: out, sel: { path: sel.path, note: Math.min(gone, e.n.length - 1) } }
  }
  if ("r" in e) return removeRest(doc, sel)
  // Форшлаг часу такту не займає — він прибирається цілком (пауза на його місці переповнила б такт).
  if (e.grace) {
    const voice = voiceOf(out, sel.path)!
    if (sel.path.t !== undefined) (voice[sel.path.i] as TupletEvent).e.splice(sel.path.t, 1)
    else voice.splice(sel.path.i, 1)
    return { doc: out, sel: { path: { ...sel.path, i: Math.min(sel.path.i, voice.length - 1), t: undefined } } }
  }
  const rest: RestEvent = { d: e.d, r: true }
  if (e.dyn) rest.dyn = e.dyn
  if (e.tempo) rest.tempo = e.tempo
  if (e.txt) rest.txt = e.txt
  replaceEvent(out, sel.path, rest)
  const ctx = measureContexts(out)
  const v = voiceOf(out, sel.path)!
  if (sel.path.t === undefined) out.measures[sel.path.m].s[sel.path.s].v[sel.path.v] = tidyVoice(v, ctx[sel.path.m].length)
  const still = eventAt(out, sel.path) ? sel.path : { ...sel.path, i: 0, t: undefined }
  return { doc: out, sel: { path: still } }
}

// ── Видалення паузи ──────────────────────────────────────────────────────────

/** Позначки, яких не можна губити разом із паузою: динаміка, ремарка, темп, вилка. */
const KEEP_MARKS = ["dyn", "txt", "tempo", "hp"] as const

/** Позначки з прибраних подій — на подію, що стала на їхнє місце (якщо в неї такої ще немає). */
function passMarks(from: NotaEvent[], to: NotaEvent | undefined) {
  if (!to || "tup" in to) return
  const dst = to as Record<string, unknown>
  for (const e of from) {
    if ("tup" in e) continue
    for (const k of KEEP_MARKS) if (e[k] !== undefined && dst[k] === undefined) dst[k] = e[k]
  }
}

/** Пауза на весь такт — голос мовчить (у затакті її довжина — увесь затакт, довжини такту вона не задає). */
const wholeRest = (v: NotaEvent[]) => v.length === 1 && "r" in v[0] && v[0].d === "m"

/** Тиша на початку чи в кінці голосу: самі паузи підряд (тріоль — ні). */
function silenceAt(voice: NotaEvent[], len: Frac, fromEnd: boolean): Frac {
  const ss = slots(voice, len)
  if (fromEnd) ss.reverse()
  let total: Frac = ZERO
  for (const x of ss) {
    if ("tup" in x.item || !("r" in x.item)) break
    total = add(total, x.dur)
  }
  return total
}

/** Голос без першого cut часу (там лише тиша — перевірено перед викликом); позначки відрізаних пауз — далі. */
function trimLeading(voice: NotaEvent[], len: Frac, cut: Frac): NotaEvent[] {
  if (wholeRest(voice)) return voice
  const out: NotaEvent[] = []
  const dropped: NotaEvent[] = []
  for (const x of slots(voice, len)) {
    const end = add(x.onset, x.dur)
    if (cmp(end, cut) <= 0) dropped.push(x.item)
    else if (cmp(x.onset, cut) < 0) {
      // пауза заходить за межу — коротшає
      dropped.push(x.item)
      out.push(...restsFor(ZERO, sub(end, cut), "r" in x.item && !!(x.item as RestEvent).hide))
    } else out.push(x.item)
  }
  passMarks(dropped, out[0])
  return out
}

/** Голос без останнього cut часу (там лише тиша); позначки відрізаних пауз — на останню подію, що лишилась. */
function trimTrailing(voice: NotaEvent[], len: Frac, cut: Frac): NotaEvent[] {
  if (wholeRest(voice)) return voice
  const keep = sub(len, cut)
  const out: NotaEvent[] = []
  const dropped: NotaEvent[] = []
  for (const x of slots(voice, len)) {
    const end = add(x.onset, x.dur)
    if (cmp(end, keep) <= 0) out.push(x.item)
    else {
      dropped.push(x.item)
      if (cmp(x.onset, keep) < 0) out.push(...restsFor(x.onset, keep, "r" in x.item && !!(x.item as RestEvent).hide))
    }
  }
  passMarks(dropped, out[out.length - 1])
  return out
}

/**
 * Видалити паузу. Такт мусить лишатися повним, тож пауза не просто зникає:
 *  - у другому й далі голосі — ховається (голос там мовчить), як у MuseScore;
 *  - на початку першого такту, коли там мовчать усі голоси, — перший такт стає затактом, коротшим на цю паузу
 *    (так прибирається тиша, яку розпізнавання дописало перед затактом);
 *  - у кінці першого такту, коли там мовчать усі голоси, — теж затакт (тиша, якою розпізнавання доповнило такт);
 *  - у кінці останнього такту, коли там мовчать усі голоси, — останній такт стає неповним;
 *  - такт, що мовчить увесь, — видаляється;
 *  - посеред такту — пауза зникає, наступні ноти голосу посуваються вперед, а такт доповнюється паузою в кінці.
 * Пауза в кінці звичайного такту лишається (вона й доповнює такт) — пояснюється підказкою.
 */
function removeRest(doc: NotaDoc, sel: Selection): EditResult {
  const p = sel.path
  const e = eventAt(doc, p) as RestEvent
  if (p.t !== undefined) return { doc, sel, hint: "Пауза — частина тріолі: замініть її нотою або приберіть тріоль" }
  const ctx = measureContexts(doc)
  const len = ctx[p.m].length
  const out = cloneDoc(doc)
  const m = out.measures[p.m]
  const voice = m.s[p.s].v[p.v]
  if (p.v > 0) {
    if (e.hide) return { doc, sel }
    ;(voice[p.i] as RestEvent).hide = true
    m.s[p.s].v[p.v] = tidyVoice(voice, len)
    return { doc: out, sel: { path: { ...p, i: Math.min(p.i, m.s[p.s].v[p.v].length - 1) } } }
  }
  const voices = m.s.flatMap((sm) => sm.v)
  const ss = slots(voice, len)
  const dur = ss[p.i]?.dur ?? ZERO
  const onset = ss[p.i]?.onset ?? ZERO
  // Такт мовчить увесь — геть його (якщо він не єдиний).
  if (cmp(dur, len) >= 0 && voices.every((v) => v.every((x) => "r" in x))) {
    if (out.measures.length === 1) return { doc, sel, hint: "Це єдиний такт — паузу можна лише замінити нотою" }
    const res = deleteMeasures(doc, p.m, p.m)
    const mm = Math.min(p.m, res.measures.length - 1)
    return { doc: res, sel: { path: { m: mm, s: Math.min(p.s, staffCount(res) - 1), v: 0, i: 0 } }, hint: "Порожній такт видалено" }
  }
  if (p.m === 0 && cmp(onset, ZERO) === 0 && cmp(dur, len) < 0 && voices.every((v) => wholeRest(v) || cmp(silenceAt(v, len, false), dur) >= 0)) {
    for (const sm of m.s) sm.v = sm.v.map((v) => trimLeading(v, len, dur))
    m.pickup = true
    return { doc: out, sel: { path: { ...p, i: 0 } }, hint: "Перший такт став затактом — коротшим на цю паузу" }
  }
  const last = p.i === voice.length - 1
  // Пауза в кінці першого такту, коли там мовчать усі голоси: такт стає затактом (довжина затакту — його ноти, де б
  // не стояла тиша: так прибирається пауза, якою розпізнавання доповнило короткий перший такт до повного).
  if (last && p.m === 0 && out.measures.length > 1 && cmp(dur, len) < 0 && voices.every((v) => wholeRest(v) || cmp(silenceAt(v, len, true), dur) >= 0)) {
    for (const sm of m.s) sm.v = sm.v.map((v) => trimTrailing(v, len, dur))
    m.pickup = true
    return { doc: out, sel: { path: { ...p, i: Math.max(0, m.s[p.s].v[p.v].length - 1) } }, hint: "Перший такт став затактом — коротшим на цю паузу" }
  }
  if (last && p.m > 0 && p.m === out.measures.length - 1 && cmp(dur, len) < 0 && voices.every((v) => wholeRest(v) || cmp(silenceAt(v, len, true), dur) >= 0)) {
    for (const sm of m.s) sm.v = sm.v.map((v) => trimTrailing(v, len, dur))
    m.pickup = true
    return { doc: out, sel: { path: { ...p, i: Math.max(0, m.s[p.s].v[p.v].length - 1) } }, hint: "Останній такт став неповним — коротшим на цю паузу" }
  }
  if (last) return { doc, sel, hint: "Ця пауза доповнює такт до розміру — замініть її нотою або видаліть такт" }
  const removed = voice.splice(p.i, 1)
  passMarks(removed, voice[p.i])
  const total = slots(voice, len).reduce((n, x) => add(n, x.dur), ZERO)
  voice.push(...restsFor(total, len))
  m.s[p.s].v[p.v] = tidyVoice(voice, len)
  return { doc: out, sel: { path: { ...p, i: Math.min(p.i, m.s[p.s].v[p.v].length - 1) } }, hint: "Паузу прибрано: ноти після неї посунулись, у кінці такту — пауза" }
}

/**
 * Вставити паузу перед виділеною подією (Shift+0): наступні ноти голосу посуваються вправо, місце береться з тиші в
 * кінці такту — це обернене до видалення паузи (removeRest). Так виправляється розпізнане, де загубилась пауза й ноти
 * з'їхали вліво. Тиші в кінці замало — нічого не змінюється, з поясненням. Курсор у кінці партитури — звичайний набір.
 */
export function insertRest(doc: NotaDoc, sel: Selection, dur: string): EditResult {
  if (sel.after) return enter(doc, sel, [], { dur, rest: true })
  const p = sel.path
  if (p.t !== undefined) return { doc, sel, hint: "Усередину тріолі паузу не вставити — замініть нею ноту тріолі" }
  const d = parseDur(dur)
  if (!d || d.measure) return { doc, sel }
  const ctx = measureContexts(doc)
  const len = ctx[p.m].length
  const out = cloneDoc(doc)
  const voice = out.measures[p.m].s[p.s].v[p.v]
  const ss = slots(voice, len)
  if (!ss[p.i]) return { doc, sel }
  const value = durValue(d)
  if (cmp(silenceAt(voice, len, true), value) < 0 || wholeRest(voice))
    return { doc, sel, hint: "У такті немає вільного місця: спершу приберіть ноту чи паузу в кінці такту" }
  const onset = ss[p.i].onset
  const trimmed = trimTrailing(voice, len, value)
  const at = trimmed.findIndex((_, k) => k === p.i)
  const rests = restsFor(onset, add(onset, value), p.v > 0 && voice.every((e) => "r" in e && e.hide))
  trimmed.splice(at < 0 ? trimmed.length : at, 0, ...rests)
  out.measures[p.m].s[p.s].v[p.v] = tidyVoice(trimmed, len)
  return { doc: out, sel: { path: { ...p, i: p.i } } }
}

/**
 * Нота саме тут — контекстне меню «Поставити сюди ноту…» / «Висота сюди» (власник 25.11): пауза стає нотою цієї висоти
 * тієї ж тривалості (пауза на весь такт — нотою на весь такт, як «нота ↔ пауза»); у ноти чи вибраної ноти акорду
 * міняється лише висота — по ступенях, як під час перетягування: тривалість, ліги, слова й позначки лишаються. Акорд
 * без вибраної ноти — ні (незрозуміло, котру ноту).
 */
export function placeNote(doc: NotaDoc, sel: Selection, pitch: Pitch): EditResult {
  if (sel.after || sel.range) return { doc, sel }
  const e = eventAt(doc, sel.path)
  if (!e) return { doc, sel }
  if ("n" in e && e.n.length > 1 && (sel.note === undefined || sel.note >= e.n.length)) return { doc, sel }
  const base: EditResult = "n" in e ? { doc, sel } : toggleRest(doc, { path: sel.path })
  const ev = eventAt(base.doc, sel.path)
  if (!ev || !("n" in ev) || !ev.n.length) return base
  const k = ev.n.length > 1 ? (sel.note ?? 0) : 0
  const cur = parsePitch(ev.n[k])
  if (!cur) return base
  const one: Selection = ev.n.length > 1 ? { path: sel.path, note: k } : { path: sel.path }
  return { ...diatonic(base.doc, one, diatonicOf(pitch) - diatonicOf(cur)), sel: one }
}

/**
 * Вставити ноту перед виділеною подією (контекстне меню): як «Вставити паузу» — наступні ноти голосу посуваються
 * вправо, місце береться з тиші в кінці такту, — але на вставленому місці одразу нота цієї висоти.
 */
export function insertNote(doc: NotaDoc, sel: Selection, dur: string, pitch: Pitch): EditResult {
  if (sel.after || sel.range) return { doc, sel }
  if (sel.path.t !== undefined) return { doc, sel, hint: "Усередину тріолі ноту не вставити — змініть висоту ноти тріолі" }
  const r = insertRest(doc, { path: sel.path }, dur)
  if (r.doc === doc || !r.sel) return r
  const placed = enter(r.doc, { path: r.sel.path }, [pitch], { dur })
  return { ...placed, sel: { path: r.sel.path } }
}

/**
 * Посунути ноту в часі всередині такту — перетягування ноти вліво-вправо, кнопки «Раніше» / «Пізніше» (власник
 * 25.11: «перетягувати ноти по нотному стану: після розпізнавання вони стоять не на своєму місці й грають раніше чи
 * пізніше, ніж належить»). Тривалість лишається, звільнене місце стає паузою, такт — повним.
 *  - Пізніше: одразу за нотою в голосі тиша (паузи) щонайменше на delta — рухається лише вона: пауза перед нею
 *    довшає, за нею — коротшає. За нею нота — посуваються вона й усе далі в такті, місце береться з тиші в кінці
 *    такту (як «Вставити паузу»).
 *  - Раніше: перед нотою мусить бути тиша щонайменше на delta — вона коротшає, за нотою стає пауза; нота перед нею не
 *    перезаписується.
 * Межа такту, тріоль, пауза — ні, з поясненням. Ліги, що лишились без пари, знімає commit.
 */
export function moveInTime(doc: NotaDoc, sel: Selection, delta: Frac): EditResult {
  if (sel.after || sel.range) return { doc, sel }
  const p = sel.path
  if (p.t !== undefined) return { doc, sel, hint: "Ноту тріолі не посунути — спершу приберіть тріоль" }
  if (cmp(delta, ZERO) === 0) return { doc, sel }
  const ctx = measureContexts(doc)
  const len = ctx[p.m]?.length
  if (!len) return { doc, sel }
  const out = cloneDoc(doc)
  const voice = out.measures[p.m].s[p.s]?.v[p.v]
  if (!voice) return { doc, sel }
  const ss = slots(voice, len)
  const slot = ss[p.i]
  if (!slot) return { doc, sel }
  if ("tup" in slot.item) return { doc, sel, hint: "Тріоль не посунути — спершу приберіть її" }
  if ("r" in slot.item) return { doc, sel, hint: "Посунути можна ноту, а не паузу" }
  const ev = slot.item
  const onset = slot.onset
  const end = add(onset, slot.dur)
  // Паузи підряд перед нотою й за нею (тріоль — межа).
  const isRest = (k: number) => !!ss[k] && !("tup" in ss[k].item) && "r" in ss[k].item
  let kb = 0
  let before: Frac = ZERO
  while (isRest(p.i - kb - 1)) before = add(before, ss[p.i - ++kb].dur)
  let ka = 0
  let after: Frac = ZERO
  while (isRest(p.i + ka + 1)) after = add(after, ss[p.i + ++ka].dur)
  const goneBefore = voice.slice(p.i - kb, p.i)
  const goneAfter = voice.slice(p.i + 1, p.i + 1 + ka)
  // Невидимі паузи другого голосу лишаються невидимими.
  const gone = [...goneBefore, ...goneAfter] as RestEvent[]
  const hide = p.v > 0 && gone.length > 0 && gone.every((r) => r.hide)
  const from = sub(onset, before)
  const to = add(end, after)
  let next: NotaEvent[]
  if (cmp(delta, ZERO) > 0) {
    if (cmp(after, delta) >= 0) {
      const restBefore = restsFor(from, add(onset, delta), hide)
      const restAfter = restsFor(add(end, delta), to, hide)
      passMarks(goneBefore, restBefore[0] ?? ev)
      passMarks(goneAfter, restAfter[0] ?? voice[p.i + 1 + ka] ?? ev)
      next = [...voice.slice(0, p.i - kb), ...restBefore, ev, ...restAfter, ...voice.slice(p.i + 1 + ka)]
    } else {
      if (cmp(silenceAt(voice, len, true), delta) < 0)
        return { doc, sel, hint: "Далі в такті немає вільного місця: спершу приберіть ноту чи паузу в кінці такту" }
      const trimmed = trimTrailing(voice, len, delta)
      const restBefore = restsFor(from, add(onset, delta), hide)
      passMarks(goneBefore, restBefore[0] ?? ev)
      next = [...trimmed.slice(0, p.i - kb), ...restBefore, ...trimmed.slice(p.i)]
    }
  } else {
    const back = sub(ZERO, delta)
    if (cmp(before, back) < 0) {
      if (cmp(onset, ZERO) === 0) return { doc, sel, hint: "Нота вже на початку такту" }
      if (cmp(before, ZERO) === 0) return { doc, sel, hint: "Перед нотою — інша нота: спершу посуньте її" }
      return { doc, sel, hint: "Перед нотою немає стільки тиші" }
    }
    const restBefore = restsFor(from, sub(onset, back), hide)
    const restAfter = restsFor(sub(end, back), to, hide)
    passMarks(goneBefore, restBefore[0] ?? ev)
    passMarks(goneAfter, restAfter[0] ?? voice[p.i + 1 + ka] ?? ev)
    next = [...voice.slice(0, p.i - kb), ...restBefore, ev, ...restAfter, ...voice.slice(p.i + 1 + ka)]
  }
  const tidy = tidyVoice(next, len)
  out.measures[p.m].s[p.s].v[p.v] = tidy
  return { doc: out, sel: { ...sel, path: { ...p, i: Math.max(0, tidy.indexOf(ev)) } } }
}

/** Кнопки «Раніше» / «Пізніше» (Alt+← / Alt+→): посунути ноту на вибрану тривалість набору. */
export function shiftNote(doc: NotaDoc, sel: Selection, dur: string, dir: 1 | -1): EditResult {
  const d = parseDur(dur)
  if (!d || d.measure) return { doc, sel }
  const v = durValue(d)
  return moveInTime(doc, sel, dir > 0 ? v : sub(ZERO, v))
}

/** Посунути ноту так, щоб вона почалась у onset (від початку такту): перетягування на місце іншої події. */
export function moveToOnset(doc: NotaDoc, sel: Selection, onset: Frac): EditResult {
  if (sel.after || sel.range) return { doc, sel }
  return moveInTime(doc, sel, sub(onset, onsetOf(doc, sel.path)))
}

function replaceEvent(doc: NotaDoc, p: EventPath, ev: NoteEvent | RestEvent) {
  const voice = voiceOf(doc, p)!
  if (p.t !== undefined) (voice[p.i] as TupletEvent).e[p.t] = ev
  else voice[p.i] = ev
}

/** Змінити тривалість події (з доповненням паузами або «з'їданням» наступних). */
export function setDuration(doc: NotaDoc, sel: Selection, dur: string): EditResult {
  const e = eventAt(doc, sel.path)
  if (!e || sel.path.t !== undefined) return { doc, sel }
  const pitches = "n" in e ? e.n.map((t) => parsePitch(t)!).filter(Boolean) : []
  const r = enter(doc, { path: sel.path }, pitches, { dur, rest: "r" in e })
  // Курсор лишається на цій самій події.
  return { doc: r.doc, sel: { path: sel.path, note: sel.note } }
}

/** Крапка: додати/прибрати. */
export function toggleDot(doc: NotaDoc, sel: Selection): EditResult {
  const e = eventAt(doc, sel.path)
  if (!e) return { doc, sel }
  const d = parseDur(e.d)
  if (!d || d.measure) return { doc, sel }
  return setDuration(doc, sel, formatDur({ ...d, dots: d.dots ? 0 : 1 }))
}

/** Нота ↔ пауза (пауза стає нотою попередньої висоти). */
export function toggleRest(doc: NotaDoc, sel: Selection): EditResult {
  const e = eventAt(doc, sel.path)
  if (!e) return { doc, sel }
  if ("n" in e) return remove(doc, { path: sel.path })
  const ctx = measureContexts(doc)
  const near = noteBefore(doc, sel.path, ctx) ?? pitchNear(6, ctx[sel.path.m].key, null, ctx[sel.path.m].clefs[sel.path.s])
  const out = cloneDoc(doc)
  const d = parseDur(e.d)
  const len = ctx[sel.path.m].length
  const ev: NoteEvent = { d: d?.measure ? formatDur(durOfValue(len) ?? { base: 1, dots: 0 }) : e.d, n: [formatPitch({ ...near, tie: undefined })] }
  if (d?.measure && !durOfValue(len)) return enter(doc, sel, [near], { dur: "1" })
  carry(e, ev)
  replaceEvent(out, sel.path, ev)
  return { doc: out, sel: { path: sel.path } }
}

// ── Позначки на нотах ──────────────────────────────────────────────────────────

function patchEvent(doc: NotaDoc, sel: Selection, fn: (e: NoteEvent | RestEvent) => void): EditResult {
  const out = cloneDoc(doc)
  const e = eventAt(out, sel.path)
  if (!e) return { doc, sel }
  fn(e)
  return { doc: out, sel }
}

/** Ліга (однакові ноти): на виділеній ноті чи всьому акорді. */
export function toggleTie(doc: NotaDoc, sel: Selection): EditResult {
  const res = patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    const targets = e.n.map((_, k) => sel.note === undefined || sel.note === k)
    const allTied = e.n.every((t, k) => !targets[k] || t.endsWith("~"))
    e.n = e.n.map((t, k) => (!targets[k] ? t : allTied ? t.replace(/~$/, "") : t.endsWith("~") ? t : `${t}~`))
    // пунктир — властивість ліги: без ліги позначка не лишається
    if (e.tieDash && !e.n.some((t) => t.endsWith("~"))) delete e.tieDash
  })
  // Ліга з'єднує дві однакові ноти: якщо наступна нота голосу інша (чи її немає), ліга вела б «у нікуди» — не ставимо
  // й пояснюємо (ліга перед вольтою чи на повтор — дозволена, як і в danglingTies).
  if (res.doc !== doc) {
    const before = danglingTies(doc)
    if ([...danglingTies(res.doc)].some((k) => !before.has(k)))
      return { doc, sel, hint: "Ліга з'єднує дві однакові ноти, а наступна нота — інша: спершу поставте таку саму" }
  }
  return res
}

/**
 * Фразувальна ліга: "(" — почати тут, ")" — закінчити тут, повторно — прибрати. dashed — пунктирна (slDash:
 * розспів лише в частині куплетів), свій знак і свої пари.
 */
export function setSlur(doc: NotaDoc, sel: Selection, mark: "(" | ")", dashed = false): EditResult {
  const key = dashed ? "slDash" : "sl"
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    const cur = e[key]
    if (cur === mark) delete e[key]
    else if ((cur === "(" && mark === ")") || (cur === ")" && mark === "(")) e[key] = ")("
    else if (cur === ")(") e[key] = mark === "(" ? ")" : "("
    else e[key] = mark
  })
}

/** Ліга від виділеної ноти до наступної (одним натиском, як «S» у MuseScore); dashed — пунктирна. */
export function slurToNext(doc: NotaDoc, sel: Selection, dashed = false): EditResult {
  const ctx = measureContexts(doc)
  const next = nextPath(doc, sel.path, ctx)
  if (!next) return { doc, sel }
  const a = setSlur(doc, sel, "(", dashed)
  return { doc: setSlur(a.doc, { path: next }, ")", dashed).doc, sel }
}

/**
 * Прибрати фразувальну лігу, що починається на цій ноті (контекстне меню на лізі): і її початок, і пару — кінець далі
 * в тому самому голосі (так їх парує малювання, lib/nota/mei.ts: вкладені ліги — стосом). dashed — пунктирна.
 */
export function removeSlur(doc: NotaDoc, sel: Selection, dashed = false): EditResult {
  const key = dashed ? "slDash" : "sl"
  const start = eventAt(doc, sel.path)
  if (!start || !("n" in start) || (start[key] !== "(" && start[key] !== ")(")) return { doc, sel }
  const ctx = measureContexts(doc)
  let depth = 1
  let end: EventPath | null = null
  for (let p = nextPath(doc, sel.path, ctx); p; p = nextPath(doc, p, ctx)) {
    const e = eventAt(doc, p)
    const mark = e && "n" in e ? e[key] : undefined
    if (mark === ")" || mark === ")(") depth--
    if (depth === 0) {
      end = p
      break
    }
    if (mark === "(" || mark === ")(") depth++
  }
  let out = setSlur(doc, { path: sel.path }, "(", dashed).doc
  if (end) out = setSlur(out, { path: end }, ")", dashed).doc
  return { doc: out, sel }
}

export function toggleArticulation(doc: NotaDoc, sel: Selection, a: Articulation): EditResult {
  return patchEvent(doc, sel, (e) => {
    const list = new Set(e.art ?? [])
    if (list.has(a)) list.delete(a)
    else list.add(a)
    if (list.size) e.art = [...list]
    else delete e.art
  })
}

/** Позначки, з яких на ноті стоїть щонайбільше одна (вибір однієї прибирає решту групи). */
function setOneOf(doc: NotaDoc, sel: Selection, group: readonly Articulation[], a: Articulation | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    const list = new Set((e.art ?? []).filter((x) => !group.includes(x)))
    if (a) list.add(a)
    if (list.size) e.art = [...list]
    else delete e.art
  })
}

/** Удар по струнах (гітара): униз (⊓), угору (V) чи як вийде за долею (null). Це ті самі знаки, що смичок у скрипки. */
export function setStrum(doc: NotaDoc, sel: Selection, dir: "down" | "up" | null): EditResult {
  return setOneOf(doc, sel, ["downBow", "upBow"], dir === "down" ? "downBow" : dir === "up" ? "upBow" : null)
}

/**
 * Слайд без сусідньої ноти (гітара): в'їзд на ноту знизу чи згори, з'їзд з неї вгору чи вниз — у нотах це scoop, plop,
 * doit, fall (так їх і читає Guitar Pro). В'їзд і з'їзд — незалежні: на одній ноті може бути й те, й те.
 */
export function setSlideEdge(doc: NotaDoc, sel: Selection, edge: "in" | "out", kind: Articulation | null): EditResult {
  return setOneOf(doc, sel, edge === "in" ? ["scoop", "plop"] : ["doit", "falloff"], kind)
}

/** Тремоло: скільки рисок (1–4); та сама кількість ще раз — прибрати. */
export function setTremolo(doc: NotaDoc, sel: Selection, strokes: number): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (e.trem === strokes) delete e.trem
    else e.trem = Math.max(1, Math.min(4, strokes))
  })
}

/** Педаль на цій події: натиснути, відпустити, перебрати; те саме ще раз — прибрати. */
export function setPedal(doc: NotaDoc, sel: Selection, ped: "d" | "u" | "c"): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (e.ped === ped) delete e.ped
    else e.ped = ped
  })
}

/** Октавна лінія над нотою: 1 — 8va, −1 — 8vb, 2 — 15ma; те саме ще раз — прибрати. */
export function setOttava(doc: NotaDoc, sel: Selection, ott: number): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (e.ott === ott) delete e.ott
    else e.ott = ott
  })
}

/** Глісандо від цієї ноти до наступної. */
export function toggleGliss(doc: NotaDoc, sel: Selection): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (e.gl) delete e.gl
    else e.gl = true
  })
}

export function setDynamic(doc: NotaDoc, sel: Selection, dyn: string | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (dyn && e.dyn !== dyn) e.dyn = dyn
    else delete e.dyn
  })
}

/**
 * Вилка на події: "<" / ">" — початок, "!" — кінець; повторне натискання знімає. Початок і кінець на тій самій
 * події — вилка над однією нотою ("<!" / ">!"): «кінець» на події з початком додається до нього, удруге — знімається;
 * зміна напрямку лишає вилку над однією нотою.
 */
export function setHairpin(doc: NotaDoc, sel: Selection, hp: "<" | ">" | "!" | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    const cur = e.hp
    if (!hp) delete e.hp
    else if (hp === "!") {
      if (cur === "<" || cur === ">") e.hp = `${cur}!`
      else if (cur === "<!" || cur === ">!") e.hp = cur === "<!" ? "<" : ">"
      else if (cur === "!") delete e.hp
      else e.hp = "!"
    } else if (cur && cur[0] === hp) delete e.hp
    else e.hp = cur === "<!" || cur === ">!" ? `${hp}!` : hp
  })
}

export function setText(doc: NotaDoc, sel: Selection, txt: string): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (txt.trim()) e.txt = txt.trim()
    else delete e.txt
  })
}

export function setChordSymbol(doc: NotaDoc, sel: Selection, h: string): EditResult {
  return patchEvent(doc, sel, (e) => {
    // Акорд ставиться й над паузою: гармонія міняється, коли мелодія мовчить.
    if (h.trim()) e.h = h.trim()
    else delete e.h
  })
}

export function setEventTempo(doc: NotaDoc, sel: Selection, tempo: Tempo | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (tempo && (tempo.bpm || tempo.text)) e.tempo = tempo
    else delete e.tempo
  })
}

export function setStem(doc: NotaDoc, sel: Selection, stem: "up" | "down" | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (stem) e.stem = stem
    else delete e.stem
  })
}

export function setBeam(doc: NotaDoc, sel: Selection, bm: "start" | "mid" | "none" | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (bm) e.bm = bm
    else delete e.bm
  })
}

/**
 * l.v. (звук не глушиться до кінця такту), нота-підказка (не звучить) чи пунктирна ліга (tieDash: ліга від цієї ноти
 * — лише для частини куплетів; ставиться тільки на ноту з лігою) — увімкнути або прибрати.
 */
export function toggleNoteFlag(doc: NotaDoc, sel: Selection, flag: "lv" | "cue" | "tieDash"): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (flag === "tieDash" && !e.tieDash && !e.n.some((t) => t.endsWith("~"))) return
    if (e[flag]) delete e[flag]
    else e[flag] = true
  })
}

/** Середня (sostenuto) чи ліва (una corda) педаль: те саме ще раз — прибрати. */
export function setPedal2(doc: NotaDoc, sel: Selection, which: "sost" | "uc", v: "d" | "u"): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (e[which] === v) delete e[which]
    else e[which] = v
  })
}

/** Аплікатура: «1,3,5» — для нот акорду знизу вгору (порожньо — прибрати). */
export function setFingering(doc: NotaDoc, sel: Selection, text: string): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    const parts = text.split(/[,;\s]+/).map((x) => x.trim())
    if (!parts.some(Boolean)) {
      delete e.fing
      return
    }
    e.fing = e.n.map((_, k) => parts[k] || null)
  })
}

/** Вид фермати (null — звичайна). */
export function setFermataKind(doc: NotaDoc, sel: Selection, kind: FermataKind | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (kind) e.fermataKind = kind
    else delete e.fermataKind
  })
}

/** Знак над треллю (1 ♯, −1 ♭, 0 ♮; null — за тональністю). */
export function setTrillAlter(doc: NotaDoc, sel: Selection, alter: number | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (alter === null) delete e.trillAlter
    else e.trillAlter = alter
  })
}

// ── Гітара (п. 70) ──

/** Легато лівою рукою до наступної ноти голосу: вище — hammer-on (H), нижче — pull-off (P); повторно — прибрати. */
export function toggleHopo(doc: NotaDoc, sel: Selection): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (e.hopo) delete e.hopo
    else e.hopo = true
  })
}

/** Підтяжка струни: на скільки півтонів (null — без неї), з поверненням, підтягнута до удару. */
export function setBend(doc: NotaDoc, sel: Selection, amount: number | null, opts: { rel?: boolean; pre?: boolean } = {}): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    delete e.bendRel
    delete e.bendPre
    if (!amount) {
      delete e.bend
      return
    }
    e.bend = amount
    if (opts.rel) e.bendRel = true
    if (opts.pre) e.bendPre = true
  })
}

/**
 * Струна для висоти k акорду (1 — найтонша; null — вибере сама табулатура, lib/nota/guitar.ts). Лад
 * рахується з висоти, тож заданий раніше лад знімається.
 */
export function setString(doc: NotaDoc, sel: Selection, k: number, string: number | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e) || k < 0 || k >= e.n.length) return
    const arr = e.strNo ?? e.n.map(() => null)
    while (arr.length < e.n.length) arr.push(null)
    arr[k] = string
    if (arr.some((x) => x != null)) e.strNo = arr
    else delete e.strNo
    if (e.fret) {
      e.fret[k] = null
      if (!e.fret.some((x) => x != null)) delete e.fret
    }
  })
}

/**
 * Табулатура нотоносця (гітара, бас): tab — показати (під нотами чи, з only, замість них; строй, каподастр),
 * null — прибрати. Порожні поля не пишуться.
 */
export function setStaffTab(doc: NotaDoc, part: number, staff: number, tab: TabDef | null): NotaDoc {
  const out = cloneDoc(doc)
  const def = out.parts[part]?.staves[staff]
  if (!def) return doc
  if (!tab) {
    delete def.tab
    return out
  }
  const clean: TabDef = {}
  if (tab.tuning?.length) clean.tuning = tab.tuning
  if (tab.capo) clean.capo = tab.capo
  if (tab.only) clean.only = true
  if (tab.hidden) clean.hidden = true
  def.tab = clean
  return out
}

/** Форма голівки ноти (null — звичайна). */
export function setNoteHead(doc: NotaDoc, sel: Selection, head: NoteHead | null): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    if (head) e.head = head
    else delete e.head
    // Команда — для всього акорду: голівки окремих нот (з Guitar Pro, MusicXML) стираються.
    delete e.heads
  })
}

/** Форшлаг по колу: немає → короткий (акчакатура) → довгий (аподжатура) → немає. */
/**
 * Форшлаг, як у MuseScore: на звичайній ноті — короткий форшлаг тієї самої висоти перед нею (сама нота лишається,
 * такт не міняється; висоту форшлагу змінюють стрілками); на форшлагу — короткий → довгий → форшлаг прибирається.
 * Раніше нота сама ставала форшлагом і її частка такту зникала (такт коротшав), а знятий форшлаг такт переповнював.
 */
export function toggleGrace(doc: NotaDoc, sel: Selection): EditResult {
  const e = eventAt(doc, sel.path)
  if (!e || !("n" in e)) return { doc, sel }
  if (sel.path.t !== undefined) return { doc, sel, hint: "Форшлаг ставиться перед нотою поза тріоллю" }
  const out = cloneDoc(doc)
  const voice = voiceOf(out, sel.path)!
  const ev = voice[sel.path.i] as NoteEvent
  if (ev.grace === true) {
    ev.grace = "long"
    return { doc: out, sel }
  }
  if (ev.grace) {
    voice.splice(sel.path.i, 1)
    const p = { ...sel.path, i: Math.min(sel.path.i, voice.length - 1) }
    return { doc: out, sel: { path: p } }
  }
  const grace: NoteEvent = { d: "8", n: ev.n.map((t) => formatPitch({ ...parsePitch(t)!, tie: undefined })), grace: true }
  voice.splice(sel.path.i, 0, grace)
  return { doc: out, sel: { path: sel.path }, hint: "Перед нотою — форшлаг; його висоту змінюють стрілками" }
}

/** Тріоль (чи інша група) з виділеної події: [3, 2] — три замість двох. */
export function makeTuplet(doc: NotaDoc, sel: Selection, tup: [number, number] = [3, 2]): EditResult {
  const e = eventAt(doc, sel.path)
  if (!e || sel.path.t !== undefined) return { doc, sel }
  // Форшлаг часу такту не займає — тріоль із нього переповнила б такт.
  if ("n" in e && e.grace) return { doc, sel, hint: "Тріоль робиться зі звичайної ноти чи паузи, не з форшлагу" }
  const d = parseDur(e.d)
  if (!d || d.measure) return { doc, sel }
  // Тріоль восьмих на місці чверті: кожна нота — вдвічі коротша за подію.
  const total = durValue(d)
  const each = durOfValue(div(total, frac(tup[1])))
  if (!each) return { doc, sel }
  const out = cloneDoc(doc)
  const first: NoteEvent | RestEvent = "n" in e ? { ...(e as NoteEvent), d: formatDur(each) } : { d: formatDur(each), r: true }
  const group: TupletEvent = { tup, e: [first, ...Array.from({ length: tup[0] - 1 }, () => ({ d: formatDur(each), r: true }) as RestEvent)] }
  voiceOf(out, sel.path)![sel.path.i] = group
  return { doc: out, sel: { path: { ...sel.path, t: 0 } } }
}

/** Розібрати тріоль назад на паузи (ноти зникають — їх вводять наново). */
export function removeTuplet(doc: NotaDoc, sel: Selection): EditResult {
  if (sel.path.t === undefined) return { doc, sel }
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  const voice = voiceOf(out, sel.path)!
  const ss = slots(voice, ctx[sel.path.m].length)
  const s = ss[sel.path.i]
  voice.splice(sel.path.i, 1, ...restsFor(s.onset, add(s.onset, s.dur)))
  return { doc: out, sel: { path: { ...sel.path, t: undefined } } }
}

// ── Слова ──────────────────────────────────────────────────────────────────────

/** Склад куплету verse (0 — перший) на ноті. "" — прибрати. */
export function setSyllable(doc: NotaDoc, path: EventPath, verse: number, text: string): EditResult {
  const out = cloneDoc(doc)
  const e = eventAt(out, path)
  if (!e || !("n" in e)) return { doc, sel: { path } }
  const l = [...(e.l ?? [])]
  while (l.length <= verse) l.push(null)
  l[verse] = text.trim() ? text.trim() : null
  while (l.length && l[l.length - 1] == null) l.pop()
  if (l.length) e.l = l
  else delete e.l
  return { doc: out, sel: { path } }
}

/** Чи бере нота новий склад: не пауза, не форшлаг і не продовження ліги. */
function takesSyllable(prev: NoteEvent | RestEvent | undefined, e: NoteEvent | RestEvent): boolean {
  if (!("n" in e) || e.grace) return false
  if (prev && "n" in prev && prev.n.length) {
    const tied = prev.n.filter((t) => t.endsWith("~")).map((t) => t.replace(/[~!]/g, ""))
    if (tied.length && e.n.every((t) => tied.includes(t.replace(/[~!]/g, "")))) return false
  }
  return true
}

/**
 * Розставити текст куплету по нотах голосу, починаючи з path: слова
 * діляться на склади самі («Слава Богу» → Сла-ва Бо-гу), дефіс у слові
 * задає поділ вручну, «_» — розспів (нота без нового складу). Ноти під
 * лігою й форшлаги пропускаються. Повертає, скільки складів не вмістилось.
 */
export function fillLyrics(doc: NotaDoc, path: EventPath, verse: number, text: string, hyphenate = true): EditResult & { left: number } {
  const syl = lyricSyllables(text, hyphenate)
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  let p: EventPath | null = path
  let prev: NoteEvent | RestEvent | undefined
  let k = 0
  let lastWord: NoteEvent | null = null
  for (let guard = 0; p && k < syl.length && guard < 100000; guard++) {
    const e = eventAt(out, p)
    if (e && takesSyllable(prev, e)) {
      const note = e as NoteEvent
      const s = syl[k++]
      const l = [...(note.l ?? [])]
      while (l.length <= verse) l.push(null)
      if (s === "*") {
        l[verse] = null
      } else if (s === "_") {
        l[verse] = "_"
        // Попередній склад тягнеться лінією, якщо слово на ньому закінчилось.
        if (lastWord?.l?.[verse] && !/[-_]$/.test(lastWord.l[verse]!)) lastWord.l[verse] = `${lastWord.l[verse]}_`
      } else {
        l[verse] = s
        lastWord = note
      }
      while (l.length && l[l.length - 1] == null) l.pop()
      if (l.length) note.l = l
      else delete note.l
    }
    if (e) prev = e
    p = nextPath(out, p, ctx)
  }
  return { doc: out, sel: { path }, left: syl.length - k }
}

/** Прибрати слова куплету (verse) з усієї партитури або з одного нотоносця. */
export function clearLyrics(doc: NotaDoc, verse: number, staff?: number): NotaDoc {
  const out = cloneDoc(doc)
  for (const m of out.measures)
    m.s.forEach((sm, s) => {
      if (staff !== undefined && s !== staff) return
      for (const v of sm.v)
        for (const e of v.flatMap((x) => ("tup" in x ? x.e : [x]))) {
          if (!("n" in e) || !e.l) continue
          if (verse < e.l.length) e.l[verse] = null
          while (e.l.length && e.l[e.l.length - 1] == null) e.l.pop()
          if (!e.l.length) delete e.l
        }
    })
  return out
}

// ── Голоси ─────────────────────────────────────────────────────────────────────

/** Додати голос (другий, третій) у такт нотоносця — невидимою паузою, у яку вводять ноти. */
export function addVoice(doc: NotaDoc, m: number, s: number): EditResult {
  const out = cloneDoc(doc)
  const sm = out.measures[m]?.s[s]
  if (!sm || sm.v.length >= 4) return { doc, sel: null }
  sm.v.push([{ d: "m", r: true, hide: true }])
  return { doc: out, sel: { path: { m, s, v: sm.v.length - 1, i: 0 } } }
}

/**
 * Прибрати голос v (другий і далі) нотоносця s у такті m (чи в тактах m…mTo) разом із його нотами; перший голос —
 * сам нотоносець, його не прибирають. Кнопка «− голос» на панелі набору й «Прибрати голос N у цьому такті» в меню
 * правою кнопкою; раніше доданий не туди голос прибирала лише відміна (знайдено 25.11, урок «Два голоси»).
 */
export function removeVoice(doc: NotaDoc, m: number, s: number, v: number, mTo = m): EditResult {
  if (v === 0) return { doc, sel: null }
  const out = cloneDoc(doc)
  for (let k = m; k <= mTo; k++) {
    const sm = out.measures[k]?.s[s]
    if (sm && v < sm.v.length) sm.v.splice(v, 1)
  }
  return { doc: out, sel: { path: { m, s, v: 0, i: 0 } } }
}

// ── Такти ──────────────────────────────────────────────────────────────────────

export function insertMeasures(doc: NotaDoc, at: number, count = 1): NotaDoc {
  const out = cloneDoc(doc)
  const staves = staffCount(out)
  const twoVoices = out.measures[Math.min(at, out.measures.length - 1)]?.s.map((sm) => sm.v.length > 1) ?? []
  const fresh = Array.from({ length: count }, () => {
    const m = emptyMeasure(staves)
    m.s.forEach((sm, s) => {
      if (twoVoices[s]) sm.v.push([{ d: "m", r: true, hide: true }])
    })
    return m
  })
  // Вставка перед першим тактом: ключ, розмір і темп лишаються на початку партитури, а затакт стає звичайним
  // тактом — його ноти лишаються в кінці такту, спереду паузи (раніше позначку просто знімали, і такт коротшав).
  if (at === 0 && out.measures[0]) {
    const f = out.measures[0]
    const head = fresh[0]
    for (const k of ["key", "mode", "time", "tempo"] as const) {
      if (f[k] !== undefined) {
        ;(head as Record<string, unknown>)[k] = f[k]
      }
    }
    if (f.pickup) {
      const ctx = measureContexts(out)
      const full = measureLength(ctx[0].time)
      const len = ctx[0].length
      if (cmp(len, full) < 0)
        for (const sm of f.s)
          sm.v = sm.v.map((v, vi) => (wholeRest(v) ? v : [...restsFor(ZERO, sub(full, len), vi > 0), ...v]))
      delete f.pickup
    }
  }
  out.measures.splice(at, 0, ...fresh)
  return out
}

export function deleteMeasures(doc: NotaDoc, from: number, to: number): NotaDoc {
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  if (to - from + 1 >= out.measures.length) {
    // Порожня партитура — лишаємо один порожній такт.
    const m = emptyMeasure(staffCount(out))
    m.key = ctx[0].key
    m.mode = ctx[0].mode
    m.time = ctx[0].timeText
    out.measures = [m]
    return out
  }
  const after = out.measures[to + 1]
  if (after) {
    // Що діяло після видалених тактів — має діяти й далі: після видалення перед «after» стоїть такт from − 1, тож
    // порівнюється з ним (раніше — з першим видаленим: зміна розміру в ньому губилась, і такти далі
    // опинялись у чужому розмірі — переповнені чи закороткі).
    const c = ctx[to + 1]
    const before = from > 0 ? ctx[from - 1] : null
    if (after.key === undefined && before && (before.key !== c.key || before.mode !== c.mode)) {
      after.key = c.key
      after.mode = c.mode
    }
    if (after.time === undefined && before && before.timeText !== c.timeText) after.time = c.timeText
    if (from === 0) {
      after.key ??= c.key
      after.mode ??= c.mode
      after.time ??= c.timeText
      const t = out.measures[0].tempo
      if (t && !after.tempo) after.tempo = t
    }
  }
  out.measures.splice(from, to - from + 1)
  return out
}

/** Очистити такти (усе на паузи), не видаляючи їх. */
export function clearMeasures(doc: NotaDoc, from: number, to: number, staff?: number): NotaDoc {
  const out = cloneDoc(doc)
  for (let m = from; m <= to; m++) {
    out.measures[m].s.forEach((sm, s) => {
      if (staff !== undefined && s !== staff) return
      sm.v = sm.v.map((_, v) => [{ d: "m", r: true, ...(v > 0 ? { hide: true } : {}) } as RestEvent])
    })
  }
  return out
}

/** Змінити тональність з такту m (висоти нот не змінюються — лише ключові знаки). */
export function setKey(doc: NotaDoc, m: number, key: number, mode: Mode = "major"): NotaDoc {
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  out.measures[m].key = key
  out.measures[m].mode = mode
  // Якщо така сама тональність уже діяла — позначка зайва.
  if (m > 0 && ctx[m - 1].key === key && ctx[m - 1].mode === mode) {
    delete out.measures[m].key
    delete out.measures[m].mode
  }
  return out
}

export function setClef(doc: NotaDoc, m: number, staff: number, clef: Clef): NotaDoc {
  const out = cloneDoc(doc)
  if (m === 0) {
    let s = staff
    for (const part of out.parts) {
      if (s < part.staves.length) {
        part.staves[s].clef = clef
        break
      }
      s -= part.staves.length
    }
    delete out.measures[0].s[staff].clef
  } else out.measures[m].s[staff].clef = clef
  return out
}

/**
 * Змінити розмір з такту m. Ноти не губляться: усе від такту m і далі
 * (до наступної зміни розміру) переставляється по нових тактах — ноти,
 * що перетинають риску, діляться й зв'язуються лігою.
 */
export function setTime(doc: NotaDoc, m: number, time: string): NotaDoc {
  const out = cloneDoc(doc)
  const before = measureContexts(out)
  out.measures[m].time = time
  return rebar(out, m, before)
}

/** Затакт: перший такт неповний (довжина — скільки в ньому нот). */
export function setPickup(doc: NotaDoc, on: boolean, length?: string): NotaDoc {
  const out = cloneDoc(doc)
  if (!on) {
    const before = measureContexts(out)
    delete out.measures[0].pickup
    return rebar(out, 0, before)
  }
  const d = length ? parseDur(length) : null
  if (!d) {
    out.measures[0].pickup = true
    return out
  }
  // Затакт заданої довжини: перший такт стає коротким, решта нот зсувається.
  const ctx = measureContexts(out)
  const len = durValue(d)
  const full = measureLength(ctx[0].time)
  if (cmp(len, full) >= 0) return out
  out.measures.unshift(emptyMeasure(staffCount(out)))
  const first = out.measures[0]
  const old = out.measures[1]
  for (const k of ["key", "mode", "time", "tempo"] as const) {
    if (old[k] !== undefined) {
      ;(first as Record<string, unknown>)[k] = old[k]
      delete (old as Record<string, unknown>)[k]
    }
  }
  first.pickup = true
  first.s = first.s.map(() => ({ v: [restsFor(ZERO, len) as NotaEvent[]] }))
  return out
}

export function setBarline(doc: NotaDoc, m: number, bar: Barline | null): NotaDoc {
  const out = cloneDoc(doc)
  if (bar && bar !== "single") out.measures[m].bar = bar
  else delete out.measures[m].bar
  return out
}

export function toggleRepeatStart(doc: NotaDoc, m: number): NotaDoc {
  const out = cloneDoc(doc)
  if (out.measures[m].repStart) delete out.measures[m].repStart
  else out.measures[m].repStart = true
  return out
}

export function toggleRepeatEnd(doc: NotaDoc, m: number, times = 2): NotaDoc {
  const out = cloneDoc(doc)
  if (out.measures[m].repEnd) delete out.measures[m].repEnd
  else out.measures[m].repEnd = times
  return out
}

/** Вольта на тактах [from, to]: numbers — на яких проходах (null — прибрати). */
export function setEnding(doc: NotaDoc, from: number, to: number, numbers: number[] | null): NotaDoc {
  const out = cloneDoc(doc)
  for (let m = from; m <= to; m++) {
    if (numbers?.length) out.measures[m].ending = [...numbers]
    else delete out.measures[m].ending
  }
  return out
}

/**
 * Мітка переходу (п. 67, docs/nota/ЗНАКИ.md): сеньо чи кода — на початку такту, Fine чи «To Coda» —
 * наприкінці. Увімкнути або прибрати.
 */
export function toggleNavMark(doc: NotaDoc, m: number, mark: "segno" | "coda" | "fine" | "toCoda"): NotaDoc {
  const out = cloneDoc(doc)
  const measure = out.measures[m]
  if (measure[mark]) delete measure[mark]
  else measure[mark] = true
  return out
}

/** Перехід наприкінці такту: D.C./D.S. (null — прибрати); rep — після нього репризи знову (con rep.). */
export function setJump(doc: NotaDoc, m: number, jump: Jump | null, rep = false): NotaDoc {
  const out = cloneDoc(doc)
  const measure = out.measures[m]
  if (jump) measure.jump = jump
  else delete measure.jump
  if (jump && rep) measure.jumpRep = true
  else delete measure.jumpRep
  return out
}

/**
 * Повтор такту (%): такт звучить як попередній, власних нот немає. Увімкнути — ноти такту
 * прибираються (паузи на весь такт); вимкнути — у такт копіюються ноти попереднього (без слів),
 * щоб було що правити.
 */
export function toggleMeasureRepeat(doc: NotaDoc, m: number): NotaDoc {
  if (m <= 0) return doc
  const out = cloneDoc(doc)
  const measure = out.measures[m]
  if (measure.mrpt) {
    delete measure.mrpt
    const prev = out.measures[m - 1]
    measure.s = measure.s.map((sm, s) => ({
      ...(sm.clef ? { clef: sm.clef } : {}),
      v: JSON.parse(JSON.stringify(prev.s[s]?.v ?? [[{ d: "m", r: true }]], (k, v) => (k === "l" ? undefined : v))),
    }))
  } else {
    measure.mrpt = 1
    measure.s = measure.s.map((sm) => ({ ...(sm.clef ? { clef: sm.clef } : {}), v: [[{ d: "m", r: true }]] }))
  }
  return out
}

export function toggleBreak(doc: NotaDoc, m: number, kind: "line" | "page" | "section" = "line"): NotaDoc {
  const out = cloneDoc(doc)
  if (out.measures[m].brk === kind) delete out.measures[m].brk
  else out.measures[m].brk = kind
  return out
}

/** Репетиційна позначка (у рамці): порожньо — прибрати. */
export function setRehearsal(doc: NotaDoc, m: number, text: string): NotaDoc {
  const out = cloneDoc(doc)
  if (text.trim()) out.measures[m].reh = text.trim()
  else delete out.measures[m].reh
  return out
}

/** Цифровка (генерал-бас) під нотою: «6 4», «#6»; порожньо — прибрати. */
export function setFiguredBass(doc: NotaDoc, sel: Selection, text: string): EditResult {
  return patchEvent(doc, sel, (e) => {
    if (!("n" in e)) return
    const t = text.trim().replace(/\s+/g, " ")
    if (t) e.fb = t
    else delete e.fb
  })
}

export function setMeasureText(doc: NotaDoc, m: number, text: string): NotaDoc {
  const out = cloneDoc(doc)
  if (text.trim()) out.measures[m].text = text.trim()
  else {
    delete out.measures[m].text
    delete out.measures[m].textAt
  }
  return out
}

export function setMeasureTempo(doc: NotaDoc, m: number, tempo: Tempo | null): NotaDoc {
  const out = cloneDoc(doc)
  if (tempo && (tempo.bpm || tempo.text)) out.measures[m].tempo = tempo
  else delete out.measures[m].tempo
  return out
}

// ── Перестановка по тактах ─────────────────────────────────────────────────────

/** Подія потоку; gap — паузи без позначок (при розстановці їх пишемо наново, вирівняно). */
type Piece = { ev: NoteEvent | RestEvent | TupletEvent; dur: Frac; gap?: boolean; hide?: boolean }

const PLAIN_REST_KEYS = new Set(["d", "r", "hide"])

function isPlainRest(ev: NotaEvent): ev is RestEvent {
  return "r" in ev && Object.keys(ev).every((k) => PLAIN_REST_KEYS.has(k))
}

/** Продовження ліги: ті самі висоти, без слів і позначок. */
function isTieContinuation(prev: Piece | undefined, ev: NotaEvent): boolean {
  if (!prev || "tup" in prev.ev || !("n" in prev.ev) || "tup" in ev || !("n" in ev)) return false
  if (!prev.ev.n.every((t) => t.endsWith("~"))) return false
  const a = prev.ev.n.map((t) => t.replace(/[~!]/g, "")).join(",")
  const b = ev.n.map((t) => t.replace(/[~!]/g, "")).join(",")
  if (a !== b) return false
  return Object.keys(ev).every((k) => k === "d" || k === "n" || k === "stem" || k === "bm" || (k === "sl" && ev.sl === ")") || (k === "art" && ev.art?.every((x) => x === "fermata")))
}

/**
 * Переставити ноти по тактах із такту from до наступної зміни розміру
 * (чи до кінця): потрібно після зміни розміру, затакту, а ще — після
 * розпізнавання, коли розмір прочитано неправильно. Ноти, поділені
 * старою рискою під лігою, знову зливаються в одну, паузи пишуться наново.
 * @param before — контексти тактів до зміни (якщо змінено розмір).
 */
export function rebar(doc: NotaDoc, from: number, before?: MeasureContext[]): NotaDoc {
  const out = doc
  const ctx = before ?? measureContexts(out)
  const now = measureContexts(out)
  let to = out.measures.length
  for (let m = from + 1; m < out.measures.length; m++)
    if (out.measures[m].time) {
      to = m
      break
    }
  const staves = staffCount(out)
  const len = measureLength(now[from].time)
  // Потоки подій: нотоносець → голос → події з тривалостями.
  const streams: Piece[][][] = Array.from({ length: staves }, () => [])
  const oldMeasures = out.measures.slice(from, to)
  let totalLen: Frac = ZERO
  const pushGap = (stream: Piece[], dur: Frac, hide: boolean) => {
    const last = stream[stream.length - 1]
    if (last?.gap && !!last.hide === hide) last.dur = add(last.dur, dur)
    else stream.push({ ev: { d: "4", r: true }, dur, gap: true, hide })
  }
  oldMeasures.forEach((om, k) => {
    const mc = ctx[from + k]
    om.s.forEach((sm, s) => {
      sm.v.forEach((voice, v) => {
        const stream = (streams[s][v] ??= [])
        // Голос, якого не було в попередніх тактах, — заповнюємо невидимою паузою.
        const have = stream.reduce((n, x) => add(n, x.dur), ZERO)
        if (cmp(have, totalLen) < 0) pushGap(stream, sub(totalLen, have), true)
        let chain = true // ще йде ланцюжок ліги, що перетнув стару риску
        slots(voice, mc.length).forEach((sl, idx) => {
          const ev = sl.item
          if (!("tup" in ev) && isPlainRest(ev)) {
            pushGap(stream, sl.dur, !!ev.hide)
            chain = false
            return
          }
          const prev = stream[stream.length - 1]
          if ((idx === 0 || chain) && k > 0 && isTieContinuation(prev, ev)) {
            const merged = add(prev.dur, sl.dur)
            const d = durOfValue(merged)
            const note = ev as NoteEvent
            if (d) {
              const p = prev.ev as NoteEvent
              p.d = formatDur(d)
              p.n = note.n.map((t) => t.replace(/!/g, ""))
              if (note.sl === ")") p.sl = p.sl === "(" ? undefined : p.sl === ")(" ? ")" : ")"
              if (p.sl === undefined) delete p.sl
              if (note.art) p.art = [...new Set([...(p.art ?? []), ...note.art])]
              prev.dur = merged
              chain = true
              return
            }
          }
          chain = false
          stream.push({ ev: JSON.parse(JSON.stringify(ev)), dur: sl.dur })
        })
      })
    })
    totalLen = add(totalLen, mc.length)
  })
  // Скільки нових тактів: затакт (якщо є) — першим, далі повні.
  const pickup = from === 0 && out.measures[0].pickup ? ctx[0].length : null
  const lengths: Frac[] = []
  let left = totalLen
  if (pickup && cmp(pickup, ZERO) > 0 && cmp(pickup, len) < 0) {
    lengths.push(pickup)
    left = sub(left, pickup)
  }
  while (cmp(left, ZERO) > 0) {
    lengths.push(len)
    left = cmp(left, len) >= 0 ? sub(left, len) : ZERO
  }
  if (!lengths.length) lengths.push(len)

  const fresh: NotaMeasure[] = lengths.map((_, k) => {
    const old = oldMeasures[k]
    const m: NotaMeasure = { s: [] }
    if (old) {
      for (const key of ["key", "mode", "tempo", "text", "repStart", "brk"] as const) if (old[key] !== undefined) (m as Record<string, unknown>)[key] = old[key]
    }
    return m
  })
  const lastOld = oldMeasures[oldMeasures.length - 1]
  const lastNew = fresh[fresh.length - 1]
  for (const key of ["bar", "repEnd"] as const) if (lastOld?.[key] !== undefined) (lastNew as Record<string, unknown>)[key] = lastOld[key]
  if (oldMeasures[0]?.time) fresh[0].time = oldMeasures[0].time
  if (pickup && lengths.length && cmp(lengths[0], len) < 0) fresh[0].pickup = true
  for (let s = 0; s < staves; s++) {
    for (const m of fresh) m.s[s] = { v: [] }
    const firstClef = oldMeasures[0]?.s[s]?.clef
    if (firstClef) fresh[0].s[s].clef = firstClef
    streams[s].forEach((stream, v) => {
      const queue = [...stream]
      fresh.forEach((m, k) => {
        const mlen = lengths[k]
        const voice: NotaEvent[] = []
        let pos: Frac = ZERO
        while (queue.length && cmp(pos, mlen) < 0) {
          const x = queue[0]
          const room = sub(mlen, pos)
          const take = cmp(x.dur, room) <= 0 ? x.dur : room
          if (x.gap) {
            voice.push(...restsFor(pos, add(pos, take), x.hide))
            pos = add(pos, take)
            if (cmp(take, x.dur) === 0) queue.shift()
            else queue[0] = { ...x, dur: sub(x.dur, take) }
            continue
          }
          if (cmp(x.dur, room) <= 0) {
            voice.push(x.ev)
            pos = add(pos, x.dur)
            queue.shift()
            continue
          }
          if ("tup" in x.ev) {
            // Тріоль через риску не ділимо: переносимо в наступний такт.
            break
          }
          // Ділимо подію на риску: нота — під лігою, пауза — просто дві паузи.
          const ev = x.ev
          const head = durOfValue(room) ? [durOfValue(room)!] : alignedDurations(pos, mlen)
          head.forEach((d, i) => voice.push(pieceOf(ev, d, true, i === 0)))
          const tail = sub(x.dur, room)
          const tailDur = durOfValue(tail)
          const parts = (tailDur ? [tailDur] : alignedDurations(ZERO, tail)).map((d, i, arr) => ({
            ev: pieceOf(ev, d, i < arr.length - 1, false, i === arr.length - 1),
            dur: durValue(d),
          }))
          queue.splice(0, 1, ...parts)
          pos = mlen
        }
        if (cmp(pos, mlen) < 0) voice.push(...restsFor(pos, mlen, v > 0))
        m.s[s].v[v] = tidyVoice(voice, mlen)
      })
    })
  }
  // Голоси, що лишились лише з невидимих пауз, — прибираємо.
  for (const m of fresh)
    for (const sm of m.s) {
      sm.v = sm.v.filter((voice, v) => v === 0 || !voice.every((e) => "r" in e && e.hide))
      if (!sm.v.length) sm.v = [[{ d: "m", r: true }]]
    }
  out.measures.splice(from, to - from, ...fresh)
  return out
}

/** Шматок поділеної на риску події: перший несе слова й позначки, решта — лише висоту під лігою. */
function pieceOf(ev: NoteEvent | RestEvent, d: Dur, tieOut: boolean, first: boolean, last = false): NoteEvent | RestEvent {
  if ("r" in ev) {
    const r: RestEvent = { d: formatDur(d), r: true }
    if (ev.hide) r.hide = true
    if (first) for (const k of ["dyn", "txt", "tempo"] as const) if (ev[k] !== undefined) (r as Record<string, unknown>)[k] = ev[k]
    return r
  }
  const n: NoteEvent = {
    d: formatDur(d),
    n: ev.n.map((t) => {
      const p = parsePitch(t)
      if (!p) return t
      return formatPitch({ ...p, tie: tieOut || (last && p.tie) || undefined, force: first ? p.force : undefined })
    }),
  }
  if (first) {
    for (const k of ["l", "h", "dyn", "txt", "tempo", "hp", "stem"] as const) if (ev[k] !== undefined) (n as Record<string, unknown>)[k] = ev[k]
    if (ev.sl === "(" || ev.sl === ")(") n.sl = ev.sl === ")(" ? ")(" : "("
    const art = ev.art?.filter((a) => a !== "fermata")
    if (art?.length) n.art = art
  }
  if (last) {
    if (ev.sl === ")") n.sl = ")"
    if (ev.art?.includes("fermata")) n.art = [...(n.art ?? []), "fermata"]
  }
  return n
}

// ── Копіювання й вставка ───────────────────────────────────────────────────────

export type Clip =
  | { kind: "events"; events: { ev: NoteEvent | RestEvent; dur: string }[] }
  | { kind: "measures"; measures: NotaMeasure[] }

/** Скопіювати події голосу від a до b включно (в одному голосі, можна через такти). */
export function copyEvents(doc: NotaDoc, a: EventPath, b: EventPath): Clip {
  const ctx = measureContexts(doc)
  const events: { ev: NoteEvent | RestEvent; dur: string }[] = []
  let p: EventPath | null = a
  for (let guard = 0; p && guard < 10000; guard++) {
    const e = eventAt(doc, p)
    if (e) {
      const d = parseDur(e.d)
      const dur = d?.measure ? formatDur(durOfValue(ctx[p.m].length) ?? { base: 1, dots: 0 }) : e.d
      events.push({ ev: JSON.parse(JSON.stringify(e)), dur })
    }
    if (p.m === b.m && p.i === b.i && (p.t ?? -1) === (b.t ?? -1)) break
    p = nextPath(doc, p, ctx)
  }
  return { kind: "events", events }
}

export function copyMeasures(doc: NotaDoc, from: number, to: number): Clip {
  return { kind: "measures", measures: cloneDoc(doc.measures.slice(from, to + 1)) }
}

/** Вставити скопійоване з курсору (події — поверх, такти — замість тактів із курсору). */
export function paste(doc: NotaDoc, sel: Selection, clip: Clip): EditResult {
  if (clip.kind === "measures") {
    const out = cloneDoc(doc)
    const staves = staffCount(out)
    clip.measures.forEach((cm, k) => {
      const m = sel.path.m + k
      while (out.measures.length <= m) out.measures.push(emptyMeasure(staves))
      const target = out.measures[m]
      target.s = target.s.map((sm, s) => (cm.s[s] ? JSON.parse(JSON.stringify(cm.s[s])) : sm))
      // Розмір, ключ і т. п. не переносимо — лише ноти.
    })
    return { doc: rebarIfNeeded(out, sel.path.m), sel: { path: { ...sel.path, i: 0, t: undefined } } }
  }
  let cur: EditResult = { doc, sel }
  for (const x of clip.events) {
    if (!cur.sel) break
    const pitches = "n" in x.ev ? x.ev.n.map((t) => parsePitch(t)!).filter(Boolean) : []
    const start = cur.sel
    cur = enter(cur.doc, { path: start.path }, pitches, { dur: x.dur, rest: "r" in x.ev })
    // Позначки й слова з копії.
    const e = eventAt(cur.doc, start.path)
    if (e) {
      for (const k of ["dyn", "txt", "art", "hp", "l", "h", "sl", "tempo"] as const) {
        const v = (x.ev as Record<string, unknown>)[k]
        if (v !== undefined && !("r" in e && (k === "l" || k === "h" || k === "sl"))) (e as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(v))
      }
    }
  }
  return cur
}

/** Якщо вставлені такти не вкладаються в розмір — переставити. */
function rebarIfNeeded(doc: NotaDoc, from: number): NotaDoc {
  const ctx = measureContexts(doc)
  const bad = doc.measures.some((m, k) =>
    m.s.some((sm) => sm.v.some((v) => cmp(slots(v, ctx[k].length).reduce((n, x) => add(n, x.dur), ZERO), ctx[k].length) !== 0)),
  )
  if (!bad) return doc
  let start = from
  while (start > 0 && !doc.measures[start].time) start--
  return rebar(doc, start)
}

// ── Партії ─────────────────────────────────────────────────────────────────────

/**
 * Змінити партію. Новий інструмент — з явним «Як звучить»: було типове для старого
 * інструмента (чи не задано) — стає типовим для нового (партія з віолончелі на контрабас
 * звучить октавою нижче запису, як і раніше); задане інакше (ноти з MIDI, вибір людини) —
 * лишається.
 */
export function setPart(doc: NotaDoc, part: number, patch: Partial<Omit<NotaPart, "staves" | "id">>): NotaDoc {
  const out = cloneDoc(doc)
  const p = out.parts[part]
  const was = { program: p.program, sounds: p.sounds }
  Object.assign(p, patch)
  // Строй транспонуючого інструмента: 0 — як записано, поля не лишаємо.
  if (patch.transpose !== undefined && !patch.transpose) delete p.transpose
  // Інструмент вибрала людина — автоматичний вибір за змістом його більше не міняє.
  if (patch.program !== undefined) p.auto = false
  // «Як звучить», обране людиною, — навмисне: лишається при зміні інструмента.
  if (patch.sounds !== undefined) p.soundsSet = true
  else if (patch.program !== undefined && !p.kit) {
    // Навмисне — обране людиною чи нетипове для колишнього інструмента (з файлу) — лишається
    // й далі вже позначене: без позначки перехід 43 → 42 → 43 губив «звучить як записано»
    // контрабаса (для віолончелі 0 — типове, і на поверненні ставало −1).
    const deliberate = p.soundsSet || p.concert || (was.sounds !== undefined && was.sounds !== defaultSounds(was.program ?? 0))
    if (deliberate) {
      p.sounds = was.sounds ?? 0
      if (!p.concert) p.soundsSet = true
    } else p.sounds = defaultSounds(p.program ?? 0)
  }
  return out
}

/**
 * Партія стає ударною установкою (kit — програма набору: 0 звичайна, 32 джазова…) або знову звичайним
 * інструментом (kit = null, program — який). Потрібно, бо ударні обирають там само, де й решту інструментів, —
 * у переліку (власник 03.10: «досі немає ударних інструментів»), а не лише окремою кнопкою «+ ударні».
 * Ноти лишаються на своїх місцях: в ударній партії місце на нотоносці означає інструмент.
 */
export function setPartKit(doc: NotaDoc, part: number, kit: number | null, program = 0): NotaDoc {
  const out = cloneDoc(doc)
  const p = out.parts[part]
  if (!p) return doc
  // Назва партії — від інструмента (чи порожня) — іде за ним; власну назву людини не чіпаємо.
  const named = !p.name?.trim() || p.name === (p.kit ? "Ударні" : instrumentLabel(p.program ?? 0))
  if (kit != null) {
    p.kit = true
    p.program = kit
    p.auto = false
    delete p.sounds
    delete p.soundsSet
    delete p.concert
    delete p.transpose
    p.staves = p.staves.map((st) => {
      const { tab: _tab, ...rest } = st
      return { ...rest, clef: "perc" as const }
    })
    if (named) {
      p.name = "Ударні"
      p.abbr = "Уд."
    }
    return out
  }
  delete p.kit
  if (named) {
    p.name = instrumentLabel(program)
    p.abbr = ""
  }
  p.program = program
  p.auto = false
  p.sounds = defaultSounds(program)
  p.staves = p.staves.map((st) => ({ ...st, clef: clefForProgram(program) }))
  return out
}

/** Додати партію (в кінець): нотоносці з паузами в усіх тактах; «Як звучить» — явно (withSounds). */
export function addPart(doc: NotaDoc, part: Omit<NotaPart, "id">): NotaDoc {
  const out = cloneDoc(doc)
  const id = `P${out.parts.length + 1}${Date.now() % 1000}`
  out.parts.push({ ...withSounds(part), id })
  for (const m of out.measures) for (let k = 0; k < part.staves.length; k++) m.s.push({ v: [[{ d: "m", r: true }]] })
  return out
}

export function removePart(doc: NotaDoc, part: number): NotaDoc {
  if (doc.parts.length <= 1) return doc
  const out = cloneDoc(doc)
  let first = 0
  for (let p = 0; p < part; p++) first += out.parts[p].staves.length
  const n = out.parts[part].staves.length
  out.parts.splice(part, 1)
  for (const m of out.measures) m.s.splice(first, n)
  return out
}

/** Поміняти партії місцями (вгору/вниз). */
export function movePart(doc: NotaDoc, part: number, delta: number): NotaDoc {
  const to = part + delta
  if (to < 0 || to >= doc.parts.length) return doc
  const out = cloneDoc(doc)
  const starts: number[] = []
  let s = 0
  for (const p of out.parts) {
    starts.push(s)
    s += p.staves.length
  }
  const order = out.parts.map((_, i) => i)
  ;[order[part], order[to]] = [order[to], order[part]]
  const newParts = order.map((i) => out.parts[i])
  for (const m of out.measures) {
    const staves = order.flatMap((i) => m.s.slice(starts[i], starts[i] + out.parts[i].staves.length))
    m.s = staves
  }
  out.parts = newParts
  return out
}

export function setMeta(doc: NotaDoc, patch: Partial<NotaDoc["meta"]>): NotaDoc {
  const out = cloneDoc(doc)
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === "") delete (out.meta as Record<string, unknown>)[k]
    else (out.meta as Record<string, unknown>)[k] = v
  }
  if (!out.meta.title) out.meta.title = "Без назви"
  return out
}

// ── Перевірка ──────────────────────────────────────────────────────────────────

export type Problem = { m: number; s: number; v: number; text: string }

/** Такти, де голос довший чи коротший за розмір, — для підсвічування. */
export function checkMeasures(doc: NotaDoc): Problem[] {
  const ctx = measureContexts(doc)
  const out: Problem[] = []
  doc.measures.forEach((m, k) => {
    m.s.forEach((sm, s) =>
      sm.v.forEach((v, vi) => {
        const total = slots(v, ctx[k].length).reduce((n, x) => add(n, x.dur), ZERO)
        const c = cmp(total, ctx[k].length)
        if (c !== 0) out.push({ m: k, s, v: vi, text: c > 0 ? "задовгий" : "закороткий" })
      }),
    )
  })
  return out
}

/** Доповнити паузами закороткі й обрізати задовгі такти (після розпізнавання). */
export function fixMeasureLengths(doc: NotaDoc): NotaDoc {
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  out.measures.forEach((m, k) => {
    const len = ctx[k].length
    m.s.forEach((sm) => {
      sm.v = sm.v.map((v, vi) => {
        const ss = slots(v, len)
        const total = ss.reduce((n, x) => add(n, x.dur), ZERO)
        if (cmp(total, len) < 0) return [...v, ...restsFor(total, len, vi > 0)]
        if (cmp(total, len) > 0) {
          const keep: NotaEvent[] = []
          for (const x of ss) {
            if (cmp(add(x.onset, x.dur), len) <= 0) keep.push(x.item)
            else {
              if (cmp(x.onset, len) < 0 && !("tup" in x.item)) {
                const d = durOfValue(sub(len, x.onset))
                if (d) keep.push({ ...x.item, d: formatDur(d) } as NotaEvent)
                else keep.push(...restsFor(x.onset, len, vi > 0))
              }
              break
            }
          }
          return keep
        }
        return v
      })
    })
  })
  return out
}

// ── Відміна й повтор ───────────────────────────────────────────────────────────

export type History = {
  past: { doc: NotaDoc; sel: Selection | null }[]
  present: { doc: NotaDoc; sel: Selection | null }
  future: { doc: NotaDoc; sel: Selection | null }[]
}

const HISTORY_LIMIT = 300

export function historyOf(doc: NotaDoc, sel: Selection | null = null): History {
  return { past: [], present: { doc, sel }, future: [] }
}

/** Записати нову версію (якщо партитура справді змінилась). */
/**
 * Виділення, що вказує на наявну подію. Правка тактів (розмір, затакт, очищення, видалення) могла забрати подію,
 * на яку вказувало виділення, — тоді воно переходить на найближчу: ту саму позицію в голосі, інакше перший голос,
 * інакше останній такт. Інакше клавіші діяли б «у порожнечу».
 */
export function validSelection(doc: NotaDoc, sel: Selection | null): Selection | null {
  if (!sel || sel.after || !doc.measures.length) return sel
  const p = sel.path
  if (eventAt(doc, p)) {
    if (sel.note === undefined) return sel
    const e = eventAt(doc, p)!
    return "n" in e && sel.note < e.n.length ? sel : { ...sel, note: undefined }
  }
  const m = Math.min(Math.max(p.m, 0), doc.measures.length - 1)
  const ss = doc.measures[m].s
  const s = Math.min(Math.max(p.s, 0), ss.length - 1)
  const vs = ss[s]?.v ?? []
  const v = p.v < vs.length ? p.v : 0
  const evs = vs[v] ?? []
  if (!evs.length) return { ...sel, path: { m, s, v: 0, i: 0 }, note: undefined }
  const i = Math.min(Math.max(p.i, 0), evs.length - 1)
  const e = evs[i]
  const path: EventPath = "tup" in e ? { m, s, v, i, t: Math.min(p.t ?? 0, e.e.length - 1) } : { m, s, v, i }
  return { ...sel, path, note: undefined }
}

export function commit(h: History, next: EditResult): History {
  const sel = validSelection(next.doc, next.sel)
  if (next.doc === h.present.doc) return { ...h, present: { doc: h.present.doc, sel } }
  // Ліга, якій правка забрала продовження (нота видалена, перезаписана, в іншому розмірі), — знімається, як у
  // MuseScore; ліги, що «висіли» й до правки, не чіпаємо.
  const before = danglingTies(h.present.doc)
  const fresh = new Set([...danglingTies(next.doc)].filter((k) => !before.has(k)))
  if (fresh.size) next = { ...next, doc: dropTies(next.doc, fresh) }
  const past = [...h.past, h.present]
  if (past.length > HISTORY_LIMIT) past.shift()
  return { past, present: { doc: next.doc, sel }, future: [] }
}

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1]
  if (!prev) return h
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] }
}

export function redo(h: History): History {
  const next = h.future[0]
  if (!next) return h
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1) }
}

/** Розмір як текст: для підказок і перевірок. */
export function timeOf(doc: NotaDoc, m: number): string {
  return measureContexts(doc)[m]?.timeText ?? "4/4"
}

