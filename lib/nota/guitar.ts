/**
 * Гітара й табулатура (п. 70, docs/nota/ЗАУВАЖЕННЯ.md): строї, каподастр і де на грифі береться кожна
 * нота. Одне правило для табулатури (lib/nota/mei.ts), гри по струнах (lib/nota/midi.ts) і MusicXML:
 * що показує табулатура, те й грає звук.
 *
 * Де струну й лад не задано в нотах (NoteEvent.strNo, fret), їх вибирає «гітарист»: відкриті струни й
 * нижні лади — легше; акорд — у межах чотирьох-п'яти ладів; рука без потреби не їздить грифом; струна,
 * що ще звучить (бас під мелодією), не переривається; легато (H/P, ліга) і слайд — на тій самій струні.
 * Вибір — найдешевший шлях через усі акорди нотоносця разом (динамічне програмування, як у Вітербі).
 */

import { midiOf, parsePitch, toNum } from "./music"
import { baseProgram, lineSounds } from "./instruments"
import { eventAt, eventId, flattenVoice, measureContexts, staffOwner, type EventPath } from "./score"
import type { NotaDoc, NoteEvent, TabDef } from "./types"

export type Fretted = "guitar" | "bass"

/** Струнний з ладами: гітари (програми 24–31) і баси (32–39; безладовому табулатура теж звична). */
export function frettedKind(program: number | undefined): Fretted | null {
  const p = baseProgram(program ?? 0)
  if (p >= 24 && p <= 31) return "guitar"
  // 32 — «Контрабас (щипком)» (запис контрабаса, у переліку — «Струнні»): ладів немає, тож ні табулатури, ні грифа
  // (до 26.11 він вважався бас-гітарою — знайдено на уроках 25.11). Бас-гітари — 33–39.
  if (p >= 33 && p <= 39) return "bass"
  return null
}

export const GUITAR_TUNING = ["E4", "B3", "G3", "D3", "A2", "E2"]
export const BASS_TUNING = ["G2", "D2", "A1", "E1"]

/** Строї для вибору в редакторі — відкриті струни від першої (найтоншої), як звучать. */
export const TUNINGS: { id: string; label: string; strings: string[]; kind: Fretted }[] = [
  { id: "standard", label: "Стандартний: E A D G B E", strings: GUITAR_TUNING, kind: "guitar" },
  { id: "dropD", label: "Drop D: D A D G B E", strings: ["E4", "B3", "G3", "D3", "A2", "D2"], kind: "guitar" },
  { id: "doubleDropD", label: "Подвійний Drop D: D A D G B D", strings: ["D4", "B3", "G3", "D3", "A2", "D2"], kind: "guitar" },
  { id: "dadgad", label: "DADGAD", strings: ["D4", "A3", "G3", "D3", "A2", "D2"], kind: "guitar" },
  { id: "openG", label: "Відкритий G: D G D G B D", strings: ["D4", "B3", "G3", "D3", "G2", "D2"], kind: "guitar" },
  { id: "openD", label: "Відкритий D: D A D F# A D", strings: ["D4", "A3", "F#3", "D3", "A2", "D2"], kind: "guitar" },
  { id: "openE", label: "Відкритий E: E B E G# B E", strings: ["E4", "B3", "G#3", "E3", "B2", "E2"], kind: "guitar" },
  { id: "halfDown", label: "На півтону нижче: Eb Ab Db Gb Bb Eb", strings: ["Eb4", "Bb3", "Gb3", "Db3", "Ab2", "Eb2"], kind: "guitar" },
  { id: "seven", label: "Семиструнна (B E A D G B E)", strings: ["E4", "B3", "G3", "D3", "A2", "E2", "B1"], kind: "guitar" },
  { id: "russian7", label: "Російська семиструнна: D G B D G B D", strings: ["D4", "B3", "G3", "D3", "B2", "G2", "D2"], kind: "guitar" },
  { id: "bass4", label: "Бас: E A D G", strings: BASS_TUNING, kind: "bass" },
  { id: "bass5", label: "Бас п'ятиструнний: B E A D G", strings: ["G2", "D2", "A1", "E1", "B0"], kind: "bass" },
  { id: "bassDropD", label: "Бас Drop D: D A D G", strings: ["G2", "D2", "A1", "D1"], kind: "bass" },
]

