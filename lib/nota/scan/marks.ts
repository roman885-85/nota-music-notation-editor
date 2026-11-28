/**
 * Знаки й написи (tools/scan/marks.py: place): динаміка, вилки, фермати, акценти, арпеджіо, дужки, підписи голосів,
 * темп, назви розділів, заголовок і колонтитул. Кожен знак або отримує місце в нотах, або лишається в залишку — за
 * залишком твір не проходить ворота.
 */
import { Counter, dCmp, dEq, type Dur, fmt, pyRound } from "./geom"
import type { Staff } from "./layout"
import { CHORD_RE, chordLine, SECTION_RE, splitGlued } from "./lyrics"
import { cyrItalic, setInSyllables } from "./lyrics-syll"
import type { Rec } from "./lyrics-streams"
import { SOLO_WORDS, staffLabel, TEMPO_REM, textColumns } from "./marks-nav"
import { absorbOrphans, DIRECTION_RE, DYN, fontLines, fontRuns, INSTR_RE, joinApostrophes, liftDots, type Meta, REMARK, TEMPO_WORDS, tempoLine, unread } from "./marks-text"
import { Chord, type Ev, findMultirests, type Head, nearestStaff, Rest } from "./music"
import type { G } from "./page"
import { cmpKey, isAlpha, isDigit, isUpper, maxKey, minKey, pyRe, rstrip, sorted, strip, truthy } from "./py"
import type { Measure, System } from "./score"
import { CYR_ONLY, fixScript, type Line, textLines, Token } from "./text"

export type { Meta }
/** Підпис стану: [висота, x, текст, роль голосу]. */
export type LabelItem = [number, number, string, string | null]

type Cls = "chord" | "rest" | "both"
const isChord = (e: Ev): e is Chord => e instanceof Chord
const last = <T>(a: readonly T[]): T => a[a.length - 1]
const cut = (s: string, n: number) => [...s].slice(0, n).join("")
const firstUpper = (s: string) => isUpper([...s].slice(0, 1).join(""))
const isLetterLab = (g: G) => (g.lab ?? "").startsWith("t:") && isAlpha(g.lab!.slice(2))
const uniq = (a: string[]) => [...new Set(a)]
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length

/** Події системи (на стані si), крупні, за x. */
export function eventsOf(sysm: System, si: number | null = null, cls: Cls = "chord"): Ev[] {
  const out: Ev[] = []
  for (const m of sysm.measures) {
    for (const [k, evs] of m.events) {
      if (si !== null && k !== si) continue
      for (const e of evs) {
        const ok = cls === "chord" ? e instanceof Chord : cls === "rest" ? e instanceof Rest : e instanceof Chord || e instanceof Rest
        if (ok && e.size > 0.9) out.push(e)
      }
    }
  }
  return sorted(out, (e) => e.x)
}

const sameT = (c: Ev, e: Ev) => c.t == null || e.t == null || dEq(c.t, e.t)

/** Відтінок НАД станом у два голоси — відтінок верхнього голосу: нота першого голосу в ту саму мить. */
export function upperTwin(e: Ev, evs: Ev[], sp: number): Ev {
  if (!(e instanceof Chord) || (e.voice || 0) !== 1) return e
  const up = evs.filter((c) => c instanceof Chord && (c.voice || 0) === 0 && c.part === e.part && Math.abs(c.x - e.x) <= 1.5 * sp && sameT(c, e))
  return up.length ? minKey(up, (c) => Math.abs(c.x - e.x)) : e
}

/** Знак над станом — верхньому голосу, під станом — нижньому: нота потрібного голосу (want: 0 чи 1) в ту саму мить. */
export function voiceTwin(e: Ev, evs: Ev[], sp: number, want: number): Ev {
  if (!(e instanceof Chord) || (e.voice || 0) === want) return e
  const tw = evs.filter((c) => c instanceof Chord && (c.voice || 0) === want && c.part === e.part && Math.abs(c.x - e.x) <= 1.5 * sp && sameT(c, e))
  return tw.length ? minKey(tw, (c) => Math.abs(c.x - e.x)) : e
}

function addArt(e: Ev, name: string) {
  if (!Array.isArray(e.art) || !e.art.length) e.art = []
  if (!e.art.includes(name)) e.art.push(name)
}

/** Пара станів (аколада, підпис між станами): множина пар у порядку появи. */
function addPair(sysm: System, key: "grand" | "braced", a: number, b: number) {
  const arr: [number, number][] = (sysm[key] ??= [])
  if (!arr.some((p) => p[0] === a && p[1] === b)) arr.push([a, b])
}

function pushTo<K, V>(m: Map<K, V[]>, k: K, v: V) {
  if (!m.has(k)) m.set(k, [])
  m.get(k)!.push(v)
}

/** Ряди слів, які співає нота (lyr: ряд → склад). */
function rowsOf(c: Ev): Set<number> {
  const out = new Set<number>()
  const m = c.lyr as Map<number, string | null> | undefined
  if (m) for (const [k, v] of m) if (truthy(v)) out.add(k)
  return out
}
const minus = (a: Set<number>, b: Set<number>) => [...a].some((k) => !b.has(k))

type When = [number, Dur] | null
const cmpWhen = (a: [number, Dur], b: [number, Dur]) => (a[0] !== b[0] ? a[0] - b[0] : dCmp(a[1], b[1]))
const eqWhen = (a: When, b: When) => a !== null && b !== null && a[0] === b[0] && dEq(a[1], b[1])

