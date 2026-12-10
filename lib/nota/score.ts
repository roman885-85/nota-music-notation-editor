/**
 * Обхід партитури Nota: які розмір, тональність і ключі діють у кожному
 * такті, де починається кожна подія, як її знайти за адресою. Цим
 * користуються і малювання, і звук, і редактор.
 */

import {
  type Frac,
  type TimeSig,
  frac,
  add,
  mul,
  cmp,
  ZERO,
  parseDur,
  parseTime,
  durValue,
  measureLength,
  parsePitch,
  midiOf,
} from "./music"
import type { Clef, NotaDoc, NotaEvent, NoteEvent, RestEvent, TupletEvent } from "./types"

export type MeasureContext = {
  index: number
  time: TimeSig
  timeText: string
  key: number
  mode: "major" | "minor"
  /** Ключ кожного нотоносця на початку такту. */
  clefs: Clef[]
  /** Довжина такту в цілих нотах (для затакту — скільки в ньому нот). */
  length: Frac
  /** Від початку партитури. */
  start: Frac
  /** Номер такту для людей: затакт — 0, далі 1, 2… */
  number: number
}

/** Адреса події: такт, нотоносець (наскрізний), голос, номер у голосі [, номер у тріолі]. */
export type EventPath = { m: number; s: number; v: number; i: number; t?: number }

export type FlatEvent = {
  ev: NoteEvent | RestEvent
  path: EventPath
  /** Від початку такту. */
  onset: Frac
  dur: Frac
  /** Тріоль, до якої належить подія. */
  tuplet?: { group: TupletEvent; index: number }
}

export function staffCount(doc: NotaDoc): number {
  return doc.parts.reduce((n, p) => n + p.staves.length, 0)
}

/** Нотоносець → партія й номер нотоносця в ній. */
export function staffOwner(doc: NotaDoc, staff: number): { part: number; local: number } {
  let s = staff
  for (let p = 0; p < doc.parts.length; p++) {
    if (s < doc.parts[p].staves.length) return { part: p, local: s }
    s -= doc.parts[p].staves.length
  }
  return { part: doc.parts.length - 1, local: 0 }
}

export function eventDur(ev: NoteEvent | RestEvent, measureLen: Frac): Frac {
  if ("grace" in ev && ev.grace) return ZERO
  const d = parseDur(ev.d)
  if (!d) return frac(1, 4)
  if (d.measure) return measureLen
  return durValue(d)
}

/** Події голосу по порядку, з початком і тривалістю (тріолі розгорнуто). */
export function flattenVoice(events: NotaEvent[], measureLen: Frac, base: Omit<EventPath, "i" | "t">): FlatEvent[] {
  const out: FlatEvent[] = []
  let pos: Frac = ZERO
  events.forEach((e, i) => {
    if ("tup" in e) {
      const scale = frac(e.tup[1], e.tup[0])
      e.e.forEach((inner, t) => {
        const dur = mul(eventDur(inner, measureLen), scale)
        out.push({ ev: inner, path: { ...base, i, t }, onset: pos, dur, tuplet: { group: e, index: t } })
        pos = add(pos, dur)
      })
      return
    }
    const dur = eventDur(e, measureLen)
    out.push({ ev: e, path: { ...base, i }, onset: pos, dur })
    pos = add(pos, dur)
  })
  return out
}

/** Скільки звучить голос такту (без урахування «на весь такт»). */
export function voiceLength(events: NotaEvent[], measureLen: Frac): Frac {
  let pos: Frac = ZERO
  for (const f of flattenVoice(events, measureLen, { m: 0, s: 0, v: 0 })) pos = add(pos, f.dur)
  return pos
}

/** Розмір, тональність, ключі й довжина кожного такту. */
export function measureContexts(doc: NotaDoc): MeasureContext[] {
  const out: MeasureContext[] = []
  let timeText = "4/4"
  let time = parseTime(timeText)
  let key = 0
  let mode: "major" | "minor" = "major"
  const clefs: Clef[] = doc.parts.flatMap((p) => p.staves.map((s) => s.clef))
  let start: Frac = ZERO
  let number = 1
  doc.measures.forEach((m, index) => {
    if (m.time) {
      timeText = m.time
      time = parseTime(m.time)
    }
    if (m.key !== undefined) {
      key = m.key
      mode = m.mode ?? "major"
    }
    m.s.forEach((sm, s) => {
      if (sm?.clef) clefs[s] = sm.clef
    })
    const full = measureLength(time)
    let length = full
    if (m.pickup) {
      let longest: Frac = ZERO
      for (const sm of m.s) for (const v of sm?.v ?? []) {
        // Пауза «на весь такт» (нотоносець мовчить) у затакті — на весь затакт: його
        // довжини вона не задає. Інакше затакт ставав повним тактом, а голоси з нотами
        // доповнювались тишею, якої немає (231 твір із MIDI).
        if (v.length === 1 && "r" in v[0] && v[0].d === "m") continue
        const len = voiceLength(v, full)
        if (cmp(len, longest) > 0) longest = len
      }
      if (cmp(longest, ZERO) > 0 && cmp(longest, full) < 0) length = longest
    }
    const isPickup = !!m.pickup && index === 0
    out.push({ index, time, timeText, key, mode, clefs: [...clefs], length, start, number: isPickup ? 0 : number })
    if (!isPickup) number++
    start = add(start, length)
  })
  return out
}

