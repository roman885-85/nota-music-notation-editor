/**
 * Доведення розпізнаної оркестрової партитури (8 партій і більше), після того як системи зведено в інструменти
 * (omr-systems.ts):
 *
 * - уривки: партія, що з'явилась лише в кількох тактах (скорочення назви прочитано інакше — «Bb. Cl.» замість
 *   «B. Cl.» бас-кларнета; нотоносець ударних без підпису — «Voice»), повертається в свою партію — ту, що в цих
 *   тактах мовчить, такого самого виду (ударна/ні, стільки ж нотоносців, той самий ключ) і найближча за назвою чи
 *   місцем у партитурі. «Dancing Queen» (Alfred, 20 с.), 14.12.2026: 6 тактів бас-кларнета й такт ударних жили
 *   окремими партіями;
 * - перкусія на звичайному нотоносці (Audiveris читає нотоносець зі скрипковим ключем як висоти): партія
 *   «Percussion 1» грала коробочкою (програма 115), а в нотах — бубон (Tamb.). Тепер це ударна партія оркестрового
 *   набору; інструмент — за назвою партії, а «Percussion» без назви інструмента — бубон, коли в партитурі є
 *   ударна установка (у поп-аранжуванні малий і великий барабани грає вона), інакше малий барабан. Ноти на
 *   нижніх місцях — великий барабан, на верхніх — тарілки;
 * - ударна установка («Drum Set», «Drums», «Dr.»), прочитана звичайним нотоносцем, — ударна партія: місце ноти на
 *   нотоносці й є барабан чи тарілка (читач у браузері ключа ударних не розрізняє);
 * - назва без колонтитула сторінки: «Dancing Queen - Waterloo Encore - Score - p. 55».
 */
import { DRUMS, ORCHESTRA_KIT } from "./drums"
import { diatonicOf, parsePitch } from "./music"
import type { NotaDoc, NotaEvent, NoteEvent, StaffMeasure } from "./types"

/** Ноти (не паузи) у такті нотоносця. */
function notesIn(sm: StaffMeasure | undefined): number {
  let n = 0
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if (!("r" in e)) n += e.n.length
    }
  }
  for (const v of sm?.v ?? []) walk(v)
  return n
}

/** Перший нотоносець кожної партії в рядку нотоносців такту. */
function staffStarts(doc: NotaDoc): number[] {
  let base = 0
  return doc.parts.map((p) => {
    const at = base
    base += p.staves.length
    return at
  })
}

/** Слова назви: «Bb. Cl.» → [bb, cl]; «Bass Clarinet» → [bass, clarinet]. */
function nameWords(s: string | undefined): string[] {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-zа-яіїєґ0-9]+/giu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
}

/** Схожість назв: спільні слова й скорочення («cl» ↔ «clarinet», «b» ↔ «bass»). */
function nameScore(a: string[], b: string[]): number {
  let score = 0
  for (const x of a)
    for (const y of b) {
      if (x === y) score += 2
      else if (x.length >= 1 && y.length > x.length && y.startsWith(x)) score += 1
      else if (y.length >= 1 && x.length > y.length && x.startsWith(y)) score += 1
    }
  return score
}

/**
 * Уривки — у свої партії. Уривок: не більше 12 тактів із нотами й не більше 15 % тактів твору; партія, куди він
 * повертається, у всіх цих тактах мовчить. Інакше (дві справжні партії, що грають по черзі) не чіпаємо.
 */
export function mergeStrayParts(doc: NotaDoc): { doc: NotaDoc; merged: string[] } {
  const merged: string[] = []
  if (doc.parts.length < 8) return { doc, merged }
  let out = doc
  for (;;) {
    const starts = staffStarts(out)
    const filled = out.parts.map((p, i) => out.measures.map((m) => p.staves.reduce((n, _, s) => n + notesIn(m.s[starts[i] + s]), 0)))
    const used = filled.map((f) => f.filter((n) => n > 0).length)
    const limit = Math.min(12, Math.ceil(out.measures.length * 0.15))
    let best: { stray: number; into: number; score: number } | null = null
    for (let i = 0; i < out.parts.length; i++) {
      if (!used[i] || used[i] > limit) continue
      const p = out.parts[i]
      const words = nameWords(`${p.name ?? ""} ${p.abbr ?? ""}`)
      for (let j = 0; j < out.parts.length; j++) {
        if (j === i || used[j] <= used[i]) continue
        const q = out.parts[j]
        if (!!q.kit !== !!p.kit || q.staves.length !== p.staves.length) continue
        if (!p.kit && q.staves.some((s, k) => s.clef !== p.staves[k].clef)) continue
        if (filled[i].some((n, m) => n > 0 && filled[j][m] > 0)) continue
        // Ближча назва важить більше, сусідство в партитурі — менше.
        const score = nameScore(words, nameWords(`${q.name ?? ""} ${q.abbr ?? ""}`)) * 10 - Math.abs(i - j)
        if (!best || score > best.score) best = { stray: i, into: j, score }
      }
    }
    if (!best) break
    const { stray, into } = best
    const from = starts[stray]
    const to = starts[into]
    const n = out.parts[stray].staves.length
    const measures = out.measures.map((m) => {
      const s = m.s.slice()
      for (let k = 0; k < n; k++) if (notesIn(m.s[from + k]) > 0) s[to + k] = m.s[from + k]
      s.splice(from, n)
      return { ...m, s }
    })
    merged.push(`${out.parts[stray].abbr || out.parts[stray].name || `партія ${stray + 1}`} → ${out.parts[into].name || out.parts[into].abbr}`)
    out = { ...out, parts: out.parts.filter((_, k) => k !== stray), measures }
  }
  return { doc: out, merged }
}

