/**
 * Ноти проти буквених акордів тієї самої сторінки — незалежна звірка ВИСОТ там, де немає MIDI (tools/scan/chordcheck.py:
 * parse, dur, events, check). Сканер бере її, щоб вирішити, як названо акорди в п'єсі (німецька чи англійська «B»).
 */
import { mod, pyRoundTo } from "./geom"
import type { NDoc, NEv } from "./doc-util"
import { rstrip, sorted, strip } from "./py"

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const BASE: Record<string, number> = { "1": 64, "2": 32, "4": 16, "8": 8, "16": 4, "32": 2, "64": 1, "0": 128 }
const pcOf = (letter: string, acc: string) => mod(PC[letter] + (acc === "#" ? 1 : acc === "b" ? -1 : 0), 12)

export function midiOf(name: string): number | null {
  const m = /^([A-G])(#+|b+)?(-?\d+)/.exec(name)
  if (!m) return null
  const alt = m[2] || ""
  return 12 * (parseInt(m[3], 10) + 1) + PC[m[1]] + (alt.startsWith("#") ? alt.length : -alt.length)
}

/** Акорд (у записі документа — англійські назви) → [основний тон, звуки, бас чи null]; null — не акорд. */
export function parseChord(h: string): [number, Set<number>, number | null] | null {
  const m = /^([A-G])([#b]?)(.*)$/.exec(strip(h))
  if (!m) return null
  const root = pcOf(m[1], m[2])
  let q = m[3]
  let bass: number | null = null
  if (q.includes("/")) {
    const i = q.indexOf("/")
    const b = q.slice(i + 1)
    q = q.slice(0, i)
    const mb = /^([A-G])([#b]?)$/.exec(strip(b))
    if (mb) bass = pcOf(mb[1], mb[2])
    else q += b // «7/6» — не бас, а ступені
  }
  q = q.replaceAll("(", "").replaceAll(")", "")
  const minor = q.startsWith("m") && !q.startsWith("maj")
  let t = new Set([0, minor ? 3 : 4, 7])
  if (q.includes("dim") || q.includes("m7-5") || q.includes("m7b5") || q.includes("m-5") || q.startsWith("0")) t = new Set([0, 3, 6])
  else if (q.includes("+5") || q.includes("aug") || q === "+") t = new Set([0, 4, 8])
  else if (q.includes("sus2")) t = new Set([0, 2, 7])
  else if (q.includes("sus")) t = new Set([0, 5, 7])
  if (q.includes("dim7")) t.add(9)
  else if (q.includes("maj7") || q.includes("maj9")) t.add(11)
  else if (q.includes("7") || q.includes("9") || q.includes("11") || q.includes("13")) t.add(10)
  if (q.includes("6")) t.add(9)
  if (q.includes("-9") || q.includes("b9")) t.add(1)
  else if (q.includes("9")) t.add(2)
  if (q.includes("11")) t.add(5)
  return [root, new Set([...t].map((x) => (root + x) % 12)), bass]
}

function dur(d: string, bar: number): number {
  if (d === "m") return bar
  const core = rstrip(d, ".")
  const dots = d.length - core.length
  let b = BASE[core] ?? 16
  let out = b
  for (let i = 0; i < dots; i++) {
    b /= 2
    out += b
  }
  return out
}

type Note = [number, number, number, number] // початок, довжина, висота MIDI, стан
type ChordAt = [number, number, string] // початок, такт, напис

function events(doc: NDoc): [Note[], ChordAt[], number[]] {
  const notes: Note[] = []
  const chords: ChordAt[] = []
  const starts: number[] = []
  let T = 0.0
  let bar = 64.0
  doc.measures.forEach((m, mi) => {
    const mm = /^(\d+)\/(\d+)/.exec(m.time || "")
    if (mm) bar = (64.0 * parseInt(mm[1], 10)) / parseInt(mm[2], 10)
    let longest = 0.0
    starts.push(T)
    m.s.forEach((st, si) => {
      for (const v of st?.v ?? []) {
        let t = 0.0
        const go = (evs: NEv[], scale: number) => {
          for (const e of evs) {
            if ("tup" in e) {
              go(e.e, (scale * e.tup[1]) / e.tup[0])
              continue
            }
            const L = dur(e.d, bar) * scale
            if (e.h) chords.push([T + t, mi, e.h])
            for (const nm of e.n || []) {
              const k = midiOf(rstrip(nm, "~"))
              if (k !== null) notes.push([T + t, L, k, si])
            }
            t += L
          }
        }
        go(v, 1.0)
        longest = Math.max(longest, t)
      }
    })
    T += longest ? longest : bar
  })
  starts.push(T)
  return [notes, chords, starts]
}

/** [такт, напис, частка на звуках акорду, бас зійшовся / null, ноти] за акордами документа. */
export function check(doc: NDoc): [number, string, number | null, boolean | null, number[]][] {
  const [notes0, chords0, starts] = events(doc)
  const out: [number, string, number | null, boolean | null, number[]][] = []
  const chords = sorted(chords0, (c) => [c[0], c[1], c[2]])
  const notes = sorted(notes0, (n) => [n[0], n[1], n[2], n[3]])
  const multi = doc.measures.length ? doc.measures[0].s.length >= 2 : false
  const seen = new Set<string>()
  const uniq: ChordAt[] = []
  for (const [t, mi, h] of chords) {
    // один акорд, записаний біля нот двох голосів
    const key = `${pyRoundTo(t, 3)}|${h}`
    if (seen.has(key)) continue
    seen.add(key)
    uniq.push([t, mi, h])
  }
  uniq.forEach(([t0, mi, h], i) => {
    const p = parseChord(h)
    if (p === null) {
      out.push([mi, h, null, null, []])
      return
    }
    const [root, tones, bass] = p
    let t1 = i + 1 < uniq.length ? uniq[i + 1][0] : starts[starts.length - 1]
    t1 = Math.min(t1, starts[Math.min(mi + 2, starts.length - 1)])
    if (t1 <= t0) return
    const allow = new Set(tones)
    if (bass !== null) allow.add(bass)
    let tot = 0.0
    let hit = 0.0
    const inside: number[] = []
    for (const [ts, L, k] of notes) {
      if (ts < t0 - 1e-6 || ts >= t1 - 1e-6) continue
      const w = Math.min(L, t1 - ts)
      tot += w
      inside.push(k)
      if (allow.has(k % 12)) hit += w
    }
    const low = notes.filter(([ts, L]) => ts <= t0 + 1e-6 && t0 + 1e-6 < ts + L).map((n) => n[2])
    let okb: boolean | null = null
    if (multi && low.length) okb = Math.min(...low) % 12 === (bass !== null ? bass : root)
    out.push([mi, h, tot ? hit / tot : null, okb, inside])
  })
  return out
}