const DYN_WORDS = ["p", "pp", "ppp", "mp", "mf", "f", "ff", "fff", "sf", "sfz", "fp", "sp", "spp", "sfp"]
const WORD_CH = pyRe("\\w")
const SOLO_START = pyRe("^(solo|soli|tutti|coro)\\b", "i")
const SOLO_START_ALL = pyRe("^(solo|soli|tutti|coro|соло|хор|все)\\b", "i")
const VOICE_LETTER = /^([SATBСАТБВ]|Bar|Бар|I{1,3}|IV)[.]?$/u
const ROMAN = /^(I{1,3}|IV|[12])[.]?$/u
const INITIALS = /^([А-ЯЁІЇЄA-Z]\.\s?){1,3}([А-ЯЁІЇЄA-Z][а-яёіїєa-z’'-]+)?\.?$/u
const dynOf = (lab: string | null) => (lab !== null && Object.prototype.hasOwnProperty.call(DYN, lab) ? DYN[lab] : null)

type HRec = { e0: Ev; e1: Ev; t0: When; t1: When; form: string; one: boolean; end_was?: unknown; open_was?: unknown }
type Cur = { st: Staff; up: boolean; d: number; base: number; px0: number; word: string; toks: Token[]; order: Staff[] }

export function place(systems: System[], pages: G[][], problems: string[], notesOut: string[], meta: Meta) {
  const streams = systems.length ? (systems[0]._streams as [Rec[], unknown] | null | undefined) : null
  const recs: Rec[] = streams ? streams[0] : [] // рядки слів (lyrics.place): потрібні ті, що над станом
  pages.forEach((gs, pno) => {
    const ss = systems.filter((s) => s.page === pno)
    if (!ss.length) return
    const staves = ss.flatMap((s) => s.staves)
    // верх стану разом із рядками слів, надрукованими над ним: написи (rit., темп, розділ) стоять вище цих рядків
    const uptop = new Map<Staff, number>()
    for (const r of recs) {
      if (r.kind === "above" && ss.includes(r.sys)) {
        const st = r.sys.staves[r.si]
        uptop.set(st, Math.min(uptop.get(st) ?? st.top, r.ln.top))
      }
    }
    const upTop = (st: Staff) => uptop.get(st) ?? st.top
    const staffNear = (g: G) => nearestStaff(staves, g.cy, g.cx)
    const sysOf = (st: Staff) => ss.find((s) => s.staves.includes(st))!
    // Багатотактова пауза (findMultirests): число порожніх тактів над товстою рискою. Раніше не читалась: такт лишався порожнім
    // (один замість N), а число й риска із засічками — залишком. Такт — той, над яким стоїть риска.
    for (const { ds, bar, n, st } of findMultirests(gs, staves)) {
      const sp = st.sp
      const sysm = sysOf(st)
      const si = sysm.staves.indexOf(st)
      const ms = sysm.measures.filter((m) => m.x0 - 0.5 <= bar.cx && bar.cx <= m.x1 + 0.5)
      if (!ms.length) continue
      let m = ms[0]
      for (const q of ms.slice(1)) if (Math.abs((q.x0 + q.x1) / 2 - bar.cx) < Math.abs((m.x0 + m.x1) / 2 - bar.cx)) m = q
      if ((m.events.get(si) ?? []).some((e) => e instanceof Chord)) continue
      m.multirest = n
      for (const g of ds) g.used = "multirest"
      bar.used = "multirest"
      for (const t of gs) {
        // засічки на кінцях риски
        if (!t.used && (t.lab === "r:v" || t.lab === "line") && (Math.abs(t.cx - bar.x0) <= 0.8 * sp || Math.abs(t.cx - bar.x1) <= 0.8 * sp) && t.h <= 3.2 * sp && t.y0 >= st.top - 0.5 * sp && t.y1 <= st.bot + 0.5 * sp) t.used = "multirest"
      }
    }
    // дужка хору, аколада
    for (const g of gs) {
      if (g.used) continue
      if (g.lab === "m:brk.top" || g.lab === "m:brk.bot") {
        const st = staffNear(g)
        if (g.x1 <= st.x0 + 6) g.used = "bracket"
      } else if (g.lab === "m:bar.hl") {
        const st = staffNear(g)
        if (g.x1 <= st.x0 + 1.5) g.used = "bracket"
      }
    }
    // дужка одного стану в шрифтовому наборі — контур без підпису: вузький, вищий за стан, впритул ліворуч від нього
    for (const g of gs) {
      if (g.used || g.lab !== null || !(6 <= g.w && g.w <= 12)) continue
      const st = staffNear(g)
      if (5.0 * st.sp <= g.h && g.h <= 7.5 * st.sp && g.y0 < st.top && g.y1 > st.bot && st.x0 - 12 <= g.x0 && g.x0 <= st.x0 + 2) g.used = "bracket"
    }
    for (const g of gs) {
      if (!g.used && g.lab === "x:brace") {
        const st = staffNear(g)
        if (g.x1 <= st.x0 + 2) g.used = "brace"
      }
    }
    // динаміка: до найближчої ноти стану під знаком (у вокальних нотах динаміка стоїть над станом)
    const dynNote = (g: G, st: Staff): Ev | null => {
      const sysm = sysOf(st)
      const evs = eventsOf(sysm, sysm.staves.indexOf(st), "both")
      if (!evs.length) return null
      // відтінок ПІД станом у два голоси — відтінок нижнього голосу
      const low = g.cy > st.bot ? evs.filter((c) => c instanceof Chord && (c.voice || 0) === 1 && Math.abs(c.x - g.cx) <= 3.5 * st.sp) : []
      if (low.length) return minKey(low, (c) => Math.abs(c.x - g.cx))
      let e = minKey(evs, (e) => Math.abs(e.x - g.cx))
      if (Math.abs(e.x - g.cx) > 6 * st.sp) return null
      if (e instanceof Rest) {
        const ex = e.x
        const later = evs.filter((c) => c instanceof Chord && c.x >= ex)
        if (!later.length) return null
        e = later[0]
      }
      return g.cy < st.top ? upperTwin(e, evs, st.sp) : e
    }
    // Відтінок у ноти один. Два РІЗНІ відтінки, що прийшли до однієї ноти, — зауваження.
    const dynSet = new Map<object, string>()
    const dynTwo: [Ev, string, string][] = []
    const setDyn = (e: Ev, val: string) => {
      const old = dynSet.get(e)
      if (old !== undefined && old !== val) dynTwo.push([e, old, val])
      e.dyn = val
      dynSet.set(e, val)
    }
    const cand: [number, G, Staff, Staff | null][] = []
    for (const g of gs) {
      if (g.used || dynOf(g.lab) === null) continue
      const below = staves.filter((st) => st.top > g.cy - 1 && st.x0 - 5 <= g.cx && g.cx <= st.x1 + 5)
      const above = staves.filter((st) => st.bot < g.cy + 1 && st.x0 - 5 <= g.cx && g.cx <= st.x1 + 5)
      const lo = below.length ? minKey(below, (s) => s.top - g.cy) : null
      const hi = above.length ? minKey(above, (s) => g.cy - s.bot) : null
      const st = lo !== null && (hi === null || lo.top - g.cy <= g.cy - hi.bot + 2 * staves[0].sp) ? lo : hi
      if (st === null) continue
      cand.push([Math.abs(st === lo ? st.top - g.cy : g.cy - st.bot), g, st, st === lo ? hi : lo])
    }
    // Два відтінки стовпчиком з одного боку стану: ближній — його, дальній — стану з іншого боку знака.
    const got = new Map<object, [Staff, boolean]>()
    let stacked = 0
    let nohome = 0
    // «sp» / «spp» (subito piano): «s» набрана окремим знаком (x:dyn.s) упритул ліворуч від «p» / «pp»; формат і звук знають «sp», «spp»
    // (після «s» одразу тихо). Раніше «s» лишалась знаком без місця, а відтінок писався простим «p».
    const sBefore = (g: G) => gs.filter((h) => h.lab === "x:dyn.s" && !h.used && Math.abs(h.cy - g.cy) <= 2.5 && h.x0 < g.x0 && g.x0 - h.x1 >= -3.0 && g.x0 - h.x1 <= 2.5)
    const dynVal = (g: G): string => {
      const v = dynOf(g.lab)!
      return (v === "p" || v === "pp") && sBefore(g).length ? "s" + v : v
    }
    const eatS = (g: G) => {
      for (const h of sBefore(g)) h.used = "dyn"
    }
    for (const [, g, st0, other0] of sorted(cand, (c) => c[0])) {
      let st = st0
      let other = other0
      let e = dynNote(g, st)
      // Відтінок між двома станами дістається найближчому знизу, а в нижнього стану на цій вертикалі — пауза й далі нот у рядку немає
      // (або найближча нота далі за 6 проміжків): відтінок лишався без місця, хоча просто над ним нота верхнього стану («Бій часів»,
      // «Син Давидів, помилуй мене», «Все повернеться до своїх витоків»: «mp» наприкінці рядка після вилки). Береться інший стан.
      if (e === null && other !== null) {
        e = dynNote(g, other)
        if (e !== null) [st, other] = [other, st]
      }
      if (e === null) continue
      const side = g.cy < st.top
      // той самий відтінок у тієї ж ноти вдруге (над станом і під ним) — той самий знак, не суперечка
      if (dynSet.get(e) === dynVal(g)) {
        eatS(g)
        g.used = "dyn"
        continue
      }
      const prev = got.get(e)
      if (prev !== undefined && prev[0] === st && prev[1] === side) {
        const e2 = other !== null ? dynNote(g, other) : null
        if (e2 === null || got.has(e2)) {
          nohome++
          continue
        }
        setDyn(e2, dynVal(g))
        eatS(g)
        g.used = "dyn"
        got.set(e2, [other!, g.cy < other!.top])
        stacked++
        continue
      }
      setDyn(e, dynVal(g))
      eatS(g)
      g.used = "dyn"
      got.set(e, [st, side])
    }
    if (stacked) notesOut.push(`стр. ${pno + 1}: оттенков, стоящих столбиком над (под) одним станом, — ${stacked}: дальний отдан стану по другую сторону`)
    if (nohome) notesOut.push(`стр. ${pno + 1}: два оттенка столбиком у одного стана, и другого стана рядом нет — ${nohome}: дальний остался без места`)
    // Прикраси над нотою: трель «tr» (з хвилястою лінією праворуч — тією самою трельою), мордент, групето. Знак стоїть над нотою,
    // ширший за голівку (tr — ~2 проміжки, групето — 2): нота — та, чий стовпець лежить під знаком (до 1,2 проміжка від його країв),
    // найближча до нього за висотою (до 7 проміжків). Хвиляста лінія трелі — ланцюжок шматків «x:turn» (ті самі контури, що й у
    // групето, але впритул праворуч від «tr» на його висоті): групето вона не ставить, а входить у трель.
    const ornNote = (g: G): Chord | null => {
      let best: [[number, number], Chord] | null = null
      for (const sysm of ss) {
        for (let si = 0; si < sysm.staves.length; si++) {
          const st = sysm.staves[si]
          if (!(st.top - 9 * st.sp <= g.cy && g.cy <= st.bot + 9 * st.sp)) continue
          for (const e of eventsOf(sysm, si) as Chord[]) {
            const hd = Math.max(g.x0 - e.x, e.x - g.x1, 0)
            if (hd > 1.2 * st.sp) continue
            const ys = [...e.heads.map((h) => h.cy), ...(e.stem !== null ? [e.stem.y0, e.stem.y1] : [])]
            const d = Math.max(Math.min(...ys) - g.cy, g.cy - Math.max(...ys), 0)
            if (d <= 7 * st.sp) {
              const k: [number, number] = [pyRound(hd / (0.5 * st.sp)), d]
              if (best === null || k[0] < best[0][0] || (k[0] === best[0][0] && k[1] < best[0][1])) best = [k, e]
            }
          }
        }
      }
      return best ? best[1] : null
    }
    for (const g of gs.filter((q) => q.lab === "x:trill" && !q.used).sort((a, b) => a.x0 - b.x0)) {
      const e = ornNote(g)
      if (e === null) continue
      const sp = staffNear(g).sp
      addArt(e, "trill")
      g.used = "art"
      let end = g.x1
      for (const w of gs.filter((q) => q.lab === "x:turn" && !q.used && Math.abs(q.cy - g.cy) <= 0.9 * sp && q.x0 >= g.x0).sort((a, b) => a.x0 - b.x0)) {
        if (w.x0 - end <= 1.0 * sp) {
          w.used = "art"
          end = Math.max(end, w.x1)
        }
      }
    }
    // фермати, акценти, арпеджіо
    for (const g of gs) {
      if (g.used) continue
      if (g.lab === "x:turn" || g.lab === "x:mordent") {
        const e = ornNote(g)
        if (e === null) continue
        addArt(e, g.lab === "x:turn" ? "turn" : "mordent")
        g.used = "art"
        continue
      }
      if (g.lab === "m:accent" || g.lab === "x:tenuto") {
        // Акцент буває лише в ноти й стоїть біля самої голівки (чи кінця штиля): нота на його вертикалі, найближча за висотою.
        let best: [number, Chord] | null = null
        for (const sysm of ss) {
          for (let si = 0; si < sysm.staves.length; si++) {
            const st = sysm.staves[si]
            if (!(st.top - 9 * st.sp <= g.cy && g.cy <= st.bot + 9 * st.sp)) continue
            for (const e of eventsOf(sysm, si) as Chord[]) {
              if (Math.abs(e.x - g.cx) > 1.6 * st.sp) continue
              const ys = [...e.heads.map((h) => h.cy), ...(e.stem !== null ? [e.stem.y0, e.stem.y1] : [])]
              const d = Math.max(Math.min(...ys) - g.cy, g.cy - Math.max(...ys), 0)
              if (d <= 3.5 * st.sp && (best === null || d < best[0])) best = [d, e]
            }
          }
        }
        if (best === null) continue
        // Тенуто — коротка риска біля голівки (над нею чи під нею): місце й вибір ноти ті самі, що в акценту
        addArt(best[1], g.lab === "m:accent" ? "accent" : "tenuto")
        g.used = "art"
      } else if (g.lab === "m:fermata" || g.lab === "m:fermata.inv") {
        // Фермата буває й у паузи. Де на одній вертикалі нота одного голосу й пауза іншого, знак — ноті.
        const st = staffNear(g)
        const sysm = sysOf(st)
        const evs = eventsOf(sysm, sysm.staves.indexOf(st), "both")
        if (!evs.length) continue
        let e = minKey(evs, (e) => [pyRound(Math.abs(e.x - g.cx) / (0.5 * st.sp)), e instanceof Rest, Math.abs(e.x - g.cx)])
        if (Math.abs(e.x - g.cx) > 1.6 * st.sp) continue
        if (g.cy < st.top) e = voiceTwin(e, evs, st.sp, 0)
        else if (g.cy > st.bot) e = voiceTwin(e, evs, st.sp, 1)
        addArt(e, "fermata")
        g.used = "art"
      } else if (g.lab === "m:arp") {
        const st = staffNear(g)
        const sysm = sysOf(st)
        const evs = eventsOf(sysm, sysm.staves.indexOf(st))
        const c2 = evs.filter((e) => 0 < e.x - g.cx && e.x - g.cx < 4.5 * st.sp)
        if (c2.length) {
          addArt(minKey(c2, (e) => e.x - g.cx), "arpeggio")
          g.used = "art"
        }
      } else if (g.lab === "m:paren.l" || g.lab === "m:paren.r") {
        // дужки навколо ноти, знака чи паузи на стані — «за бажанням»: у ноти не переносяться
        const st = staffNear(g)
        if (st.top - 4 * st.sp <= g.cy && g.cy <= st.bot + 4 * st.sp && st.x0 <= g.cx && g.cx <= st.x1) {
          g.used = "paren"
          notesOut.push(`стр. ${pno + 1}: знак в скобках (x ${fmt(g.cx, 0)}) — скобки не перенесены`)
        }
      } else if (g.lab === null && !g.used && g.w < 0.75 * staves[0].sp && 1.1 * staves[0].sp < g.h && g.h < 2.4 * staves[0].sp) {
        // дужка без підпису: вузька висока фігура впритул до голівки на її висоті, з парою з іншого боку
        const sp = staffNear(g).sp
        const hd = gs.filter((c) => (c.lab === "m:head.b" || c.lab === "m:head.h" || c.lab === "m:head.w") && Math.abs(c.cy - g.cy) < 0.7 * sp && ((0 <= c.x0 - g.x1 && c.x0 - g.x1 < 1.2 * sp) || (0 <= g.x0 - c.x1 && g.x0 - c.x1 < 1.2 * sp)))
        const pair = gs.filter((o) => o !== g && o.lab === null && !o.used && Math.abs(o.h - g.h) < 0.3 && Math.abs(o.cy - g.cy) < 0.5 && 1.0 * sp < Math.abs(o.cx - g.cx) && Math.abs(o.cx - g.cx) < 3.6 * sp)
        if (hd.length && pair.length) {
          g.used = "paren"
          pair[0].used = "paren"
          notesOut.push(`стр. ${pno + 1}: знак в скобках (x ${fmt(g.cx, 0)}) — скобки не перенесены`)
        }
      }
    }
    // аколада рояля ліворуч від системи (у шрифтовому наборі — цільною фігурою)
    for (const g of gs) if (g.lab === "x:brace" && !g.used && staves.some((st) => g.x1 <= st.x0 + 1.5 * st.sp && g.y0 <= st.bot && g.y1 >= st.top)) g.used = "brace"
    // Тонка висока лінія (до 1 pt завширшки, через стан чи кілька) посеред системи чи біля її правого краю — пунктирна тактова риска
    // «Fine»: словник називає її дужкою за зростом. Сама риска такту стоїть поряд суцільна; пунктирна пара — малюнок кінця п'єси
    for (const g of gs) if (g.lab === "x:brace" && !g.used && g.w <= 1.0 && staves.some((st) => g.x0 > st.x0 + 1.5 * st.sp && g.x1 <= st.x1 + 2 && g.y0 <= st.bot && g.y1 >= st.top)) g.used = "dashbar"
    // Аколада рівно над двома сусідніми станами — рояль (вирішує export.grand_staff). Шматки впритул — одна дужка.
    for (const sysm of ss) {
      const sp = sysm.staves[0].sp
      const br = sorted(gs.filter((g) => g.used === "brace" && g.y1 > sysm.staves[0].top - sp && g.y0 < last(sysm.staves).bot + sp), (g) => g.y0)
      const runs: [number, number][] = []
      for (const g of br) {
        const r = runs.length ? last(runs) : null
        if (r && g.y0 <= r[1] + 1.5 * sp) r[1] = Math.max(r[1], g.y1)
        else runs.push([g.y0, g.y1])
      }
      for (const [y0, y1] of runs) {
        const inn: number[] = []
        sysm.staves.forEach((st, k) => {
          if (y0 - 1.5 * sp <= st.top && st.bot <= y1 + 1.5 * sp) inn.push(k)
        })
        if (inn.length === 2 && inn[1] === inn[0] + 1) addPair(sysm, "braced", inn[0], inn[1])
      }
    }
    // знаки смичка (вниз / вгору) у струнних
    const bows = gs.filter((g) => (g.lab === "x:downbow" || g.lab === "x:upbow") && !g.used)
    // «V» над станом у партії струнних — смичок угору: у файлі є й знаки «вниз»
    if (pages.some((gs2) => gs2.some((g2) => g2.lab === "x:downbow" || g2.lab === "x:upbow"))) {
      for (const g of gs) {
        if (g.used || (g.lab !== "t:v" && g.lab !== "t:V")) continue
        const st = staffNear(g)
        if (!(st.top - 4.5 * st.sp <= g.cy && g.cy <= st.top + 0.3 * st.sp && st.x0 < g.cx && g.cx < st.x1 + 3)) continue
        if (gs.some((h) => h !== g && !h.used && isLetterLab(h) && Math.abs(h.cy - g.cy) < 5 && Math.abs(h.cx - g.cx) < 12)) continue
        bows.push(g)
      }
    }
    // Знак смичка — ноті під ним (свого стану, на своїй вертикалі).
    let lost = 0
    for (const g of bows) {
      g.used = "art"
      const st = staffNear(g)
      const sysm = sysOf(st)
      const evs = eventsOf(sysm, sysm.staves.indexOf(st)).filter((e) => Math.abs(e.x - g.cx) <= 1.6 * st.sp)
      if (!evs.length) {
        lost++
        continue
      }
      const e = minKey(evs, (e) => [Math.abs(e.x - g.cx), e.voice || 0])
      addArt(e, g.lab === "x:downbow" ? "downBow" : "upBow")
    }
    if (lost) notesOut.push(`стр. ${pno + 1}: знаков смычка без ноты под ними — ${lost}, в запись не перенесены`)
    // Крапка стакато: мала крапка, яку не взяла ні крапка подовження (вона праворуч від голівки), ні знак повтору, стоїть НАД
    // або ПІД нотою на вертикалі її стовпця — біля голівки (1–2 пт від неї) або за кінцем штиля. Нота — та, чия крайня голівка
    // (штиль) ближча до крапки на її боці: у двох голосів на одній вертикалі крапка над стовпцем — верхній ноті, під ним — нижній.
    for (const g of gs) {
      if (g.used || g.lab !== "m:dot") continue
      const st = staffNear(g)
      const sp = st.sp
      if (!(st.top - 5.5 * sp <= g.cy && g.cy <= st.bot + 5.5 * sp) || Math.max(g.w, g.h) > 0.55 * sp) continue
      const sysm = sysOf(st)
      let best: [[number, number, number], Ev] | null = null
      for (const e of eventsOf(sysm, sysm.staves.indexOf(st))) {
        if (!(e instanceof Chord)) continue
        const dxs = e.heads.map((h: Head) => Math.abs(h.cx - g.cx))
        if (e.stem) dxs.push(Math.abs(e.stem.cx - g.cx))
        const dx = Math.min(...dxs)
        if (dx > 0.8 * sp) continue
        const top = Math.min(...e.heads.map((h: Head) => h.cy))
        const bot = Math.max(...e.heads.map((h: Head) => h.cy))
        let gap: number
        let headGap: number
        if (g.cy < top) {
          const edge = e.stem && e.dir === "up" ? Math.min(top, e.stem.y0) : top
          gap = edge - g.cy
          headGap = top - g.cy
        } else if (g.cy > bot) {
          const edge = e.stem && e.dir === "down" ? Math.max(bot, e.stem.y1) : bot
          gap = g.cy - edge
          headGap = g.cy - bot
        } else continue
        if (headGap < 0.75 * sp || !(headGap <= 2.4 * sp || (gap >= 0 && gap <= 1.6 * sp))) continue
        const k: [number, number, number] = [Math.min(headGap, Math.abs(gap)), dx, e.voice || 0]
        if (best === null || k[0] < best[0][0] || (k[0] === best[0][0] && (k[1] < best[0][1] || (k[1] === best[0][1] && k[2] < best[0][2])))) best = [k, e]
      }
      if (best === null) continue
      g.used = "art"
      addArt(best[1], "staccato")
    }
    // Пунктирна ліга — «лише для частини куплетів»: між двома сусідніми нотами однієї висоти вона зв'язувальна (з
    // позначкою «пунктирна»), між нотами різної висоти — пунктирна ліга фрази (лише малюється).
    const dashed = gs.filter((g) => g.lab === "arc.dashed" && !g.used)
    let tiedD = 0
    let slurD = 0
    let cueD = 0
    const dashTie = (g: G, st: Staff, sysm: System, evs: Chord[]): [Head, Head] | null => {
      const left = evs.filter((c) => Math.abs(c.x - g.x0) <= 1.6 * st.sp)
      const right = evs.filter((c) => Math.abs(c.x - g.x1) <= 1.6 * st.sp)
      if (!left.length || !right.length) return null
      // Ноти кінців дуги — пара одного голосу зі спільним ступенем, чия голівка ближча до дуги за висотою.
      const pairs: [number, Chord, Chord][] = []
      for (const ca of left) {
        for (const cb of right) {
          if (!(cb.x > ca.x && (ca.voice || 0) === (cb.voice || 0))) continue
          for (const ha of ca.heads) for (const hb of cb.heads) if (ha.step === hb.step) pairs.push([Math.abs(ha.cy - g.cy), ca, cb])
        }
      }
      if (!pairs.length) return null
      const [, a, b] = minKey(pairs, (p) => p[0])
      if (evs.some((c) => a.x < c.x && c.x < b.x && (c.dir === a.dir || !a.dir))) return null
      const common: [Head, Head][] = []
      for (const ha of a.heads) for (const hb of b.heads) if (ha.step === hb.step) common.push([ha, hb])
      // У другої ноти склад є лише в частині рядів: для рядів без складу ліга зв'язувальна.
      const ownTie = (a2: Chord, b2: Chord): boolean => {
        const la2 = rowsOf(a2)
        const lb2 = rowsOf(b2)
        if (!lb2.size || minus(la2, lb2)) return true
        if (la2.size) return false
        const ai = sysm.staves.indexOf(a2.staff)
        for (const m of sysm.measures) {
          const row = (m.events.get(ai) ?? []).filter(isChord)
          if (!row.some((e) => e === b2)) continue
          const all = new Set<number>()
          for (const e of row) if ((e.voice || 0) === (b2.voice || 0)) for (const k of rowsOf(e)) all.add(k)
          return minus(all, lb2)
        }
        return false
      }
      const la = rowsOf(a)
      const lb = rowsOf(b)
      if ((la.size || lb.size) && !ownTie(a, b)) return null
      if (!la.size && !lb.size) {
        // Голос без своїх слів співає слова голосу тексту: ліга пишеться, якщо пишеться в нього.
        const ref = (c: Chord): Chord | null => {
          let best: [[number, number], Chord] | null = null
          for (let sj = 0; sj < sysm.staves.length; sj++) {
            const sx = sysm.staves[sj]
            for (const e of eventsOf(sysm, sj) as Chord[]) {
              if (e === c || Math.abs(e.x - c.x) > 1.5 * st.sp || !rowsOf(e).size) continue
              const d: [number, number] = [sx === st ? 0 : sx.top < st.top ? 1 : 2, Math.abs(sx.top - st.top)]
              if (best === null || cmpKey(d, best[0]) < 0) best = [d, e]
            }
          }
          return best ? best[1] : null
        }
        let ra = ref(a)
        const rb = ref(b)
        if (rb !== null) {
          // нота голосу тексту в першу мить — і без складу (склад у неї мається на увазі): той самий стан і голос
          const twin = (eventsOf(sysm, sysm.staves.indexOf(rb.staff)) as Chord[]).filter((e) => e !== a && Math.abs(e.x - a.x) <= 1.5 * st.sp && (e.voice || 0) === (rb.voice || 0) && e.x < rb.x)
          if (twin.length && (ra === null || ra.staff !== rb.staff || (ra.voice || 0) !== (rb.voice || 0))) ra = minKey(twin, (e) => Math.abs(e.x - a.x))
          const par = ra !== null && ra.heads.some((h1) => rb.heads.some((h2) => h1.step === h2.step))
          if (par && !ownTie(ra!, rb)) return null
        }
      }
      const [ha, hb] = minKey(common, (p) => Math.abs(p[0].cy - g.cy))
      // Спільна висота на різних місцях двох акордів (терції йдуть паралельно) — пунктирна ліга ФРАЗИ.
      if (a.heads.length > 1 && b.heads.length > 1) {
        const ia = a.heads.indexOf(ha)
        const ib = b.heads.indexOf(hb)
        if (ia !== ib && a.heads.length - ia !== b.heads.length - ib) return null
      }
      if (ha.tie || hb.tie_src !== null) return null
      return [ha, hb]
    }
    const dashSlur = (g: G, st: Staff, evs: Chord[]): [Chord, Chord] | null => {
      const left = evs.filter((c) => Math.abs(c.x - g.x0) <= 1.6 * st.sp)
      const right = evs.filter((c) => Math.abs(c.x - g.x1) <= 1.6 * st.sp)
      const vd = (c: Chord) => {
        const ys = [...c.heads.map((h) => h.cy), ...(c.stem !== null ? [c.stem.y0, c.stem.y1] : [])]
        return Math.max(Math.min(...ys) - g.y1, g.y0 - Math.max(...ys), 0)
      }
      const pairs: [number, number, Chord, Chord][] = []
      for (const ca of left) for (const cb of right) if (cb.x > ca.x && (ca.voice || 0) === (cb.voice || 0)) pairs.push([vd(ca) + vd(cb), Math.abs(ca.x - g.x0) + Math.abs(cb.x - g.x1), ca, cb])
      if (!pairs.length) return null
      const best = minKey(pairs, (p) => [p[0], p[1]])
      return [best[2], best[3]]
    }
    for (const g of dashed) {
      const st = nearestStaff(staves, g.cy, g.cx)
      const sysm = sysOf(st)
      const evs = eventsOf(sysm, sysm.staves.indexOf(st)) as Chord[]
      const t = dashTie(g, st, sysm, evs)
      if (t !== null) {
        t[0].tie = true
        t[1].tie_src = t[0]
        t[0].dash_out = true
        t[1].dashed = true
        tiedD++
        g.used = "arc"
        continue
      }
      const s = dashSlur(g, st, evs)
      if (s !== null) {
        s[0].dslur_start = (s[0].dslur_start ?? 0) + 1
        s[1].dslur_end = (s[1].dslur_end ?? 0) + 1
        slurD++
        g.used = "arc"
        continue
      }
      // пунктирна дуга до дрібної ноти (варіант ритму куплету) — разом із нею в основний текст не йде
      const si = sysm.staves.indexOf(st)
      if (sysm.measures.some((m) => (m.events.get(si) ?? []).some((e) => e instanceof Chord && e.size <= 0.9 && g.x0 - 2 * st.sp <= e.x && e.x <= g.x1 + 2 * st.sp))) {
        g.used = "cue"
        cueD++
      }
    }
    if (tiedD) notesOut.push(`стр. ${pno + 1}: пунктирная лига между нотами одной высоты (лига для части куплетов) — записана связующей с пометкой «пунктирная»: ${tiedD}`)
    if (slurD) notesOut.push(`стр. ${pno + 1}: пунктирных лиг фразы (распев для части куплетов) — ${slurD}: записаны пунктирными (только рисуются)`)
    if (cueD) notesOut.push(`стр. ${pno + 1}: пунктирных лиг у мелких нот (вариант ритма куплета) — ${cueD}: вместе с ними в запись не идут`)
    // знак дихання: кома над станом (поза рядками слів) — після найближчої ноти ліворуч
    for (const g of gs) {
      if (g.used || (g.lab !== "t:," && g.lab !== "t:v" && g.lab !== "t:V")) continue
      const st = staffNear(g)
      if (!(st.top - 4.5 * st.sp <= g.cy && g.cy <= st.top + 0.3 * st.sp && st.x0 < g.cx && g.cx < st.x1 + 3)) continue
      if (gs.some((h) => h !== g && !h.used && isLetterLab(h) && Math.abs(h.cy - g.cy) < 5 && Math.abs(h.cx - g.cx) < 12)) continue // поруч букви — це текст
      // кома впритул до цифри на її рядку — перелік («1,2,3.» біля дужки вольти), а не знак дихання
      if (g.lab === "t:," && gs.some((h) => h !== g && (h.lab ?? "").slice(0, 2) === "t:" && isDigit(h.lab!.slice(2)) && h.y1 - 0.45 * h.h < g.y0 && g.y0 < h.y1 + 0.2 * h.h && ((0 <= g.x0 - h.x1 && g.x0 - h.x1 < 0.6 * h.h) || (0 <= h.x0 - g.x1 && h.x0 - g.x1 < 0.6 * h.h)))) continue
      const sysm = sysOf(st)
      const evs = eventsOf(sysm, sysm.staves.indexOf(st)).filter((e) => e.x <= g.cx + 0.5)
      if (!evs.length) continue
      // знак стоїть над станом: у стані на два голоси він записується в ноти верхнього
      addArt(upperTwin(last(evs), evs, st.sp), "breath")
      g.used = "art"
    }
    // вилки: дві лінії, що сходяться → початок і кінець на найближчих нотах стану
    const wedges = sorted(gs.filter((g) => g.lab === "wedge" && !g.used), (g) => [pyRound(g.x0), g.y0])
    const found: [System, Staff, G, Ev[], string][] = []
    let i = 0
    while (i + 1 < wedges.length) {
      const a = wedges[i]
      const b = wedges[i + 1]
      if (Math.abs(a.x0 - b.x0) < 1.0 && Math.abs(a.x1 - b.x1) < 1.0 && Math.abs(a.cy - b.cy) < 8) {
        const st = nearestStaff(staves, (a.cy + b.cy) / 2, a.cx)
        const sysm = sysOf(st)
        const evs = eventsOf(sysm, sysm.staves.indexOf(st))
        // розкривається праворуч (крещендо), якщо верхня лінія піднімається зліва направо
        const up = a.y0 <= b.y0 ? a : b
        const sl = up.extra && Object.keys(up.extra).length ? (up.extra.slope as number | undefined) : undefined
        if (evs.length && sl) {
          found.push([sysm, st, a, evs, sl < 0 ? "<" : ">"])
          a.used = b.used = "hairpin"
        }
        i += 2
      } else i += 1
    }
    // Мить події у своїй системі: (шматок такту за порядком, час у такті).
    const orderOf = new Map<System, Map<Measure, number>>()
    const when = (sysm: System, e: Ev): When => {
      if (!orderOf.has(sysm)) orderOf.set(sysm, new Map(sysm.measures.map((m, k) => [m, k] as [Measure, number])))
      const k = orderOf.get(sysm)!.get(e.part)
      return k === undefined || e.t == null ? null : [k, e.t]
    }
    const put = new Map<string, HRec[]>() // (система, стан) → вилки, вже поставлені на цей стан
    let twin = 0
    let clash = 0
    for (const [sysm, st, a, evs, form] of found) {
      const li = sysm.staves.indexOf(st)
      const e0 = minKey(evs, (e) => Math.abs(e.x - a.x0))
      const e1 = minKey(evs, (e) => Math.abs(e.x - a.x1))
      const t0 = when(sysm, e0)
      const t1 = when(sysm, e1)
      // Вилка над однією вертикаллю — один знак «початок і кінець на цій ноті» («<!», «>!»).
      const one = e0 === e1 || (t0 !== null && t1 !== null && cmpWhen(t1, t0) <= 0)
      // Продовження вилки, розірваної переносом на нову систему, починається раніше першої ноти стану.
      const lead = Math.min(...eventsOf(sysm, li, "both").map((e) => e.x))
      const cont = a.x0 <= st.x0 + 0.5 * st.sp || a.x0 < lead - 1.0 * st.sp
      const lastX = Math.max(...evs.map((e) => e.x))
      // Друга вилка того самого напрямку з тієї самої миті на тому самому стані — вилка іншого голосу.
      const key = `${ss.indexOf(sysm)}:${li}`
      let same: HRec | null = null
      for (const r of put.get(key) ?? []) if (r.e0 === e0 || (t0 !== null && eqWhen(r.t0, t0))) same = r
      if (same !== null) {
        if (same.form !== form) {
          clash++
          continue
        }
        twin++
        // діє та, що коротша
        if (!same.one && (one || (t1 !== null && same.t1 !== null && cmpWhen(t1, same.t1) < 0))) {
          same.e1.hp_end = same.end_was
          same.e1.hp_open = same.open_was
          if (one) {
            same.e0.hp = form + "!"
            same.one = true
            if (same.e0.x >= lastX - 0.5 * st.sp) same.e0.hp_last = true
          } else {
            same.end_was = e1.hp_end ?? false
            same.open_was = e1.hp_open ?? false
            e1.hp_end = true
            e1.hp_open = e1.x >= lastX - 0.5 * st.sp
            same.e1 = e1
            same.t1 = t1
          }
        }
        continue
      }
      const rec: HRec = { e0, e1, t0, t1, form, one }
      pushTo(put, key, rec)
      if (cont) e0.hp_cont = true
      if (one) {
        e0.hp = form + "!"
        if (e0.x >= lastX - 0.5 * st.sp) e0.hp_last = true // остання вертикаль системи: вилка може йти далі
      } else {
        e0.hp = form
        rec.end_was = e1.hp_end ?? false
        rec.open_was = e1.hp_open ?? false
        e1.hp_end = true
        // Вилка, розірвана переносом, набрана двома шматками: перший кінчається біля останньої ноти системи.
        if (e1.x >= lastX - 0.5 * st.sp) e1.hp_open = true
      }
    }
    if (twin) notesOut.push(`стр. ${pno + 1}: вилок, напечатанных второй раз для другого голоса того же стана, — ${twin}: в записи вилка у стана одна`)
    if (clash) notesOut.push(`стр. ${pno + 1}: у двух голосов стана с одной ноты начинаются вилки разного направления — ${clash}: в записи вилка у стана одна, записана верхняя`)
    // підписи голосів ліворуч від стану: S. A. T. B.
    const lines = textLines(gs, staves)
    const typXh = lines.length ? lines.map((l) => l.xh).sort((x, y) => x - y)[Math.floor(lines.length / 2)] : 5.0 // звичайний зріст букв аркуша
    // динаміка буквами й ремарки латиницею (rit., cresc., a tempo) — до найближчої ноти найближчого стану
    const dynAt = new Map<object, Cur>()
    let dynMoved = 0
    let dynLost = 0
    let dynUnder = 0
    const dynPlace = (base: number, px0: number, order: Staff[], skip: Staff[]): [Ev | null, Staff | null] => {
      for (const st of order) {
        if (skip.includes(st)) continue
        if (Math.max(upTop(st) - base, base - st.bot) > 11 * st.sp || !(st.x0 - 5 <= px0 && px0 <= st.x1 + 5)) continue
        const sysm = sysOf(st)
        const evs = eventsOf(sysm, sysm.staves.indexOf(st)).filter(isChord)
        if (!evs.length) continue
        const c = minKey(evs, (c) => Math.abs(c.x - px0))
        if (Math.abs(c.x - px0) <= 3.5 * st.sp || (px0 < evs[0].x && evs[0].x - px0 <= 14 * st.sp && c === evs[0])) return [base < st.top ? upperTwin(c, evs, st.sp) : c, st]
      }
      return [null, null]
    }
    /** Рядок стоїть у смузі написів над верхнім станом системи: його розбере прохід темпу й розділів (нижче). */
    const tempoBand = (ln: Line) => {
      for (let k = 0; k < ss.length; k++) {
        const top = ss[k].staves[0]
        if (upTop(top) - (pno === 0 && k === 0 ? 5.6 : 8.0) * top.sp < ln.base && ln.base < top.top - 0.3 * top.sp && (k === 0 || ln.base > last(ss[k - 1].staves).bot + 2 * top.sp)) return true
      }
      return false
    }
    for (const ln of lines) {
      // Написи одного рядка, що стоять далеко один від одного, — кожен сам по собі, у своєї ноти.
      const phrases: Token[][] = []
      for (const t of ln.tokens) {
        if (!WORD_CH.test(t.text())) continue
        if (phrases.length && t.x0 - last(last(phrases)).x1 <= 3.0 * ln.xh) last(phrases).push(t)
        else phrases.push([t])
      }
      for (const toks of phrases) {
        if (toks.some((t) => t.glyphs.some((g) => g.used))) continue
        let words = toks.map((t) => t.text())
        let joined = words.join(" ")
        const px0 = toks[0].x0
        // відтінок і ремарка набрані курсивом: «p», «m», «f», «a» не відрізнити від кириличних — читаємо латиницею
        if (![...joined].some((ch) => CYR_ONLY.has(ch)) && (!REMARK.test(joined) || SOLO_START.test(joined))) {
          words = words.map((w) => fixScript(w, "lat"))
          joined = words.join(" ")
        }
        // «sp» (subito piano) набрано шрифтом відтінків — відтінок, а не ремарка
        const isDyn = words.length === 1 && DYN_WORDS.includes(words[0])
        if (isDyn) {
          // буква всередині іншого рядка тексту — та, що випала зі слова, а не відтінок
          const y0 = Math.min(...toks[0].glyphs.map((g) => g.y0))
          const y1 = Math.max(...toks[0].glyphs.map((g) => g.y1))
          if (lines.some((o) => o !== ln && o.glyphs.length >= 5 && o.x0 - 1 <= toks[0].x0 && toks[0].x1 <= o.x1 + 1 && Math.min(y1, o.base + 0.3 * o.xh) - Math.max(y0, o.top) > 0.5 * (y1 - y0))) continue
          if (ln.glyphs.some((g) => g.used === "lyric")) continue // буква в рядку слів під нотами
          // буква в рядку слів (поруч у тому самому рядку — текст, а не ремарки): не відтінок
          if (phrases.some((q) => q !== toks && q.length >= 2 && !REMARK.test(q.map((t) => fixScript(t.text(), "lat")).join(" ")))) continue
        }
        // Слово темпу з великої букви й без скорочення — темп, а не ремарка (якщо його візьме прохід написів над системою).
        let isRem =
          REMARK.test(joined) &&
          !(words.every((w) => TEMPO_WORDS.test(strip(w, ".,"))) && firstUpper(words[0]) && !TEMPO_REM.test(joined) && ((pno === 0 && ln.base < ss[0].top) || (!words.some((w) => w.includes(".")) && tempoBand(ln))))
        // заголовок, що починається словом «Хор», «Все», «Соло», — не ремарка: він набраний удвічі крупніше
        if (isRem && pno === 0 && ln.xh >= 1.6 * typXh && words.length >= 2) isRem = false
        if (!(isDyn || isRem)) continue
        // Напис ліворуч від початку стану на його висоті — підпис стану, а не ремарка.
        if (staves.some((st) => st.top - 2 * st.sp <= ln.base && ln.base <= st.bot + 2 * st.sp && last(toks).x1 <= st.x0 + 0.5)) continue
        // «Bar.» над початком стану — теж підпис стану
        if (!isDyn && toks.length === 1 && /^(Bar|Бар)[.]?$/u.test(toks[0].text())) {
          const st = nearestStaff(staves, toks[0].glyphs[0].cy)
          if (toks[0].x1 < st.x0 + 6.5 * st.sp && st.top - 3.6 * st.sp < toks[0].glyphs[0].cy && toks[0].glyphs[0].cy < st.bot + 3.6 * st.sp) continue
        }
        // найближчий стан, у якого під знаком (над знаком) є нота; інакше — наступний за близькістю
        let e: Ev | null = null
        let order = sorted(staves, (s) => Math.max(upTop(s) - (ln.base - 2), ln.base - 2 - s.bot, 0))
        // Темпова ремарка в просвіті між двома системами належить нижній: темп пишуть НАД системою.
        if (isRem && TEMPO_REM.test(joined)) {
          const up = order.filter((s) => s.bot < ln.base).slice(0, 1)
          const dn = order.filter((s) => s.top > ln.base && sysOf(s).staves[0] === s && upTop(s) - ln.base <= 11 * s.sp).slice(0, 1)
          if (up.length && dn.length && sysOf(up[0]) !== sysOf(dn[0]) && last(sysOf(up[0]).staves) === up[0]) order = [dn[0], ...order.filter((s) => s !== dn[0])]
        }
        let st: Staff | null = null
        for (const s of order) {
          st = s
          if (Math.max(upTop(s) - ln.base, ln.base - s.bot) > 11 * s.sp || !(s.x0 - 5 <= px0 && px0 <= s.x1 + 5)) continue
          const sysm = sysOf(s)
          const evs = eventsOf(sysm, sysm.staves.indexOf(s)).filter(isChord)
          if (!evs.length) continue
          let c: Ev = minKey(evs, (c) => Math.abs(c.x - px0))
          // Над станом — верхньому голосу тієї самої вертикалі, і відтінок, і ремарка; ремарка під станом — нижньому.
          if (ln.base < s.top) c = upperTwin(c, evs, s.sp)
          else if (!isDyn && ln.base > s.bot) c = voiceTwin(c, evs, s.sp, 1)
          // Відтінок ПІД станом у два голоси — відтінок нижнього голосу
          if (isDyn && ln.base > s.bot) {
            const low = evs.filter((c2) => (c2.voice || 0) === 1 && Math.abs(c2.x - px0) <= 3.5 * s.sp)
            if (low.length) c = minKey(low, (c2) => Math.abs(c2.x - px0))
          }
          if (Math.abs(c.x - px0) <= (isDyn ? 3.5 : 8) * s.sp || (px0 < evs[0].x && evs[0].x - px0 <= 14 * s.sp && c === evs[0])) {
            e = c
            break
          }
          // «Solo T.» над початком стану — хто співає цей стан: до його першої ноти в системі
          if (!isDyn && SOLO_START_ALL.test(joined) && px0 < s.x0 + 12 * s.sp && px0 < evs[0].x) {
            e = evs[0]
            break
          }
        }
        if (e === null) continue
        let sst = st!
        if (isRem && !isDyn && TEMPO_REM.test(joined)) {
          // Ремарка темпу над паузою, що стоїть за нотою: пишеться в паузи.
          const sy = sysOf(sst)
          const rests = (eventsOf(sy, sy.staves.indexOf(sst), "rest") as Rest[]).filter((r) => !r.measure && !r.hide && !r.mirror)
          if (rests.length) {
            const r = minKey(rests, (r) => Math.abs(r.x - px0))
            if (r.x > e.x && Math.abs(r.x - px0) + 0.5 * sst.sp < Math.abs(e.x - px0)) e = r
          }
        }
        if (isDyn && ln.base < sst.top && sysOf(sst).staves[0] === sst) {
          // Відтінок у просвіті між системами, а в верхнього стану нижньої системи в цьому такті відтінок уже стоїть у
          // іншої ноти: це відтінок другого голосу нижнього стану верхньої системи, набраний ПІД станом.
          const sy = sysOf(sst)
          const ep = e.part
          const same = eventsOf(sy, sy.staves.indexOf(sst)).filter((c) => c.part === ep)
          const ee = e
          const mates = same.filter((c) => c !== ee && c.dyn)
          if (mates.length && !same.some((c) => c.hp || c.hp_end)) {
            const cy = (Math.min(...toks[0].glyphs.map((g) => g.y0)) + Math.max(...toks[0].glyphs.map((g) => g.y1))) / 2.0
            const [e2, st2] = dynPlace(ln.base, px0, order, [sst])
            if (e2 !== null && st2!.bot < cy && sysOf(st2!) !== sysOf(sst) && last(sysOf(st2!).staves) === st2 && cy - st2!.bot <= upTop(sst) - cy + 1.5 * sst.sp && !e2.dyn) {
              e = e2
              sst = st2!
              dynUnder++
            }
          }
        }
        if (isDyn) {
          // Два відтінки один над одним з одного боку стану: ближній — його, дальній — стану з іншого боку знака.
          const cur: Cur = { st: sst, up: ln.base < sst.top, d: Math.max(upTop(sst) - ln.base, ln.base - sst.bot), base: ln.base, px0, word: words[0], toks, order }
          const old = dynAt.get(e)
          if (old !== undefined && old.st === sst && old.up === cur.up) {
            const [near, far] = old.d <= cur.d ? [old, cur] : [cur, old]
            const [e2, st2] = dynPlace(far.base, far.px0, far.order, [sst])
            e.dyn = near.word
            dynSet.set(e, near.word)
            dynAt.set(e, near)
            for (const t of near.toks) for (const g of t.glyphs) g.used = "dyn"
            if (e2 !== null) {
              setDyn(e2, far.word)
              dynAt.set(e2, { ...far, st: st2!, up: far.base < st2!.top, d: Math.max(upTop(st2!) - far.base, far.base - st2!.bot) })
              dynMoved++
              for (const t of far.toks) for (const g of t.glyphs) g.used = "dyn"
            } else {
              dynLost++ // іншого стану поруч немає: знак лишається без місця
              for (const t of far.toks) for (const g of t.glyphs) g.used = null
            }
            continue
          }
          setDyn(e, words[0])
          dynAt.set(e, cur)
        } else {
          if (["p", "pp", "mp", "mf", "f", "ff"].includes(words[0]) && words.length > 1) {
            e.dyn = words[0]
            joined = words.slice(1).join(" ")
          }
          e.txt = e.txt && !(e.txt as string).includes(joined) ? e.txt + " " + joined : joined
        }
        for (const t of toks) for (const g of t.glyphs) g.used = isDyn ? "dyn" : "remark"
      }
    }
    if (dynMoved) notesOut.push(`стр. ${pno + 1}: оттенков, стоящих столбиком над (под) одним станом, — ${dynMoved}: дальний отдан стану по другую сторону`)
    if (dynLost) notesOut.push(`стр. ${pno + 1}: два оттенка столбиком у одного стана, и другого стана рядом нет — ${dynLost}: дальний остался без места`)
    for (const [e, old, nw] of dynTwo) problems.push(`стр. ${pno + 1}: у одной ноты (x ${fmt(e.x, 0)}) два разных оттенка — «${old}» и «${nw}»: в записи место одному`)
    if (dynUnder) notesOut.push(`стр. ${pno + 1}: оттенков между системами, набранных ПОД нижним станом верхней (оттенок его второго голоса), — ${dynUnder}`)
    // Підписи ліворуч від стану: голоси й інструменти. Підпис між двома станами (біля аколади рояля) — обом.
    for (const ln of lines) {
      let toks = ln.tokens.filter((t) => !t.glyphs.some((g) => g.used))
      if (!toks.length) continue
      const st = nearestStaff(staves, toks[0].glyphs[0].cy)
      const sysm = sysOf(st)
      const si = sysm.staves.indexOf(st)
      // буква голосу («С.», «А.») у векторному виданні стоїть і над початком стану, біля ключа; слова — лише ліворуч
      let near = toks.filter((t) => t.x1 < st.x0 + 6.5 * st.sp && VOICE_LETTER.test(t.text()))
      // «A m», «H m» — буквений акорд із просвітом, а не підпис голосу
      near = near.filter((t) => !ln.tokens.some((o) => o !== t && 0 <= o.x0 - t.x1 && o.x0 - t.x1 < 1.6 * ln.xh && CHORD_RE.test(fixScript(rstrip(t.text(), ".") + o.text(), "lat")) && !CHORD_RE.test(fixScript(o.text(), "lat"))))
      // «A. II» над початком стану — один підпис: буква голосу та його номер поруч
      const run = near.slice(0, 1)
      if (near.length) {
        for (const t of toks.slice(toks.indexOf(near[0]) + 1)) {
          if (0 <= t.x0 - last(run).x1 && t.x0 - last(run).x1 < 2.0 * ln.xh && ROMAN.test(t.text())) run.push(t)
          else break
        }
      }
      const leftOf = toks.filter((t) => t.x1 < st.x0 + 0.5)
      toks = leftOf.length ? leftOf : run
      if (!toks.length || toks[0].x0 < st.x0 - 26 * st.sp) continue
      // підпис цілком («Женский хор») чи за словами («Solo B.»)
      const raw = strip(toks.map((t) => t.text()).join(" "))
      for (const grp of staffLabel(raw)[1] !== null ? [toks] : toks.map((t) => [t])) {
        const [role, name] = staffLabel(grp.map((t) => t.text()).join(" "))
        if (name === null) continue
        let sum = 0
        let n = 0
        for (const t of grp) for (const g of t.glyphs) sum += g.cy
        for (const t of grp) n += t.glyphs.length
        const cy = sum / n
        const inside = st.top - 3.6 * st.sp < cy && cy < st.bot + 3.6 * st.sp
        if (role === null && SOLO_WORDS.includes(name)) {
          const evs = eventsOf(sysm, si).filter(isChord)
          if (!(inside && evs.length)) continue
          const e0 = minKey(evs, (c) => c.x)
          e0.txt = e0.txt ? name + " " + e0.txt : name
        } else {
          const labels: Map<number, LabelItem[]> = (sysm.labels ??= new Map())
          if (inside) pushTo(labels, si, [cy, grp[0].x0, name, role] as LabelItem)
          else {
            // між станами: підпис спільної партії (рояль) — обом
            const o = si + (cy > st.bot ? 1 : -1)
            if (!(0 <= o && o < sysm.staves.length) || role !== null) continue
            for (const k of [si, o]) pushTo(labels, k, [cy, grp[0].x0, name, null] as LabelItem)
            addPair(sysm, "grand", Math.min(si, o), Math.max(si, o))
          }
        }
        for (const t of grp) for (const g of t.glyphs) g.used = "label"
        // крапка після букви голосу набрана з просвітом («A .») і потрапляє в інший рядок — вона від того самого підпису
        const lg = last(last(grp).glyphs)
        for (const g of gs) if (g.lab === "t:." && !g.used && 0 <= g.x0 - lg.x1 && g.x0 - lg.x1 < 0.9 * ln.xh && Math.abs(g.y1 - lg.y1) < 1.5) g.used = "label"
      }
    }
    // вольти: цифра під дужкою над станом — такти під дужкою граються на цьому проході
    for (const sysm of ss) {
      const top = sysm.staves[0]
      const sp = top.sp
      // лінія дужки; її короткий кінцевий шматок за формою збігається з додатковою лінійкою — береться і він
      let hl = gs.filter((g) => (g.lab === "r:h" || g.lab === "m:ledger") && !g.used && g.h <= 0.9 && g.w >= 1.5 * sp && top.top - 9 * sp < g.cy && g.cy < top.top - 0.4 * sp && top.x0 - 2 <= g.x0 && g.x0 <= top.x1)
      const hl0 = hl
      hl = hl0.filter((g) => g.lab === "r:h" || hl0.some((o) => o.lab === "r:h" && Math.abs(o.cy - g.cy) < 0.6))
      const vfound: [Token, number[], number, number][] = []
      for (const ln of lines) {
        if (!(top.top - 9 * sp < ln.base && ln.base < top.top - 0.3 * sp)) continue
        // слово, частина знаків якого вже зайнята (цифра вольти впритул до акорду «1G»), — за рештою знаків
        const toks = ln.tokens.filter((t) => !t.glyphs.every((g) => g.used)).map((t) => (!t.glyphs.some((g) => g.used) ? t : new Token(t.glyphs.filter((g) => !g.used))))
        let q = 0
        while (q < toks.length) {
          const tok = toks[q]
          const grp = [tok]
          q++
          if (!/^[1-4]/.test(tok.text())) continue
          // «1, 3» і «1 – 3» набрані з пробілами: цифри й знаки між ними — один напис
          while (q < toks.length && toks[q].x0 - last(grp).x1 < 2.2 * sp && /^[,–-]?\s?[1-4]?[.,]?$/u.test(toks[q].text()) && strip(toks[q].text())) {
            grp.push(toks[q])
            q++
          }
          const m = /^([1-4])((?:[,–-]?\s?[1-4])*)[.,]?$/u.exec(grp.map((t) => t.text()).join(""))
          if (!m) continue
          // цифра всередині напису («Реприза после 3 куплета») — не номер вольти
          const li = toks.indexOf(grp[0])
          const cyr = (t: Token) => count(t.text(), /[а-яёіїєА-ЯЁІЇЄ]/gu) >= 2
          if (li > 0 && cyr(toks[li - 1]) && grp[0].x0 - toks[li - 1].x1 < 3 * sp) continue
          const seg = hl.filter((g) => g.x0 - 1.0 <= tok.x0 && tok.x0 <= g.x1 && 0 < tok.glyphs[0].y0 - g.cy + 1.0 && tok.glyphs[0].y0 - g.cy + 1.0 < 3.5 * sp)
          if (!seg.length) continue
          // цифра стоїть біля лівого кінця лінії або одразу за стоячим гачком дужки
          const hook = gs.filter((g) => g.lab === "r:v" && Math.abs(g.y0 - seg[0].cy) < 1.0 && 0 <= tok.x0 - g.cx && tok.x0 - g.cx < 2.2 * sp && g.h < Math.max(4.6 * sp, top.top - seg[0].cy + 1.0))
          if (!(tok.x0 - seg[0].x0 <= 3.5 * sp || hook.length)) continue
          const ns = [parseInt(m[1], 10)]
          for (const mm of (m[2] || "").matchAll(/([,–-]?)\s?([1-4])/gu)) {
            const d = parseInt(mm[2], 10)
            if (mm[1] === "–" || mm[1] === "-") for (let v = last(ns) + 1; v <= d; v++) ns.push(v)
            else ns.push(d)
          }
          tok.more = grp.slice(1).flatMap((t) => t.glyphs)
          vfound.push([tok, ns, seg[0].cy, hook.length ? Math.max(...hook.map((g) => g.cx)) : seg[0].x0]) // гачок — ближній до цифри
        }
      }
      const vs = sorted(vfound, (t) => t[0].x0)
      for (let k = 0; k < vs.length; k++) {
        const [tok, n, y, xs] = vs[k]
        const row = sorted(hl.filter((g) => Math.abs(g.cy - y) < 0.6 && g.x1 > xs + 1.0 && g.x0 > xs - 1.5), (g) => g.x0) // лінія цієї вольти, а не тієї, що скінчилась ліворуч
        let x1 = xs
        for (const g of row) {
          if (g.x0 - x1 > 1.2 * sp) break
          x1 = Math.max(x1, g.x1)
        }
        if (k + 1 < vs.length && Math.abs(vs[k + 1][2] - y) < 1.0) x1 = Math.min(x1, vs[k + 1][3] - 0.3)
        let hit = false
        for (const meas of sysm.measures) {
          const c = (Math.max(meas.x0, top.x0) + Math.min(meas.x1, top.x1)) / 2
          if (xs - 0.5 * sp <= c && c <= x1 + 0.5 * sp) {
            meas.ending = [...new Set([...((meas.ending as number[] | undefined) ?? []), ...n])].sort((p, q) => p - q)
            hit = true
          }
        }
        if (!hit) continue
        for (const g of [...tok.glyphs, ...((tok.more as G[] | undefined) ?? [])]) g.used = "volta"
        for (const g of row) if (g.x0 < x1 + 0.5) g.used = "volta"
        const rx1 = Math.max(...row.map((g) => g.x1), x1)
        for (const g of gs) if ((g.lab === "r:h" || g.lab === "m:ledger") && !g.used && g.h <= 0.9 && Math.abs(g.cy - y) < 0.6 && xs - 1.5 * sp <= g.x0 && g.x1 <= x1 + 0.8) g.used = "volta" // короткий початковий шматок лінії дужки
        for (const g of gs) if (g.lab === "r:v" && !g.used && xs - 0.8 <= g.cx && g.cx <= rx1 + 0.8 && g.y0 - y > -0.5 && Math.abs(g.y0 - y) < 1.0 + 4.6 * sp && g.y1 - y < Math.max(4.6 * sp, top.top - y + 0.8 * sp)) g.used = "volta" // гачки дужки
      }
      // продовження вольти з попередньої системи: лінія без цифри від початку системи
      const ki = systems.indexOf(sysm)
      const prev = ki > 0 ? systems[ki - 1] : null
      const carry = prev !== null && prev.measures.length ? (last(prev.measures).ending as number[] | undefined) : undefined
      if (carry && carry.length && sysm.measures.length) {
        const fm = sysm.measures[0]
        const rest = sorted(hl.filter((g) => !g.used && g.w >= 3 * sp && g.x0 <= Math.max(fm.x0, top.x0) + 0.35 * (fm.x1 - fm.x0)), (g) => g.x0)
        if (rest.length) {
          const y = rest[0].cy
          const xs = rest[0].x0
          const row = sorted(hl.filter((g) => !g.used && Math.abs(g.cy - y) < 0.6 && g.x1 > xs), (g) => g.x0)
          let x1 = xs
          for (const g of row) {
            if (g.x0 - x1 > 1.2 * sp) break
            x1 = Math.max(x1, g.x1)
          }
          const nxt = vs.filter((f) => Math.abs(f[2] - y) < 1.0 && f[3] > xs).map((f) => f[3])
          if (nxt.length) x1 = Math.min(x1, Math.min(...nxt) - 0.3)
          let hit = false
          for (const meas of sysm.measures) {
            const c = (Math.max(meas.x0, top.x0) + Math.min(meas.x1, top.x1)) / 2
            if (xs - 0.5 * sp <= c && c <= x1 + 0.5 * sp && !(meas.ending && meas.ending.length)) {
              meas.ending = [...carry]
              hit = true
            }
          }
          if (hit) {
            for (const g of row) if (g.x0 < x1 + 0.5) g.used = "volta"
            for (const g of gs) if (g.lab === "r:v" && !g.used && xs - 0.8 <= g.cx && g.cx <= x1 + 0.8 && g.y0 - y > -0.5 && g.y1 - y < Math.max(4.6 * sp, top.top - y + 0.8 * sp)) g.used = "volta"
          }
        }
      }
    }
    // переходи: D.C., D.S. (al Fine / al Coda), Fine, Coda — словами біля стану; сеньо й «ліхтар» — знаками
    for (const ln of lines) {
      if (ln.glyphs.some((g) => g.used)) continue
      const raw = ln.tokens.map((t) => t.text()).join(" ")
      const t = strip(fixScript(raw, "lat").replace(/\s+/gu, " "))
      let j: [string, string | true] | null = null
      const m1 = /^D\.? ?([CS])\.?(?: ?al ?(Fine|Coda))?\.?$/i.exec(t)
      if (m1) j = ["jump", `D.${m1[1].toUpperCase()}.` + (m1[2] ? ` al ${m1[2][0].toUpperCase()}${m1[2].slice(1).toLowerCase()}` : "")]
      else if (/^Fine\.?$/i.test(t)) j = ["fine", true]
      else if (/^(To )?Coda\.?$/i.test(t)) j = [t.toLowerCase().startsWith("to") ? "toCoda" : "codaword", true]
      if (j === null) continue
      const st = nearestStaff(staves, ln.base - 2, (ln.x0 + ln.x1) / 2)
      if (Math.max(st.top - ln.base, ln.base - st.bot) > 12 * st.sp) continue
      const sysm = sysOf(st)
      const cx = (ln.x0 + ln.x1) / 2
      const meas = sysm.measures.find((m) => m.x0 - 1 <= cx && cx <= m.x1 + 1) ?? (cx > sysm.x1 - 5 && sysm.measures.length ? last(sysm.measures) : null)
      if (meas === null) continue
      if (j[0] === "jump") meas.jump = j[1]
      else if (j[0] === "fine") meas.fine = true
      else if (j[0] === "toCoda") meas.toCoda = true
      else meas.codaword = true
      for (const g of ln.glyphs) g.used = "jump"
    }
    // Знаки сеньо й «ліхтаря» тут лише прив'язуються до такту і його краю; що кожен означає — вирішує navigation().
    // Знак стоїть НАД своєю системою: береться найближчий стан НИЖЧЕ знака, і лише коли нижче стану немає — стан згори.
    for (const g of gs) {
      if (g.used || (g.lab !== "m:segno" && g.lab !== "m:coda")) continue
      const near = staves.filter((s) => s.x0 - 8 * s.sp <= g.cx && g.cx <= s.x1 + 3 * s.sp)
      const under = near.filter((s) => g.cy <= s.bot && s.top - g.cy <= 16 * s.sp)
      const st = under.length ? minKey(under, (s) => s.top - g.cy) : near.length ? minKey(near, (s) => g.cy - s.bot) : null
      if (st === null || g.cy - st.bot > 9 * st.sp) continue
      const sysm = sysOf(st)
      if (!sysm.measures.length) continue
      // знак над ключем (лівіше першого такту) — у першого такту системи
      let meas: Measure | null = sysm.measures.find((m) => m.x0 - 3 <= g.cx && g.cx <= m.x1 + 1) ?? null
      if (meas === null && g.cx < sysm.measures[0].x0) meas = sysm.measures[0]
      const lm = last(sysm.measures)
      if (meas === null && lm.x1 < g.cx && g.cx <= lm.x1 + 2 * st.sp) meas = lm // трохи правіше останньої риски
      if (meas === null) continue
      // (вид, x, до лівої риски такту, до правої, чи в правій половині) — усе в проміжках стану
      meas.navs = [...((meas.navs as unknown[] | undefined) ?? []), [g.lab.slice(2), g.cx, (g.cx - meas.x0) / st.sp, (meas.x1 - g.cx) / st.sp, g.cx > (meas.x0 + meas.x1) / 2]]
      g.used = "jump"
    }
    // метроном: нота = число (чи нота = нота) над станом
    for (const g of gs) {
      if (g.used || !(g.lab ?? "").startsWith("x:metro.")) continue
      const st = staffNear(g)
      const row = sorted(gs.filter((h) => !h.used && Math.abs(h.cy - g.cy) < 1.6 * st.sp && 0 <= h.x0 - g.x0 && h.x0 - g.x0 < 12 * st.sp && (h === g || ["x:metro.", "t:", "m:dot"].some((p) => (h.lab ?? "").startsWith(p)))), (h) => h.x0)
      const txt = row.filter((h) => h.lab!.startsWith("t:")).map((h) => h.lab!.slice(2)).join("")
      const mm = /^=([0-9]{2,3})$/.exec(txt)
      const sysm = sysOf(st)
      const meas = sysm.measures.find((m) => m.x0 - 3 * st.sp <= g.x0 && g.x0 <= m.x1) ?? (sysm.measures.length ? sysm.measures[0] : null)
      // «Нота = нота» при зміні розміру: попередня доля дорівнює новій. Пишеться написом темпу того такту, з якого йде
      // новий розмір.
      const metros = row.filter((h) => (h.lab ?? "").startsWith("x:metro."))
      if (metros.length === 2 && strip(txt) === "=") {
        const val = (h: G, nxt: G | null = null) => {
          const dot = row.some((d) => d.lab === "m:dot" && 0 <= d.x0 - h.x1 && d.x0 - h.x1 < 1.5 * st.sp && (nxt === null || d.x1 <= nxt.x0))
          return last(h.lab!.split(".")) + (dot ? "." : "")
        }
        // Такт шукається за самою зміною розміру.
        const allm = systems.flatMap((s) => s.measures)
        const here = sysm.measures.find((m) => m.x0 - 1.0 * st.sp <= metros[0].x0 && metros[0].x0 <= m.x1) ?? (sysm.measures.length ? last(sysm.measures) : null)
        let tgt: Measure | null = null
        if (here !== null) {
          const ii = allm.indexOf(here)
          if (here.new_sig != null && metros[0].x0 < here.x0 + 5.0 * st.sp) tgt = here
          else tgt = allm.slice(ii + 1, ii + 3).find((m) => m.new_sig != null) ?? null
        }
        if (tgt !== null) {
          tgt.tempo_eq = [val(metros[0], metros[1]), val(metros[1])]
          notesOut.push(`стр. ${pno + 1}: знак «нота = нота» (${tgt.tempo_eq[0]} = ${tgt.tempo_eq[1]}) записан темпом такта, с которого идёт новый размер`)
          for (const h of row) h.used = "tempo"
        } else problems.push(`стр. ${pno + 1}: знак «нота = нота» не к чему привязать`)
        continue
      }
      if (meas !== null && mm) meas.bpm = [parseInt(mm[1], 10), last(g.lab!.split(".")) + (row.some((h) => h.lab === "m:dot") ? "." : "")]
      if (txt.includes("=") || row.length > 1) for (const h of row) h.used = "tempo"
    }
    // написи над системою: темп (латиниця) і назва розділу (кирилиця)
    splitGlued(lines, new Set(gs.filter((g) => g.used === "chord" && g.extra && g.extra.font).map((g) => g.extra!.font as string)))
    // «Припев:» ПІД станом — між станом і його ж рядками слів: напис цієї системи, над тим складом, з якого
    // починається приспів. Свої рядки — лише ті, що під станом (до рядків над верхнім станом наступної системи).
    for (let k = 0; k < ss.length; k++) {
      const sysm = ss[k]
      const bot = last(sysm.staves)
      const sp = bot.sp
      const nxtTop = k + 1 < ss.length ? upTop(ss[k + 1].staves[0]) : 1e9
      const own = gs.filter((g) => g.used === "lyric" && bot.bot < g.cy && g.cy < nxtTop - 0.5 * sp) // букви слів під цим станом
      if (!own.length) continue
      const low = Math.max(...own.map((g) => g.y1))
      for (const ln of lines) {
        // …або на висоті самих рядків — збоку від складів
        if (ln.glyphs.every((g) => g.used) || !(bot.bot + 0.3 * sp < ln.base && ln.base < low + 0.3 * sp)) continue
        const tx = cyrItalic(strip(ln.text()))
        if (!SECTION_RE.test(tx)) continue
        let m = sysm.measures.find((m) => m.x0 - 2 * sp <= ln.x0 && ln.x0 <= m.x1)
        if (m === undefined) continue
        const mi = sysm.measures.indexOf(m)
        const xs = [...m.events.values()].flatMap((evs) => evs.filter(isChord).map((e) => e.x))
        if (xs.length && mi + 1 < sysm.measures.length && ln.x0 > Math.max(...xs) + 1.0 * sp) m = sysm.measures[mi + 1]
        m.text = strip(tx, " :.")
        m.text_x = ln.x0
        for (const g of ln.glyphs) g.used = "text"
      }
    }
    for (let k = 0; k < ss.length; k++) {
      const sysm = ss[k]
      const top = sysm.staves[0]
      const sp = top.sp
      // Над станом стоять рядки слів — темп і назва розділу вище них: смуга написів відлічується від верхнього з них.
      const refTop = upTop(top)
      for (const ln of lines) {
        if (ln.glyphs.every((g) => g.used)) continue
        const section = SECTION_RE.test(cyrItalic(strip(ln.text()))) // «Припев» ставлять і вище — над темпом і акордами
        const lim = section && !(pno === 0 && k === 0) ? 16.0 : pno === 0 && k === 0 ? 5.6 : 8.0
        const abovePrev = k === 0 || ln.base > last(ss[k - 1].staves).bot + 2 * sp
        if (!(refTop - lim * sp < ln.base && ln.base < top.top - 0.3 * sp && abovePrev)) continue
        if (chordLine(ln)) continue
        // Шматки рядка, набрані різними шрифтами, — різні написи («Припев:» курсивом і «Живо» жирним).
        const toks0 = ln.tokens.filter((t) => !t.glyphs.every((g) => g.used))
        let runs = fontRuns(toks0, ln.x0)
        // Але ріжеться рядок, лише якщо кожен шматок сам — темп чи назва розділу.
        const strong = (ws: string[]) => tempoLine(ws.join(" ")) !== null || ws.every((w) => TEMPO_WORDS.test(strip(w, ".,"))) || SECTION_RE.test(cyrItalic(strip(ws.join(" "))))
        if (runs.length > 1 && !runs.every(([r]) => strong(r.map((t) => t.text())))) runs = [[toks0, ln.x0]]
        for (const [toks, lx0] of runs) {
          const words = toks.map((t) => t.text())
          if (!words.length || words.some((w) => w.includes("�"))) continue
          let m: Measure | null = sysm.measures.find((m) => m.x0 - 2 * sp <= lx0 && lx0 <= m.x1) ?? (sysm.measures.length ? sysm.measures[0] : null)
          if (m === null) continue
          const tl = tempoLine(words.join(" "))
          if (words.every((w) => TEMPO_WORDS.test(strip(w, ".,"))) || tl) {
            // «Sostenuto» і «(Помірно)» набрані різним шрифтом — два рядки одного напису
            const tx = !tl ? words.join(" ") : tl[0]
            if (tx) {
              // зліва направо; напис у два рядки («Più» над «mosso») — згори вниз
              const bits: [number, number, string, number][] = [...((m.tempo_bits as [number, number, string, number][] | undefined) ?? []), [pyRound(toks[0].x0 / 12.0), ln.base, tx, toks[0].x0]]
              m.tempo_bits = bits
              m.tempo_text = uniq(sorted(bits, (b) => b).map((b) => b[2])).join(" ")
              m.tempo_x = Math.min(...bits.map((b) => b[0])) * 12.0
            }
            if (tl && tl[1] && !m.bpm) m.bpm = [tl[1], null]
          } else if (SECTION_RE.test(cyrItalic(strip(words.join(" "))))) {
            // Напис розділу після останньої ноти такту — про те, що починається далі: до наступного такту.
            const mi = sysm.measures.indexOf(m)
            const xs = [...m.events.values()].flatMap((evs) => evs.filter(isChord).map((e) => e.x))
            if (xs.length && mi + 1 < sysm.measures.length && lx0 > Math.max(...xs) + 1.0 * sp) m = sysm.measures[mi + 1]
            m.text = strip(cyrItalic(words.join(" ")), " :.")
            m.text_x = lx0
            m.text_x1 = Math.max(...toks.map((t) => t.x1))
          } else if (
            DIRECTION_RE.test(words.join(" ")) &&
            words.length <= 9 &&
            !words.some((w) => /[_‐]$|^[-–]$/u.test(w)) &&
            !/[А-ЯЁІЇЄA-Z]\.\s?[А-ЯЁІЇЄA-Z]/u.test(words.join(" ")) &&
            !(pno === 0 && k === 0 && ln.xh >= Math.max(...lines.map((l) => l.xh)) - 0.3) // не підпис з ініціалами й не заголовок
          ) {
            const t = strip(words.join(" ").replace(/\(\s+/gu, "(").replace(/\s+([,.;:)])/gu, "$1"), " .")
            // місце вказівки в такті — як у назви розділу
            if (!m.text) {
              m.text_x = lx0
              m.text_x1 = Math.max(...toks.map((tk) => tk.x1))
            }
            m.text = m.text ? m.text + " " + t : t
          } else continue
          for (const t of toks) for (const g of t.glyphs) g.used = "text"
        }
      }
      // Слово темпу, що стоїть не на початку такту, діє з ноти, над якою стоїть: пишеться темпом події.
      for (let mi = 0; mi < sysm.measures.length; mi++) {
        const m = sysm.measures[mi]
        const bits = m.tempo_bits as [number, number, string, number][] | undefined
        if (!(bits && bits.length) || m.bpm || (pno === 0 && k === 0 && mi === 0)) continue
        const x0 = Math.min(...bits.map((b) => b[3]))
        if (![...m.events.values()].some((evs) => evs.some((e) => e instanceof Chord && e.x < x0 - 1.5 * sp))) continue
        let tgt: Ev | null = null
        for (const li of [...m.events.keys()].sort((p, q) => p - q)) {
          const c3 = m.events.get(li)!.filter((e) => e instanceof Chord && e.x >= x0 - 1.5 * sp)
          if (c3.length) {
            tgt = upperTwin(minKey(c3, (e) => e.x), c3, sp)
            break
          }
        }
        if (tgt !== null) tgt.tempo_text = m.tempo_text
        else if (mi + 1 < sysm.measures.length && !sysm.measures[mi + 1].tempo_text) sysm.measures[mi + 1].tempo_text = m.tempo_text // після останньої ноти такту — наступному такту
        else continue
        m.tempo_text = null
        m.tempo_bits = []
      }
    }
  })
  // заголовок і колонтитул першої та решти сторінок
  pages.forEach((gs, pno) => {
    const ss = systems.filter((s) => s.page === pno)
    const staves = ss.flatMap((s) => s.staves)
    if (!staves.length) return
    const lines = textLines(gs, staves)
    const top = Math.min(...staves.map((st) => st.top))
    const sp = staves[0].sp
    // шапка: усе, що лишилося над першою системою після темпу, акордів і назв розділів
    let head = lines.filter((ln) => ln.base < top - 1.0 * sp && !ln.glyphs.some((g) => g.used))
    head = fontLines(head)
    if (head.length && head[0].fs === undefined) head = joinApostrophes(liftDots(absorbOrphans(head)))
    let aside: Line[] = []
    if (pno === 0 && head.length) {
      // Заголовок — найкрупніший рядок шапки, але не номер у збірнику й не назва інструмента на аркуші партії.
      const big = (l: Line) => l.fs || l.xh
      const mid = (staves[0].x0 + staves[0].x1) / 2
      const ttext = (l: Line) => {
        // крупна кома заголовка, якої немає в словнику форм, — кома
        const ws: string[] = []
        for (const t of l.tokens) {
          let w = ""
          for (const g of t.glyphs) {
            let ch = g.lab && g.lab.startsWith("t:") ? g.lab.slice(2) : g.lab === "r:h" ? "–" : "�"
            if (ch === "�" && g.h < 0.6 * l.xh && g.y0 > l.base - 0.45 * l.xh && g.y1 > l.base + 0.08 * l.xh) ch = ","
            w += ch
          }
          ws.push(w)
        }
        return ws.join(" ").replace(/ ,/g, ",").replaceAll("’’", "”")
      }
      const nums = head.filter((ln) => /^[0-9]{1,4}\s?[а-яa-z]?$/u.test(strip(ln.text())))
      const inst = head.filter((ln) => INSTR_RE.test(strip(ln.text())) && ln.x1 < mid)
      const rest = head.filter((ln) => !nums.includes(ln) && !inst.includes(ln) && count(ln.text(), /[А-Яа-яЁёІіЇїЄєA-Za-z]/gu) >= 2 && !ttext(ln).includes("�"))
      if (rest.length && (nums.length || inst.length)) {
        aside = [...nums, ...inst]
        if (nums.length && big(maxKey(nums, big)) > big(maxKey(rest, big))) meta.number = parseInt(/[0-9]+/.exec(strip(maxKey(nums, big).text()))![0], 10)
        if (inst.length) meta.instrument = strip(inst[0].text()).replace(/\s+/gu, " ")
      }
      // найкрупніший рядок, але не підпис з одних ініціалів
      const initials = (l: Line) => INITIALS.test(strip(ttext(l)))
      const pool = aside.length ? rest : head
      const cands = sorted(pool, big, true)
      const title = cands.find((l) => !initials(l)) ?? cands[0]
      // Заголовок у два рядки: сусідній рядок того самого кегля в тому самому стовпці, середини рядків збігаються.
      let tlines = [title]
      for (const ln of sorted(pool.filter((l) => l !== title), (l) => Math.abs(l.base - title.base))) {
        if (
          tlines.length === 1 &&
          Math.abs(big(ln) - big(title)) <= 0.04 * big(title) &&
          Math.abs(ln.base - title.base) <= (title.fs ? 1.7 * title.fs : 2.6 * title.xh) &&
          Math.abs(ln.x0 + ln.x1 - (title.x0 + title.x1)) / 2 <= 0.1 * Math.max(ln.x1 - ln.x0, title.x1 - title.x0) &&
          !ttext(ln).includes("�") &&
          !ttext(title).includes("�")
        )
          tlines.push(ln)
      }
      tlines = sorted(tlines, (l) => l.base)
      let titleText = tlines.map((l) => strip(ttext(l))).join(" ")
      let titleTop = tlines[0].base
      // «Заголовок» з одних ініціалів («Н. Д.») — підпис автора: справжній заголовок не прочитано.
      if (INITIALS.test(strip(titleText))) {
        tlines = []
        titleText = "�"
        titleTop = -1e9
      }
      // Епіграф: кілька рядків одного кегля стовпчиком лівіше заголовка (лише там, де кегль відомий із PDF).
      const epi = new Set<Line>()
      if (head.every((l) => l.fs !== undefined)) {
        const blocks: Line[][] = []
        for (const l of sorted(head.filter((l) => !tlines.includes(l) && !aside.includes(l) && l.fs), (l) => l.base)) {
          let put = false
          for (const bl of blocks) {
            const q = last(bl)
            if (Math.abs(q.fs! - l.fs!) < 0.3 && Math.abs(q.x0 - l.x0) <= 8 && 0 < l.base - q.base && l.base - q.base <= 2.0 * l.fs!) {
              bl.push(l)
              put = true
              break
            }
          }
          if (!put) blocks.push([l])
        }
        for (const bl of blocks) if (bl.length >= 2 && bl[0].base <= title.base + 0.5 && bl.every((l) => l.x0 < title.x0)) for (const l of bl) epi.add(l)
        if (epi.size) meta.epigraph = sorted(head, (l) => l.base).filter((l) => epi.has(l)).map((l) => l.text()) // у звіт (у відомості не йде)
      }
      // «56. Есть чудный светлый город там.» — номер у збірнику окремо, крапка в кінці назви не потрібна
      const num = /^([0-9]+\s?[а-яa-z]?)\s*[.)]?\s+/u.exec(titleText) ?? /^([0-9]+)\s*[.)]\s*(?=[А-ЯЁІЇЄA-Z])/u.exec(titleText) // «272.О Боже…» — без пробілу
      let t = num ? strip(titleText.slice(num.index + num[0].length)) : strip(titleText)
      if (/[а-яёіїєa-z]{3}\.$/u.test(t)) t = t.slice(0, -1) // не ініціали «Н. Д.»
      if (!t.includes("�")) meta.title_scan = t
      else if (tlines.length) unread(meta, tlines, t)
      if (num) meta.number = isDigit(num[1]) ? parseInt(num[1], 10) : num[1].replaceAll(" ", "")
      let bits: [number, string, boolean][] = [] // шматки напису темпу
      const bitLines: [Line, string][] = [] // рядки-кандидати темпу: той, що не ввійшов у темп, лишається у звіті
      for (const ln of head) {
        if (tlines.includes(ln) || aside.includes(ln) || epi.has(ln)) continue
        const tx = ln.text()
        // Рисочка довготи над буквою («kāds») набрана окремим знаком і читається тире: рядок прочитано не повністю.
        if (ln.glyphs.some((g) => g.lab === "r:h" && g.cy < ln.base - 1.05 * ln.xh)) {
          unread(meta, [ln], tx + " [�]")
          continue
        }
        // невідомі знаки без слів під заголовком — не шапка: рядок лишається в залишку
        if (tx.includes("�") && ln.base > title.base && count(tx, /[0-9А-Яа-яЁёІіЇїЄєA-Za-z]/gu) < 2) {
          ln.not_credit = true
          continue
        }
        if (tx.includes("�") || ln.base < titleTop) {
          if (tx.includes("�")) unread(meta, [ln], tx)
          continue
        }
        // підпис під заголовком — ім'я чи «Обработка…», «Перевод…»; акорд, цифра, одна буква — не підпис
        const half = (staves[0].x0 + staves[0].x1) / 2
        const side = ln.x1 < half ? "left" : ln.x0 > half ? "right" : "middle"
        const ws = ln.tokens.map((tk) => tk.text())
        // Рядок з одних буквених акордів — не підпис і не темп: лишається в залишку.
        if (ws.length && ws.every((w) => CHORD_RE.test(fixScript(w, "lat")))) {
          ln.not_credit = true
          continue
        }
        const latin = ws.every((w) => /^[A-Za-zàèéìòù.,]+$/u.test(w)) && !/[A-Z]\./.test(ws.join(" ")) // італійський термін, не ім'я з ініціалами
        const allTempo = ws.every((w) => TEMPO_WORDS.test(strip(w, ".,")))
        if (ws.length && (allTempo || latin) && firstUpper(ws[0]) && ss.length && ss[0].measures.length) {
          // темп, надрукований вище звичайного місця (над підписами): це темп першого такту, не підпис
          bits.push([ln.x0, ws.join(" "), allTempo])
          bitLines.push([ln, ws.join(" ")])
          continue
        }
        const tl = ss.length && ss[0].measures.length ? tempoLine(tx) : null
        if (tl) {
          const m0 = ss[0].measures[0]
          if (tl[0]) bits.push([ln.x0, tl[0], true])
          if (tl[1] && !m0.bpm) m0.bpm = [tl[1], null]
          continue
        }
        if (/^\(?[0-9]{4}\s?[–—-]?\s?[0-9]{0,4}\)?$/u.test(strip(tx))) {
          // роки життя під ім'ям: «(1945–2012)» — до імені на тому самому боці
          const yrs = tx.match(/[0-9]{4}/g) ?? []
          if (meta[side] && meta[side].length) meta[side][meta[side].length - 1] += ` (${yrs.join("–")})`
          continue
        }
        if (CHORD_RE.test(fixScript(strip(tx), "lat")) || count(tx, /[А-Яа-яЁёІіЇїЄєA-Za-zͰ-Ͽ]/gu) < 2) {
          ln.not_credit = true // грецька назва — теж підпис
          continue
        }
        ;(meta[side] ??= []).push(tx)
      }
      if (bits.length) {
        const m0 = ss[0].measures[0]
        const got = m0.tempo_text as string | null | undefined
        const br = (b: [number, string, boolean]) => b[1].startsWith("(") || b[1].startsWith("[")
        // переклад у дужках доповнює вже знайдений темп; цілий напис вище звичайного місця його не замінює
        if (got && !(got.startsWith("(") || got.startsWith("["))) bits = [[m0.tempo_x ?? 0, got, true], ...bits.filter(br)]
        else if (got) bits = [...bits, [m0.tempo_x ?? 0, got, true]]
        // рядок латиницею без слів темпу — темп, лише якщо іншого напису немає (і тоді один, перший)
        const brs = bits.filter(br)
        let main = bits.filter((b) => !brs.some((x) => x[0] === b[0] && x[1] === b[1] && x[2] === b[2]))
        const strongMain = main.filter((b) => b[2])
        main = strongMain.length ? strongMain : main.slice(0, 1)
        m0.tempo_text = uniq([...sorted(main, (b) => [b[0], b[1], b[2]]), ...sorted(brs, (b) => [b[0], b[1], b[2]])].map((b) => b[1])).join(" ")
      }
      for (const [ln, tx] of bitLines) if (!(((ss[0].measures[0].tempo_text as string | null | undefined) || "") as string).includes(tx)) unread(meta, [ln], tx)
      const dropped = head.filter((ln) => ln.not_credit)
      head = head.filter((ln) => !ln.not_credit)
      // рядок «не підпис», що стоїть вище нижнього рядка шапки, списується разом із шапкою — у звіт
      if (head.length) {
        const mx = Math.max(...head.map((l) => l.base))
        for (const ln of dropped) if (ln.base <= mx + 1.0) unread(meta, [ln], ln.text())
      }
    }
    // На другій і наступних сторінках шапки немає: усе, що лишилося над першою системою, списується, текст із
    // буквами — у зауваження (колонтитул це чи загублені слова).
    if (pno > 0) {
      const norm = (s: string) => s.toLowerCase().replace(/[^а-яёіїєa-z]/gu, "")
      const title = norm(meta.title_scan || "")
      for (const ln of head) {
        const tx = strip(ln.text())
        if (count(tx, /[А-Яа-яЁёІіЇїЄєA-Za-z]/gu) < 2 || ln.glyphs.some((g) => g.used)) continue
        // заголовок, повторений над кожною сторінкою, — колонтитул; усе інше — втрата (ворота)
        if (title && [...norm(tx)].length >= 4 && (title.includes(norm(tx)) || norm(tx).includes(title))) continue
        problems.push(`стр. ${pno + 1}: над первой системой страницы остался неразобранный текст: «${cut(tx, 60)}»`)
      }
    }
    for (const ln of head) for (const g of ln.glyphs) g.used = g.used || "header"
    if (pno === 0 && head.length) {
      const ylim = Math.max(...head.map((ln) => ln.base)) + 1.0
      const eaten = new Counter<string>()
      for (const g of gs) {
        if (!g.used && g.lab !== "m:staff" && (g.y1 <= ylim || (g.y0 < ylim - 1.0 && g.y1 <= ylim + 0.4 * g.h))) {
          g.used = "header" // «Д», «Щ» заголовка стоять нижче рядка
          if ((g.lab && (g.lab.slice(0, 2) === "m:" || g.lab.slice(0, 2) === "x:")) || g.lab === "arc" || g.lab === "wedge" || g.lab === "arc.dashed") eaten.add(g.lab!)
        }
      }
      // Разом із буквами шапка забирає все, що стоїть на її висоті. Нотний знак серед них — привід подивитися.
      if (eaten.size) notesOut.push(`стр. 1: на высоте шапки стоят нотные знаки, они списаны вместе с ней: ${eaten.mostCommon(6).map(([k, v]) => `${k}×${v}`).join(", ")}`)
    }
    // колонтитул: рядки нижче останньої системи та її слів (номер сторінки, назва розділу)
    const bottom = Math.max(...staves.map((st) => st.bot))
    const foot = lines.filter((ln) => ln.base > bottom + 3 * sp && !ln.glyphs.some((g) => g.used))
    if (foot.length) {
      const lst = maxKey(foot, (l) => l.base)
      // Нижній рядок аркуша — колонтитул, але не останній рядок стовпця куплетів: той стоїть у рівній стопці.
      // «Типова висота» рядка — медіана висот його знаків: у рядку, де багато високих знаків (повторні риски «:||», дужки
      // «(3р.)»), вона завищена, і останній рядок куплета не визнавався стопкою — ішов у колонтитул і зникав із тексту
      // куплетів. Вище за сусіда до 1,5 раза дозволено, коли в рядка щонайменше два знаки вищі за 1,4 його висоти.
      const sameHeight = (q: Line, u: Line) => Math.abs(q.xh - u.xh) <= 0.12 * u.xh || (q.xh > u.xh && q.xh <= 1.5 * u.xh && q.glyphs.filter((g) => g.h > 1.4 * u.xh).length >= 2)
      const inStack = (q: Line) => {
        const up = sorted(foot.filter((l) => l.base < q.base - 0.6 && Math.min(l.x1, q.x1) - Math.max(l.x0, q.x0) > 0), (l) => -l.base).slice(0, 2)
        return (
          up.length === 2 &&
          Math.abs(q.base - up[0].base - (up[0].base - up[1].base)) <= 0.15 * (up[0].base - up[1].base) &&
          sameHeight(q, up[0]) &&
          q.base - up[0].base <= 3.6 * q.xh &&
          !/[0-9]{2,3}\s*$|(19|20)[0-9]{2}/u.test(strip(q.text()))
        )
      }
      for (const ln of foot) {
        // рядок поруч із колонтитулом (дата написання під куплетами) — теж не колонтитул, якщо стоїть у стопці куплету
        if (lst.base - ln.base < 2 * sp && ln.glyphs.length <= 40 && !inStack(ln)) {
          for (const g of ln.glyphs) g.used = "footer"
          ;(meta.footers ??= []).push(cut(strip(ln.text()), 60)) // у звіт: перелік колонтитулів переглядається
        }
      }
    }
    // лінійка колонтитула: довга лежача риска біля нижнього (чи верхнього) краю аркуша, далеко від станів
    const width = Math.max(...staves.map((st) => st.x1)) - Math.min(...staves.map((st) => st.x0))
    const top2 = Math.min(...staves.map((st) => st.top))
    for (const g of gs) if ((g.lab === "r:h" || g.lab === "wedge") && !g.used && g.w > 0.6 * width && g.h < 1.5 && (g.cy > bottom + 8 * sp || g.cy < top2 - 10 * sp)) g.used = "footer" // трохи похила лінійка читається «вилкою»
    // куплети, надруковані текстом під нотами: рядки нижче останньої системи, не колонтитул — зберігаються текстом
    const block = sorted(
      lines.filter((ln) => ln.base > bottom + 3 * sp && !ln.glyphs.some((g) => g.used) && ln.glyphs.length >= 2 && !ln.tokens.some((tk) => tk.text().includes("�"))),
      (l) => [l.base, l.x0],
    )
    for (const ln of block) ln.split(null, true) // звичайний текст: слова — і за розбором тексту PDF
    // Ворота: рядок, набраний складами, — слова під нотами; якщо він не ліг на ноти, ряд куплету загублено.
    for (const ln of block) if (setInSyllables(ln)) problems.push(`стр. ${pno + 1}: строка слов с переносами не легла под ноты и осталась текстом: «${cut(ln.text(), 40)}»`)
    if (block.length >= 2 && block.filter((ln) => /[а-яёіїєА-ЯЁІЇЄ]{3}/u.test(ln.text())).length >= 0.7 * block.length) {
      const vt: string[] = (meta.verses_text ??= [])
      vt.push(...(vt.length ? [""] : []), ...textColumns(block.flatMap((ln) => ln.tokens.map((tk) => [tk, ln.base] as [Token, number]))))
      for (const ln of block) for (const g of ln.glyphs) g.used = "verses-text"
    }
  })
}