/** Ключі General MIDI оркестрових ударних за словами назви. */
const PERCUSSION_NAMES: [RegExp, number][] = [
  [/tamb|бубон|бубен|тамбурин/i, 54],
  [/shak|шейкер/i, 82],
  [/maraca|марак/i, 70],
  [/cabasa|кабас/i, 69],
  [/triang|трикут|треуг/i, 81],
  [/cowbell|коров/i, 56],
  [/clave|клавес/i, 75],
  [/wood ?block|коробоч/i, 76],
  [/piatti|cymbal|crash|тарілк|тарелк/i, 49],
  [/snare|s\.\s?d\b|малий барабан|малый барабан/i, 38],
  [/bass drum|b\.\s?d\b|gran cassa|великий барабан|большой барабан/i, 36],
]
const PERCUSSION_PART = /percuss|perc\b|ударн|перкус|tamb|бубон|бубен|shak|шейкер|triang|трикут|cymbal|piatti|тарілк|snare|bass drum|wood ?block|cowbell|claves|cabasa|maraca/i
/** Інструменти з висотою — не сюди: литаври, ксилофон, дзвіночки, челеста… */
const PITCHED_PERCUSSION = /timp|литавр|xylo|ксилоф|glock|marimb|марімб|маримб|vibra|віброф|вибраф|bells|chimes|дзвон|колокол|celest|челест/i

const DRUM_SET = /^(dr\.?|drums?|drum\s*-?\s*(set|kit)|ударна установка|ударная установка|барабани|барабаны)(\s|\d|$)/i

/**
 * Ударна установка на звичайному нотоносці — ударна партія: висоти лишаються місцями, за якими й видно, що це.
 * Дужки між ударами — не ліги (відкритий гай-гет дзвенить до закритого): кожна нота — новий удар.
 */