/** Подія за адресою (або undefined). */
export function eventAt(doc: NotaDoc, p: EventPath): NoteEvent | RestEvent | undefined {
  const e = doc.measures[p.m]?.s[p.s]?.v[p.v]?.[p.i]
  if (!e) return undefined
  if ("tup" in e) return p.t === undefined ? undefined : e.e[p.t]
  return e
}

export function samePath(a: EventPath | null | undefined, b: EventPath | null | undefined): boolean {
  if (!a || !b) return false
  return a.m === b.m && a.s === b.s && a.v === b.v && a.i === b.i && (a.t ?? -1) === (b.t ?? -1)
}

/** Ідентифікатор події для SVG і MEI: e{такт}_{нотоносець}_{голос}_{номер}[_{номер у тріолі}]. */
export function eventId(p: EventPath): string {
  return `e${p.m}_${p.s}_${p.v}_${p.i}${p.t !== undefined ? `_${p.t}` : ""}`
}

/** Ідентифікатор ноти акорду: {подія}n{номер}. */
export function noteId(p: EventPath, k: number): string {
  return `${eventId(p)}n${k}`
}

export function parseEventId(id: string): { path: EventPath; note?: number } | null {
  const m = /^e(\d+)_(\d+)_(\d+)_(\d+)(?:_(\d+))?(?:n(\d+))?$/.exec(id)
  if (!m) return null
  const path: EventPath = { m: Number(m[1]), s: Number(m[2]), v: Number(m[3]), i: Number(m[4]) }
  if (m[5] !== undefined) path.t = Number(m[5])
  return { path, note: m[6] !== undefined ? Number(m[6]) : undefined }
}

/** Усі події партитури по порядку: такт → нотоносець → голос → час. */
export function* allEvents(doc: NotaDoc, ctx = measureContexts(doc)): Generator<FlatEvent & { ctx: MeasureContext }> {
  for (let m = 0; m < doc.measures.length; m++) {
    const measure = doc.measures[m]
    for (let s = 0; s < measure.s.length; s++) {
      const voices = measure.s[s]?.v ?? []
      for (let v = 0; v < voices.length; v++) {
        for (const f of flattenVoice(voices[v], ctx[m].length, { m, s, v })) yield { ...f, ctx: ctx[m] }
      }
    }
  }
}

/** Глибока копія (партитура — звичайний JSON). */
export function cloneDoc<T>(doc: T): T {
  return JSON.parse(JSON.stringify(doc)) as T
}

/**
/**
 * Лінії через кілька нот для малювання: глісандо (від ноти до наступної ноти того самого голосу)
 * і октавні лінії (8va… — від першої до останньої підряд події голосу з тим самим ott).
 * Ключ — ідентифікатор початкової події.
 */