/** Найвищий лад, який ставить табулатура. */
export const MAX_FRET = 24

/** Назви відкритих струн нотоносця (від першої): із табулатури чи типові для інструмента. */
export function tuningNames(tab: TabDef | undefined, program?: number): string[] {
  if (tab?.tuning?.length && tab.tuning.every((t) => parsePitch(t))) return tab.tuning
  return frettedKind(program) === "bass" ? BASS_TUNING : GUITAR_TUNING
}

/** Відкриті струни (MIDI, як звучать), від першої. */
export function openStrings(tab: TabDef | undefined, program?: number): number[] {
  return tuningNames(tab, program).map((t) => midiOf(parsePitch(t)!))
}

/** Строй коротко, від басової струни: «D A D G B E». */
export function tuningLabel(names: string[]): string {
  return [...names]
    .reverse()
    .map((t) => t.replace(/-?\d+$/, "").replace(/b/g, "♭").replace(/#/g, "♯"))
    .join(" ")
}

/** Каподастр нотоносця: 0 — немає. */
export function capoOf(tab: TabDef | undefined): number {
  return Math.max(0, Math.min(MAX_FRET - 1, Math.round(tab?.capo ?? 0)))
}

export type TabPos = { string: number; fret: number }

/** Ключ позиції: подія (eventId) і номер висоти в акорді. */
export function tabKey(id: string, k: number): string {
  return `${id}|${k}`
}

/** Нота, яку треба поставити на гриф. */
type Item = {
  key: string
  voice: number
  pitch: number
  start: number
  end: number
  /** Струна задана (у нотах чи тією ж нотою під лігою). */
  fixed?: number
  /** Бажано на струні попередньої ноти голосу (легато, слайд): її ключ і ціна, якщо ні. */
  from?: { key: string; weight: number }
}

/** Розкладка акорду: ноти на струнах, ціна, найнижчий і найвищий притиснутий лад (null — лише відкриті). */
type Cand = { notes: { item: Item; s: number; f: number }[]; cost: number; lo: number | null; hi: number | null }

/** Ціна акорду самого по собі: відкриті струни — даром, нижні лади — дешевше, розтяжка понад 4 лади — дорого. */
function chordCost(frets: number[], dropped: number): number {
  let c = 50 * dropped
  let lo = Infinity
  let hi = -Infinity
  for (const f of frets) {
    if (f === 0) continue
    c += 1 + 0.12 * f
    lo = Math.min(lo, f)
    hi = Math.max(hi, f)
  }
  const span = hi > lo ? hi - lo : 0
  if (span === 4) c += 1
  else if (span === 5) c += 4
  else if (span > 5) c += 20 * (span - 5)
  return c
}

/** Можливі розкладки акорду по струнах (кожна нота — на своїй струні), найдешевші. */
function candidates(items: Item[], open: number[], capo: number, limit = 16): Cand[] {
  const opts = items.map((it) => {
    const all: { s: number; f: number }[] = []
    for (let s = 1; s <= open.length; s++) {
      const f = it.pitch - open[s - 1] - capo
      if (f >= 0 && f <= MAX_FRET) all.push({ s, f })
    }
    const fixed = it.fixed ? all.find((o) => o.s === it.fixed) : undefined
    return fixed ? [fixed] : all
  })
  const order = items.map((_, i) => i).sort((a, b) => opts[a].length - opts[b].length)
  const out: Cand[] = []
  const pick: ({ s: number; f: number } | null)[] = items.map(() => null)
  const used = new Set<number>()
  const walk = (j: number, dropped: number) => {
    if (out.length > 4000) return
    if (j === order.length) {
      const notes = items.flatMap((item, i) => (pick[i] ? [{ item, s: pick[i]!.s, f: pick[i]!.f }] : []))
      const fretted = notes.map((n) => n.f).filter((f) => f > 0)
      out.push({ notes, cost: chordCost(notes.map((n) => n.f), dropped), lo: fretted.length ? Math.min(...fretted) : null, hi: fretted.length ? Math.max(...fretted) : null })
      return
    }
    const i = order[j]
    let any = false
    for (const o of opts[i]) {
      if (used.has(o.s)) continue
      any = true
      used.add(o.s)
      pick[i] = o
      walk(j + 1, dropped)
      used.delete(o.s)
      pick[i] = null
    }
    // Ноті не знайшлося струни (поза грифом чи струн менше, ніж звуків) — без неї, дорого.
    if (!any) walk(j + 1, dropped + (opts[i].length ? 1 : 0))
  }
  walk(0, 0)
  return out.sort((a, b) => a.cost - b.cost).slice(0, limit)
}

/**
 * Стан шляху: ціна, де рука (лад вказівного пальця; дістає ще три лади вище), які струни ще звучать
 * (до коли) і де остання нота кожного голосу.
 */
type State = { total: number; hand: number | null; ring: Map<number, number>; last: Map<number, { key: string; s: number }> }

/** Куди стане рука, щоб дістати лади lo…hi, і скільки ладів вона проїде. */
function moveHand(hand: number | null, lo: number | null, hi: number | null): { hand: number | null; move: number } {
  if (lo === null || hi === null) return { hand, move: 0 }
  if (hand === null) return { hand: lo, move: 0 }
  if (lo < hand) return { hand: lo, move: hand - lo }
  if (hi > hand + 3) {
    const to = Math.min(lo, hi - 3)
    return { hand: to, move: to - hand }
  }
  return { hand, move: 0 }
}

const EPS = 1e-6

/**
 * Де на грифі береться кожна нота нотоносця (ключ — tabKey(eventId, номер висоти)). Висоти — як
 * звучать (з «Як звучить» партії й октавними лініями); лади — від каподастра. Нот, яких на цьому
 * інструменті не взяти (нижче за найнижчу струну чи вище за 24-й лад), у відповіді немає.
 */
export function tabPositions(doc: NotaDoc, staff: number): Map<string, TabPos> {
  const { part, local } = staffOwner(doc, staff)
  const p = doc.parts[part]
  const def = p?.staves[local]
  const program = p?.program ?? 0
  const open = openStrings(def?.tab, program)
  const capo = capoOf(def?.tab)
  const shift = 12 * lineSounds(p, program)
  const ctx = measureContexts(doc)

  const items: Item[] = []
  const tiedTo = new Map<string, string>() // продовження ліги → нота, з якої тягнеться
  const voices = new Map<number, { ties: Map<number, Item>; prev: { ev: NoteEvent; keys: string[] } | null; slur: boolean }>()
  doc.measures.forEach((m, mi) => {
    const sm = m.s[staff]
    if (!sm) return
    const mStart = toNum(ctx[mi].start)
    sm.v.forEach((list, vi) => {
      const st = voices.get(vi) ?? { ties: new Map(), prev: null, slur: false }
      voices.set(vi, st)
      const flat = flattenVoice(list, ctx[mi].length, { m: mi, s: staff, v: vi })
      flat.forEach((f, fi) => {
        const ev = f.ev
        if (!("n" in ev)) {
          st.ties = new Map()
          st.prev = null
          return
        }
        const id = eventId(f.path)
        const t = mStart + toNum(f.onset)
        let start = t
        let end = t + toNum(f.dur)
        if (ev.grace) {
          // Форшлаг — перед своєю нотою (кілька — по черзі), струну не тримає.
          let after = 0
          for (let j = fi + 1; j < flat.length && "n" in flat[j].ev && (flat[j].ev as NoteEvent).grace; j++) after++
          start = t - 0.004 * (after + 1)
          end = t
        }
        const nextTies = new Map<number, Item>()
        const keys: string[] = []
        const legatoFrom = st.prev && (st.prev.ev.hopo || st.prev.ev.gl) ? 8 : st.slur && ev.n.length === 1 ? 2 : 0
        ev.n.forEach((text, k) => {
          const pt = parsePitch(text)
          const key = tabKey(id, k)
          keys.push(key)
          if (!pt) return
          const pitch = midiOf(pt) + 12 * (ev.ott ?? 0) + shift
          const src = st.ties.get(pitch)
          if (src && !ev.grace) {
            // Продовження ліги: та сама нота, та сама струна — довше тримає струну.
            tiedTo.set(key, src.key)
            src.end = Math.max(src.end, end)
            if (pt.tie) nextTies.set(pitch, src)
            return
          }
          const it: Item = { key, voice: vi, pitch, start, end }
          const sn = ev.strNo?.[k]
          if (sn && sn >= 1 && sn <= open.length) it.fixed = sn
          else {
            const fr = ev.fret?.[k]
            if (fr != null) {
              const s = open.findIndex((o) => o + capo + fr === pitch)
              if (s >= 0) it.fixed = s + 1
            }
          }
          if (legatoFrom && st.prev) {
            const prevKey = st.prev.keys[Math.min(k, st.prev.keys.length - 1)]
            if (prevKey) it.from = { key: prevKey, weight: legatoFrom }
          }
          items.push(it)
          if (pt.tie) nextTies.set(pitch, it)
        })
        if (!ev.grace) st.ties = nextTies
        st.prev = { ev, keys }
        if (ev.sl === "(" || ev.sl === ")(") st.slur = true
        else if (ev.sl === ")") st.slur = false
      })
    })
  })

  // Акорди: ноти всіх голосів, що починаються разом.
  items.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const groups: Item[][] = []
  for (const it of items) {
    const g = groups[groups.length - 1]
    if (g && Math.abs(g[0].start - it.start) < EPS) g.push(it)
    else groups.push([it])
  }

  // Найдешевший шлях: стан — розкладка останнього акорду (з тим, що ще звучить, і де рука).
  let states: (State & { cand: Cand | null })[] = [{ total: 0, hand: null, ring: new Map(), last: new Map(), cand: null }]
  const history: { cand: Cand; back: number }[][] = []
  for (const g of groups) {
    const cands = candidates(g, open, capo)
    if (!cands.length) continue
    const t = g[0].start
    const next: (State & { cand: Cand })[] = []
    const layer: { cand: Cand; back: number }[] = []
    for (const c of cands) {
      let best = -1
      let bestTotal = Infinity
      states.forEach((P, i) => {
        let cost = P.total + c.cost + 0.3 * moveHand(P.hand, c.lo, c.hi).move
        for (const n of c.notes) {
          const ring = P.ring.get(n.s)
          // Струна ще звучить (не своя ж попередня нота голосу, що саме скінчилась) — перервали б.
          if (ring !== undefined && ring > t + EPS) cost += 6
          if (n.item.from) {
            const last = P.last.get(n.item.voice)
            if (last && last.key === n.item.from.key && last.s !== n.s) cost += n.item.from.weight
          }
        }
        if (cost < bestTotal) {
          bestTotal = cost
          best = i
        }
      })
      const P = states[best]
      const ring = new Map([...P.ring].filter(([, end]) => end > t + EPS))
      const last = new Map(P.last)
      for (const n of c.notes) {
        ring.set(n.s, n.item.end)
        last.set(n.item.voice, { key: n.item.key, s: n.s })
      }
      next.push({ total: bestTotal, hand: moveHand(P.hand, c.lo, c.hi).hand, ring, last, cand: c })
      layer.push({ cand: c, back: best })
    }
    history.push(layer)
    states = next
  }

  const out = new Map<string, TabPos>()
  if (history.length) {
    let idx = 0
    states.forEach((s, i) => {
      if (s.total < states[idx].total) idx = i
    })
    for (let h = history.length - 1; h >= 0; h--) {
      const { cand, back } = history[h][idx]
      for (const n of cand.notes) out.set(n.item.key, { string: n.s, fret: n.f })
      idx = back
    }
  }
  for (const [key, src] of tiedTo) {
    let root = src
    while (tiedTo.has(root)) root = tiedTo.get(root)!
    const pos = out.get(root)
    if (pos) out.set(key, pos)
  }
  return out
}

/** Чи показує нотоносець табулатуру (і чи замість нот). */
export function staffTab(doc: NotaDoc, staff: number): TabDef | undefined {
  const { part, local } = staffOwner(doc, staff)
  return doc.parts[part]?.staves[local]?.tab
}

// ── Табулатура окремим нотоносцем (імпорт) ──────────────────────────────────────────────────────

/** Ноти нотоносця: «час|висота» → скільки (час — від початку твору, у цілих). */
function noteKeys(doc: NotaDoc, ctx: ReturnType<typeof measureContexts>, staff: number): Map<string, { ev: NoteEvent; k: number }[]> {
  const out = new Map<string, { ev: NoteEvent; k: number }[]>()
  doc.measures.forEach((m, mi) => {
    m.s[staff]?.v.forEach((list, vi) => {
      for (const f of flattenVoice(list, ctx[mi].length, { m: mi, s: staff, v: vi })) {
        if (!("n" in f.ev)) continue
        const ev = f.ev
        const t = (toNum(ctx[mi].start) + toNum(f.onset)).toFixed(5)
        ev.n.forEach((text, k) => {
          const p = parsePitch(text)
          if (!p) return
          const key = `${t}${ev.grace ? "g" : ""}|${midiOf(p)}`
          const list = out.get(key) ?? []
          list.push({ ev, k })
          out.set(key, list)
        })
      }
    })
  })
  return out
}

/**
 * Табулатура, прочитана окремим нотоносцем (MusicXML, MuseScore пишуть ноти вдруге — з ладами), — назад
 * у нотоносець тієї ж партії з тими самими нотами: струни, лади, H/P, підтяжки, слайди, P.M. переходять до
 * нот, нотоносець табулатури зникає, а нотний показує табулатуру під собою (звук — один раз, не двічі).
 * Табулатура без пари лишається «лише табулатурою». Строй, що збігається з типовим, не записується.
 */
export function foldTabStaves(doc: NotaDoc): NotaDoc {
  const ctx = measureContexts(doc)
  let base = 0
  const offsets = doc.parts.map((p) => {
    const b = base
    base += p.staves.length
    return b
  })
  for (let pi = doc.parts.length - 1; pi >= 0; pi--) {
    const part = doc.parts[pi]
    for (let k = part.staves.length - 1; k >= 0; k--) {
      const def = part.staves[k]
      if (!def.tab) continue
      const std = tuningNames(undefined, part.program)
      if (def.tab.tuning && def.tab.tuning.length === std.length && def.tab.tuning.every((t, i) => midiOf(parsePitch(t)!) === midiOf(parsePitch(std[i])!))) delete def.tab.tuning
      if (!def.tab.only) continue
      const from = noteKeys(doc, ctx, offsets[pi] + k)
      const total = [...from.values()].reduce((n, l) => n + l.length, 0)
      if (!total) continue
      const twin = part.staves.findIndex((st, j) => {
        if (j === k || st.tab) return false
        const to = noteKeys(doc, ctx, offsets[pi] + j)
        let same = 0
        let all = 0
        for (const [key, list] of to) {
          all += list.length
          same += Math.min(list.length, from.get(key)?.length ?? 0)
        }
        return same >= 0.9 * Math.max(all, total)
      })
      if (twin < 0) continue
      for (const [key, list] of noteKeys(doc, ctx, offsets[pi] + twin)) {
        const src = from.get(key)
        list.forEach((dst, i) => {
          const s = src?.[i]
          if (!s) return
          const n = dst.ev.n.length
          const copy = (field: "strNo" | "fret") => {
            const v = s.ev[field]?.[s.k]
            if (v == null) return
            const arr = dst.ev[field] ?? Array.from({ length: n }, () => null)
            arr[dst.k] = v
            dst.ev[field] = arr
          }
          copy("strNo")
          copy("fret")
          if (s.ev.hopo) dst.ev.hopo = true
          if (s.ev.gl) dst.ev.gl = true
          if (s.ev.bend && !dst.ev.bend) {
            dst.ev.bend = s.ev.bend
            if (s.ev.bendRel) dst.ev.bendRel = true
            if (s.ev.bendPre) dst.ev.bendPre = true
          }
          if (s.ev.head === "x" && !dst.ev.head) dst.ev.head = "x"
          for (const a of s.ev.art ?? []) if ((a === "palmMute" || a === "vibrato" || a === "harmonic") && !dst.ev.art?.includes(a)) dst.ev.art = [...(dst.ev.art ?? []), a]
        })
      }
      const { only: _only, ...rest } = def.tab
      part.staves[twin].tab = rest
      part.staves.splice(k, 1)
      for (const m of doc.measures) m.s.splice(offsets[pi] + k, 1)
    }
  }
  return doc
}

/**
 * Гітарні ноти відкриваються в режимі гітари (власник 30.09: «відкриваю гітарну партитуру й нічого не
 * знаходжу… усе має бути на виду»): гітарі чи басу без табулатури — табулатура під першим нотоносцем.
 * Лише при відкритті (файл, ноти з сайту, новий твір): вимкнена людиною в чернетці так і лишається.
 */
export function withGuitarTab(doc: NotaDoc): NotaDoc {
  if (!doc.parts.some((p) => frettedKind(p.program) && !p.kit && !p.staves.some((s) => s.tab))) return doc
  return {
    ...doc,
    parts: doc.parts.map((p) =>
      frettedKind(p.program) && !p.kit && p.staves.length && !p.staves.some((s) => s.tab) ? { ...p, staves: p.staves.map((s, k) => (k === 0 ? { ...s, tab: {} } : s)) } : p,
    ),
  }
}

/** Гітарна нота k події path: її струна й лад, відкриті струни й каподастр нотоносця. null — не гітара / не нота. */
function fretContext(doc: NotaDoc, path: EventPath, k: number) {
  const e = eventAt(doc, path)
  if (!e || !("n" in e) || k >= e.n.length) return null
  const own = staffOwner(doc, path.s)
  const part = doc.parts[own.part]
  const def = part?.staves[own.local]
  if (!part || !def || part.kit || !(frettedKind(part.program) || def.tab)) return null
  const all = tabPositions(doc, path.s)
  const id = eventId(path)
  const pos = all.get(tabKey(id, k))
  const pitch = parsePitch(e.n[k])
  if (!pos || !pitch) return null
  // Струни, зайняті іншими нотами цього ж акорду.
  const taken = new Set(e.n.flatMap((_, i) => (i !== k && all.get(tabKey(id, i)) ? [all.get(tabKey(id, i))!.string] : [])))
  // Звучання = запис + shift: гітарні ноти в скрипковому ключі без вісімки записано октавою вище (shift −12), у ключі
  // з вісімкою — як звучать (0). Струни й лади — у звучанні, як у tabPositions.
  const shift = writtenShift(part)
  return { pos, midi: midiOf(pitch) + shift, open: openStrings(def.tab, part.program), capo: capoOf(def.tab), taken, shift }
}

/**
 * На скільки півтонів звучання гітари вище за запис (від'ємне — нижче): −12 для нот у скрипковому ключі без вісімки,
 * 0 — у ключі з вісімкою. Висота з грифа (струна, лад) — звучання; у ноти пишемо звучання − writtenShift. Без цього
 * гітара, додана партією зі скрипковим ключем (чи з MusicXML), з грифа й Alt+цифр діставала ноту на октаву вище за
 * лад, а Alt+↑↓ рахував лад не від тієї висоти (знайдено 26.11, гітарні уроки).
 */
export function writtenShift(part: NotaDoc["parts"][number] | undefined): number {
  return part ? 12 * lineSounds(part, part.program ?? 0) : 0
}

/**
 * Лад із клавіатури (Alt+цифри, п. 70): нота k стає ладом fret на своїй струні — висота звідти (записана, з
 * урахуванням октави запису). null — не гітарна нота або лад поза грифом.
 */
export function fretOnString(doc: NotaDoc, path: EventPath, k: number, fret: number): { string: number; midi: number } | null {
  const c = fretContext(doc, path, k)
  if (!c || fret < 0 || fret > MAX_FRET) return null
  // midi — записана висота (те, що стане в ноти), а не звучання.
  return { string: c.pos.string, midi: c.open[c.pos.string - 1] + c.capo + fret - c.shift }
}

/** Та сама висота на сусідній струні (Alt+↑ — до першої, Alt+↓ — до басової); null — туди не дістати. */
export function shiftString(doc: NotaDoc, path: EventPath, k: number, dir: 1 | -1): { string: number; fret: number } | null {
  const c = fretContext(doc, path, k)
  if (!c) return null
  const string = c.pos.string + dir
  // Струна зайнята іншою нотою акорду — туди не можна (дві ноти на одній струні не звучать разом).
  if (string < 1 || string > c.open.length || c.taken.has(string)) return null
  const fret = c.midi - c.open[string - 1] - c.capo
  return fret >= 0 && fret <= MAX_FRET ? { string, fret } : null
}