export function drumSets(doc: NotaDoc): { doc: NotaDoc; changed: string[] } {
  const changed: string[] = []
  const starts = staffStarts(doc)
  let measures = doc.measures
  const parts = doc.parts.map((p, i) => {
    if (p.kit || p.staves.length !== 1 || !(DRUM_SET.test((p.name ?? "").trim()) || DRUM_SET.test((p.abbr ?? "").trim()))) return p
    const place = (pitch: string) => pitch.replace(/^([A-G])(?:bb|b|##|#|x)?/, "$1").replace(/~$/, "")
    const fix = (list: NotaEvent[]): NotaEvent[] =>
      list.map((e) => ("tup" in e ? { ...e, e: fix(e.e) as (typeof e.e)[number][] } : "r" in e ? e : { ...e, n: e.n.map(place) }))
    measures = measures.map((m) => {
      const sm = m.s[starts[i]]
      if (!sm) return m
      const s = m.s.slice()
      s[starts[i]] = { ...sm, ...(sm.clef ? { clef: "perc" as const } : {}), v: sm.v.map(fix) }
      return { ...m, s }
    })
    changed.push(p.name || p.abbr || "")
    const { transpose: _t, sounds: _s, auto: _a, ...rest } = p
    return { ...rest, kit: true, program: 0, staves: p.staves.map((st) => ({ ...st, clef: "perc" as const })) }
  })
  return changed.length ? { doc: { ...doc, parts, measures }, changed } : { doc, changed }
}

/**
 * Перкусія, прочитана звичайним нотоносцем (скрипковий чи басовий ключ, висоти), — ударна партія оркестрового
 * набору: висоти лишаються місцями на нотоносці, звук — клавішею ноти (dk).
 */
export function percussionKits(doc: NotaDoc): { doc: NotaDoc; changed: string[] } {
  const changed: string[] = []
  const starts = staffStarts(doc)
  const drumSet = doc.parts.some((p) => p.kit)
  let measures = doc.measures
  const parts = doc.parts.map((p, i) => {
    const name = `${p.name ?? ""} ${p.abbr ?? ""}`
    if (p.kit || !PERCUSSION_PART.test(name) || PITCHED_PERCUSSION.test(name)) return p
    // Головне місце — найчастіше; решта — відносно нього (на терцію нижче й далі — великий барабан, на кварту вище
    // й далі — тарілки).
    const count = new Map<number, number>()
    const each = (f: (e: NoteEvent) => void) => {
      const walk = (list: NotaEvent[]) => {
        for (const e of list) {
          if ("tup" in e) walk(e.e)
          else if (!("r" in e)) f(e)
        }
      }
      for (const m of measures) for (let s = 0; s < p.staves.length; s++) for (const v of m.s[starts[i] + s]?.v ?? []) walk(v)
    }
    const step = (pitch: string) => {
      const q = parsePitch(pitch.replace(/~$/, ""))
      return q ? diatonicOf(q) : null
    }
    each((e) => {
      for (const n of e.n) {
        const d = step(n)
        if (d !== null) count.set(d, (count.get(d) ?? 0) + 1)
      }
    })
    if (!count.size) return p
    const main = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const named = PERCUSSION_NAMES.find(([re]) => re.test(name))?.[1]
    const mainKey = named ?? (drumSet ? 54 : 38)
    const keyAt = (d: number | null) => {
      if (d === null || d === main) return mainKey
      if (d <= main - 2) return 36
      if (d >= main + 3) return 49
      return 38
    }
    // Нові ноти: без знаків альтерації (у ударних вони нічого не значать), з клавішею звуку.
    const natural = (pitch: string) => pitch.replace(/^([A-G])(?:bb|b|##|#|x)?/, "$1")
    measures = measures.map((m) => {
      const s = m.s.slice()
      for (let k = 0; k < p.staves.length; k++) {
        const sm = m.s[starts[i] + k]
        if (!sm) continue
        const fix = (list: NotaEvent[]): NotaEvent[] =>
          list.map((e) => {
            if ("tup" in e) return { ...e, e: fix(e.e) as (typeof e.e)[number][] }
            if ("r" in e) return e
            return { ...e, n: e.n.map(natural), dk: e.n.map((n) => keyAt(step(n))) }
          })
        s[starts[i] + k] = { ...sm, ...(sm.clef ? { clef: "perc" as const } : {}), v: sm.v.map(fix) }
      }
      return { ...m, s }
    })
    const drum = DRUMS.find((d) => d.key === mainKey)
    changed.push(`${p.name || p.abbr}: ${drum?.name ?? mainKey}`)
    const { transpose: _t, sounds: _s, ...rest } = p
    return { ...rest, kit: true, program: ORCHESTRA_KIT, auto: true, staves: p.staves.map((st) => ({ ...st, clef: "perc" as const })) }
  })
  return changed.length ? { doc: { ...doc, parts, measures }, changed } : { doc, changed }
}

/**
 * Назва без колонтитула сторінки, який Audiveris прочитав як назву: «… - Score - p. 55», «… — Full Score»,
 * «… p. 12». Решту не чіпаємо.
 */
export function cleanScoreTitle(title: string): string {
  const t = title
    .replace(/\s*[-–—|]\s*(?:full\s+|conductor(?:'s)?\s+)?score\b.*$/i, "")
    .replace(/\s*[-–—|]?\s*\bp(?:age|\.)?\s*\d+\s*$/i, "")
    .trim()
  return t || title
}

/**
 * Усе доведення оркестрової партитури разом (див. угорі); для меншого складу — як було. whole — у кожній системі
 * прочитано всі нотоносці (так читає tools/omr): уривків немає, а партія з кількома нотами — справжня. Литаври «Князя
 * Ігоря», що б'ють лише в кількох тактах, стали б тромбоном, який у цих тактах мовчить.
 */
export function finishOrchestra(doc: NotaDoc, whole = false): { doc: NotaDoc; notes: string[] } {
  if (doc.parts.length < 8) return { doc, notes: [] }
  const notes: string[] = []
  const stray = whole ? { doc, merged: [] } : mergeStrayParts(doc)
  if (stray.merged.length) notes.push(`уривки повернуто в партії: ${stray.merged.join("; ")}`)
  const drums = drumSets(stray.doc)
  if (drums.changed.length) notes.push(`ударна установка: ${drums.changed.join("; ")}`)
  const perc = percussionKits(drums.doc)
  if (perc.changed.length) notes.push(`перкусія — ударними: ${perc.changed.join("; ")}`)
  const out = perc.doc
  const title = out.meta.title ? cleanScoreTitle(out.meta.title) : out.meta.title
  return { doc: title !== out.meta.title ? { ...out, meta: { ...out.meta, title } } : out, notes }
}