export function lineSpans(doc: NotaDoc, ctx = measureContexts(doc)): {
  gliss: Map<string, string>
  ottava: Map<string, { end: string; ott: number }>
  /** Легато лівою рукою (NoteEvent.hopo): до якої ноти і чи вгору (hammer-on) — інакше pull-off. */
  hopo: Map<string, { end: string; up: boolean }>
} {
  const gliss = new Map<string, string>()
  const ottava = new Map<string, { end: string; ott: number }>()
  const hopo = new Map<string, { end: string; up: boolean }>()
  const waitGl = new Map<string, string>()
  const waitHo = new Map<string, { id: string; pitch: number }>()
  const run = new Map<string, { start: string; end: string; ott: number; s: number; vi: number; m0: number; m1: number }>()
  // Готові відрізки октавних ліній: лінія стоїть над нотоносцем, тож однакова лінія другого голосу того самого
  // нотоносця на тих самих тактах (8va над фортепіанною правою рукою з двома голосами) — та сама лінія, не друга.
  const spans: { start: string; end: string; ott: number; s: number; vi: number; m0: number; m1: number }[] = []
  const firstPitch = (ev: NoteEvent) => {
    const p = ev.n[0] ? parsePitch(ev.n[0]) : null
    return p ? midiOf(p) : 0
  }
  doc.measures.forEach((measure, m) => {
    measure.s.forEach((sm, s) => {
      ;(sm?.v ?? []).forEach((v, vi) => {
        const key = `${s}:${vi}`
        for (const f of flattenVoice(v, ctx[m].length, { m, s, v: vi })) {
          const ev = f.ev
          if (!("n" in ev)) {
            waitHo.delete(key)
            continue
          }
          // Легато — і з форшлагу (форшлаг + hammer-on — звичний гітарний прийом).
          const ho = waitHo.get(key)
          if (ho) {
            hopo.set(ho.id, { end: eventId(f.path), up: firstPitch(ev) > ho.pitch })
            waitHo.delete(key)
          }
          if (ev.hopo) waitHo.set(key, { id: eventId(f.path), pitch: firstPitch(ev) })
          if (ev.grace) continue
          const id = eventId(f.path)
          const from = waitGl.get(key)
          if (from) {
            gliss.set(from, id)
            waitGl.delete(key)
          }
          if (ev.gl) waitGl.set(key, id)
          const ott = ev.ott ?? 0
          const cur = run.get(key)
          if (cur && cur.ott === ott) {
            cur.end = id
            cur.m1 = m
          } else {
            if (cur) spans.push(cur)
            if (ott) run.set(key, { start: id, end: id, ott, s, vi, m0: m, m1: m })
            else run.delete(key)
          }
        }
      })
    })
  })
  spans.push(...run.values())
  spans.sort((a, b) => a.vi - b.vi)
  const kept: typeof spans = []
  for (const sp of spans) {
    if (sp.vi > 0 && kept.some((k) => k.s === sp.s && k.ott === sp.ott && k.vi !== sp.vi && k.m0 <= sp.m1 && sp.m0 <= k.m1)) continue
    kept.push(sp)
    ottava.set(sp.start, { end: sp.end, ott: sp.ott })
  }
  return { gliss, ottava, hopo }
}

/**
 * Вилки (crescendo/diminuendo): id події-початку → id події, на якій вилка закінчується. Кінець — подія з
 * hp "!". Вилка, після якої "!" немає, а одразу йде нова вилка (чи кінець п'єси), стоїть над своєю подією;
 * з toNext — тягнеться до події, з якої починається наступна («< >» поспіль: кінець першої й початок другої
 * на одній ноті, а позначка на події одна). Малювання й гра читають саме так; експорт у MusicXML — по-старому,
 * щоб «туди й назад» збігалося до знака.
 *
 * Позначки нотоносця читаються за часом, а не за порядком голосів (так само, як у грі — midi.ts, applyHairpins):
 * знак вилки стосується стану, і кінець буває на ноті першого голосу, а початок — на ноті другого в ту саму мить.
 * Кінець і початок в одну мить: коли вилка вже відкрита, кінець — її, а початок — наступної; інакше це вилка над
 * однією вертикаллю — над своєю подією. Раніше «!» першого голосу читався раніше за початок у другому, і вилка
 * лишалась відкритою до наступної — малювалась через кілька тактів. "<!" і ">!" — вилка над однією своєю подією.
 */
export function hairpinSpans(doc: NotaDoc, ctx = measureContexts(doc), toNext = false): Map<string, string> {
  const out = new Map<string, string>()
  const open = new Map<number, string>()
  doc.measures.forEach((measure, m) => {
    measure.s.forEach((sm, s) => {
      const flat = (sm?.v ?? [])
        .flatMap((v, vi) => flattenVoice(v, ctx[m].length, { m, s, v: vi }))
        .filter((f) => f.ev.hp)
        .sort((a, b) => cmp(a.onset, b.onset))
      for (let i = 0; i < flat.length; ) {
        let j = i
        while (j < flat.length && cmp(flat[j].onset, flat[i].onset) === 0) j++
        const group = flat.slice(i, j)
        i = j
        const end = group.find((f) => f.ev.hp === "!")
        const was = open.get(s)
        if (end && was) {
          out.set(was, eventId(end.path))
          open.delete(s)
        }
        let began = false
        for (const f of group) {
          const hp = f.ev.hp
          if (!hp || hp === "!") continue
          const id = eventId(f.path)
          const start = open.get(s)
          if (start) out.set(start, toNext ? id : start)
          if (hp === "<!" || hp === ">!") {
            // вилка над однією цією подією
            out.set(id, id)
            open.delete(s)
            continue
          }
          open.set(s, id)
          began = true
        }
        if (end && !was && began) {
          const start = open.get(s)
          if (start) out.set(start, start)
          open.delete(s)
        }
      }
    })
  })
  for (const start of open.values()) out.set(start, start)
  return out
}
