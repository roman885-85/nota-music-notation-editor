/**
 * Сторінки → системи → такти → голоси з часом. Тут же ворота перевірки ритму — перенос tools/scan/score.py.
 *
 * Час події не «розпізнається»: у кожному голосі він виходить додаванням тривалостей, а потім звіряється —
 * (1) сума голосу має дати розмір такту; (2) події різних голосів і станів, що стоять на одній вертикалі, мають
 * отримати один і той самий час. Помилка в будь-якій тривалості ламає одну з двох звірок, і такт потрапляє у звіт.
 */
import { attachArcs, type OpenArc } from "./arcs"
import { dAdd, dCmp, dEq, dMax, dStr, dSub, dSum, fmt, isDigits, pyRound, reprInts, type Dur } from "./geom"
import { allBars, findStaves, findSystems, mergeVertical, stableSort, staffBars, Staff } from "./layout"
import { attachAccidentals, attachBeams, attachDots, attachFlags, attachTuplets, buildChords, Chord, findRests, keySignatures, nearestStaff, Rest, useLedgers, type Ev } from "./music"
import { G } from "./page"

export const W64 = 64 // ціла нота в одиницях часу

/** Розмір такту: num/den, довжина в 64-х. */
export class Sig {
  num: number
  den: number
  text: string
  /** подвійний розмір («6/8 9/8»): такт може йти будь-яким із них */
  alts?: Sig[]
  constructor(num: number, den: number, text: string | null = null) {
    this.num = num
    this.den = den
    this.text = text ?? `${num}/${den}`
  }
  get length(): number {
    return (this.num * W64) / this.den
  }
  eq(o: Sig | null | undefined): boolean {
    return o != null && this.num === o.num && this.den === o.den
  }
  toString(): string {
    return this.text
  }
}

export class Measure {
  [k: string]: any
  system: System
  x0: number
  x1: number
  /** номер стану → події */
  events = new Map<number, Ev[]>()
  voices: Record<number, Ev[][]> = {}
  sig: Sig | null = null
  new_sig: Sig | null = null
  key: number | null = null
  new_key: number | null = null
  clefs: { change?: [number, string, number, number][] } = {}
  bar = "single"
  rep_start = false
  rep_end = false
  open_end = false
  open_start = false
  length: Dur | null = null
  pickup = false
  problems: string[] = []
  page: number | null = null
  first_in_system = false
  last_in_system = false
  text: unknown = null
  sys_no = 0
  no_in_sys = 0
  constructor(system: System, x0: number, x1: number) {
    this.system = system
    this.x0 = x0
    this.x1 = x1
  }
}

export class System {
  [k: string]: any
  staves: Staff[]
  page: number
  measures: Measure[] = []
  /** номер стану → ключ на початку системи */
  clefs = new Map<number, string>()
  key: number | null = null
  sig: Sig | null = null
  rep_start_next = false
  opens: OpenArc[] = []
  constructor(staves: Staff[], pageNo: number) {
    this.staves = staves
    this.page = pageNo
  }
  get x0(): number {
    return Math.min(...this.staves.map((t) => t.x0))
  }
  get x1(): number {
    return Math.max(...this.staves.map((t) => t.x1))
  }
  get top(): number {
    return this.staves[0].top
  }
  get bot(): number {
    return this.staves[this.staves.length - 1].bot
  }
}

export const KEY_SHARP_G = [8, 5, 9, 6, 3, 7, 4]
export const KEY_FLAT_G = [4, 7, 3, 6, 2, 5, 1]
/** G8 — скрипковий із вісімкою знизу (тенор): звучить октавою нижче. */
export const CLEFS: Record<string, string> = { "m:clefG": "G", "m:clefF": "F", "m:clefG8": "G8" }
/** зсув ступенів ключових знаків відносно скрипкового */
export const CLEF_SHIFT: Record<string, number> = { G: 0, F: -2, G8: 0 }

/** Ступінь, на якому стоїть знак альтерації. */
export function accStep(g: G, staff: Staff): number {
  const y = g.lab === "m:flat" || g.lab === "m:dflat" ? g.y1 - 0.75 * staff.sp * g.size : g.cy
  return staff.step(y)
}

const isHeadLab = (l: string | null) => l === "m:head.b" || l === "m:head.h" || l === "m:head.w"

/** Одна сторінка → системи з тактами й подіями (без часу). */
export function readPage(gs: G[], scale: number, pageNo: number, problems: string[]): System[] {
  const staves = findStaves(gs, scale)
  if (!staves.length) return []
  const bars = allBars(gs)
  const stems = mergeVertical(gs, "m:stem", "stem")
  const groups = findSystems(staves, bars.filter((v) => !v.loose))
  const [chords, heads] = buildChords(gs, staves, stems, problems)
  attachFlags(gs, chords, problems)
  attachBeams(gs, chords, problems)
  const rests = findRests(gs, staves)
  attachDots(gs, heads, rests, chords, problems)
  attachTuplets(gs, chords, rests, staves, problems)
  const clefGs = new Map<Staff, [G, string][]>()
  for (const g of gs) {
    if (g.lab !== null && g.lab in CLEFS) {
      const st = nearestStaff(staves, g.cy, g.cx)
      if (st.top - 4 * st.sp < g.cy && g.cy < st.bot + 4 * st.sp) {
        const l = clefGs.get(st)
        if (l) l.push([g, CLEFS[g.lab]])
        else clefGs.set(st, [[g, CLEFS[g.lab]]])
      }
    }
  }
  const keys = keySignatures(gs, staves, clefGs, groups)
  const freeAcc = attachAccidentals(gs, heads, staves, problems)
  useLedgers(gs, heads)
  for (const v of stems) {
    if (v.used !== "stem") problems.push(`стр. ${pageNo + 1}: штиль без нот: x ${fmt(v.x, 1)}, y ${fmt(v.y0, 1)}–${fmt(v.y1, 1)}`)
  }
  const opens = attachArcs(gs, chords, staves, problems, pageNo)
  const systems: System[] = []
  const thinWs = bars.filter((v) => v.kind === "thin" && !v.loose).map((v) => v.w).sort((a, b) => a - b)
  const thinW = thinWs.length ? thinWs[Math.floor(thinWs.length / 2)] : 0 // звичайна товщина риски аркуша
  for (const grp of groups) {
    const sysm = new System(grp, pageNo)
    systems.push(sysm)
    const bl = staffBars(grp, bars)
    const sp = grp[0].sp
    const dots = gs.filter((g) => g.lab === "m:repdots" && grp.some((s) => s.top - 1 <= g.cy && g.cy <= s.bot + 1))
    const marks: [number, number, string][] = [] // (x0, x1, вид): single | double | final | rep_end | rep_start | heavy
    for (const b of bl) {
      for (const v of b.lines) for (const g of v.parts) g.used = "bar"
      if (b.x1 <= sysm.x0 + 1.0) continue // біля лівого краю: початок системи чи дужка хору
      if (b.kind === "thin") {
        // Одинока жирна риска без тонкої поруч — межа розділу (у Finale риска «solid»): у записі «heavy».
        const wide = !!thinW && b.x1 - b.x0 >= 3.0 * thinW && b.x1 - b.x0 >= 0.3 * sp
        marks.push([b.x0, b.x1, wide ? "heavy1" : "single"])
      } else if (b.kind === "hl") {
        const d = dots.filter((g) => 0 <= g.x0 - b.x1 && g.x0 - b.x1 < 1.2 * sp)
        for (const g of d) g.used = "rep"
        marks.push([b.x0, b.x1, d.length ? "rep_start" : "heavy"])
      } else {
        const d = dots.filter((g) => 0 <= b.x0 - g.x1 && b.x0 - g.x1 < 1.2 * sp)
        for (const g of d) g.used = "rep"
        marks.push([b.x0, b.x1, d.length ? "rep_end" : "final"])
      }
    }
    const merged: [number, number, string][] = []
    for (const mk of marks) {
      // дві тонкі поруч — подвійна риска; кінець репризи впритул до початку наступної — одна межа
      if (merged.length && mk[0] - merged[merged.length - 1][1] < 0.9 * sp) {
        const a = merged[merged.length - 1]
        if (a[2] === "single" && mk[2] === "single") {
          a[1] = mk[1]
          a[2] = "double"
          continue
        }
        if (a[2] === "rep_end" && mk[2] === "rep_start") {
          a[1] = mk[1]
          a[2] = "rep_both"
          continue
        }
        if (a[2] === "single" && (mk[2] === "rep_start" || mk[2] === "heavy" || mk[2] === "final" || mk[2] === "rep_end")) {
          a[1] = mk[1]
          a[2] = mk[2]
          continue
        }
      }
      merged.push(mk)
    }
    let start = sysm.x0
    let pendingStart = false
    const evx = chords.filter((e) => grp.includes(e.staff)).map((e) => e.x).concat(
      rests.filter((e) => grp.includes(e.staff)).map((e) => e.x),
      gs.filter((g) => isHeadLab(g.lab) && grp.some((s) => s.top - 4 * s.sp <= g.cy && g.cy <= s.bot + 4 * s.sp)).map((g) => g.cx),
    )
    const BAR: Record<string, string> = { single: "single", double: "double", final: "final", heavy: "double", heavy1: "heavy", rep_end: "single", rep_both: "single", rep_start: "single" }
    merged.forEach(([x0, x1, k], qi) => {
      // Знак початку репризи (чи подвійна риска на початку рядка), перед яким немає ні ноти, ні паузи, — не такт
      if ((k === "rep_start" || (qi === 0 && (k === "heavy" || k === "double" || k === "heavy1"))) && !evx.some((x) => start < x && x < x0)) {
        pendingStart = pendingStart || k === "rep_start"
        return
      }
      const m = new Measure(sysm, start, x0)
      m.page = pageNo
      m.rep_start = pendingStart
      pendingStart = false
      m.bar = BAR[k]
      if (k === "rep_end" || k === "rep_both") m.rep_end = true
      if (k === "rep_start" || k === "rep_both") pendingStart = true
      sysm.measures.push(m)
      start = x1
    })
    if (!merged.length || sysm.x1 - merged[merged.length - 1][1] > 2.5 * sp) {
      const m = new Measure(sysm, start, sysm.x1 + 1)
      m.open_end = true
      m.bar = "none"
      m.page = pageNo
      m.rep_start = pendingStart
      sysm.measures.push(m)
    } else if (pendingStart) sysm.rep_start_next = true
    if (sysm.measures.length) {
      sysm.measures[0].first_in_system = true
      sysm.measures[sysm.measures.length - 1].last_in_system = true
    }
    // заголовок станів: ключ, знаки при ключі, розмір
    for (const st of grp) {
      const clefs = stableSort(
        gs.filter((g) => g.lab !== null && g.lab in CLEFS && st.top - 4 * st.sp < g.cy && g.cy < st.bot + 4 * st.sp && st.x0 - 1 <= g.x0 && g.x0 <= st.x1),
        (g) => g.x0,
      )
      for (const g of clefs) {
        g.used = "clef"
        const name = CLEFS[g.lab!]
        if (g.x0 < st.x0 + 3 * st.sp) sysm.clefs.set(st.idx!, name)
        else {
          // зміна ключа посеред стану — діє з наступного такту
          for (const m of sysm.measures) if (m.x0 - 0.5 <= g.cx && g.cx <= m.x1 + 0.5) (m.clefs.change ??= []).push([st.idx!, name, g.cx, g.size])
        }
      }
      // розмір: цифри на стані, одна над одною
      const digs = stableSort(
        gs.filter((g) => !!g.lab && g.lab.startsWith("m:time.") && st.top - 0.5 * st.sp <= g.cy && g.cy <= st.bot + 0.5 * st.sp && st.x0 <= g.x0 && g.x0 <= st.x1),
        (g) => g.x0,
      )
      const cols: G[][] = []
      for (const g of digs) {
        const lastCol = cols[cols.length - 1]
        if (lastCol && g.x0 - lastCol[lastCol.length - 1].x1 < 0.6 * st.sp) lastCol.push(g)
        else cols.push([g])
      }
      for (const col of cols) {
        const tops = stableSort(col.filter((g) => st.step(g.cy) > 4.2), (g) => g.x0)
        const bots = stableSort(col.filter((g) => st.step(g.cy) < 3.8), (g) => g.x0)
        const top = tops.map((g) => g.lab!.slice(7)).join("")
        const bot = bots.map((g) => g.lab!.slice(7)).join("")
        const mid = col.filter((g) => 3.8 <= st.step(g.cy) && st.step(g.cy) <= 4.2)
        let sig: Sig | null = null
        if (mid.length && mid[0].lab === "m:time.C") sig = new Sig(4, 4, "C")
        else if (isDigits(top) && isDigits(bot)) {
          if ([1, 2, 4, 8, 16, 32, 64].includes(parseInt(bot, 10))) sig = new Sig(parseInt(top, 10), parseInt(bot, 10))
          else if (bots.length >= 2 && bots.every((g) => ["2", "4", "8"].includes(g.lab!.slice(7)))) {
            // Два розміри поруч («6/8 9/8»): такти йдуть то одним, то іншим.
            const parts: G[][] = bots.map(() => [])
            for (const g of tops) {
              let bq = 0
              for (let q = 1; q < bots.length; q++) if (Math.abs(bots[q].cx - g.cx) < Math.abs(bots[bq].cx - g.cx)) bq = q
              parts[bq].push(g)
            }
            if (parts.every((p) => p.length)) {
              const alts = parts.map((pg, i) => new Sig(parseInt(pg.map((g) => g.lab!.slice(7)).join(""), 10), parseInt(bots[i].lab!.slice(7), 10)))
              sig = alts[0]
              sig.alts = alts
            }
          }
        }
        if (sig === null) {
          problems.push(`стр. ${pageNo + 1}: размер не прочитан: ${top} / ${bot}`)
          continue
        }
        for (const g of col) g.used = "time"
        const x = Math.min(...col.map((g) => g.x0))
        for (const m of sysm.measures) {
          if (m.x0 - 0.5 <= x && x <= m.x1) {
            if (m.new_sig !== null && !m.new_sig.eq(sig)) problems.push(`стр. ${pageNo + 1}: на станах разный размер`)
            m.new_sig = sig
            break
          }
        }
      }
      // знаки при ключі на початку системи — з keySignatures; зміна посеред системи — вільні знаки одразу за рискою
      if (keys.has(st) && sysm.measures.length) {
        const m0 = sysm.measures[0]
        const kk = keys.get(st)!
        if (m0.new_key !== null && m0.new_key !== kk) problems.push(`стр. ${pageNo + 1}: на станах разные знаки при ключе: ${m0.new_key} и ${kk}`)
        m0.new_key = kk
      }
      const mine = stableSort(
        freeAcc.filter((g) => !g.used && Math.abs(g.size - 1) < 0.12 && st.top - 2.2 * st.sp <= g.cy && g.cy <= st.bot + 2.2 * st.sp && st.x0 <= g.x0 && g.x0 <= st.x1),
        (g) => g.x0,
      )
      const evxs = chords.filter((c) => c.staff === st && c.size > 0.9).map((c) => c.x).concat(rests.filter((r) => r.staff === st).map((r) => r.x)).sort((a, b) => a - b)
      for (const m of sysm.measures.slice(1)) {
        const firstX = evxs.find((x) => x > m.x0 + 0.5) ?? 1e9
        const ks = mine.filter((g) => m.x0 - 0.3 <= g.x0 && g.x0 < Math.min(firstX, m.x1) - 1.0 && g.x0 < m.x0 + 9 * st.sp)
        if (!ks.length) continue
        const real = ks.filter((g) => g.lab !== "m:natural")
        if (new Set(real.map((g) => g.lab)).size > 1) {
          problems.push(`стр. ${pageNo + 1}: смешанные знаки при смене тональности`)
          continue
        }
        const n = real.length ? real.length * (real[0].lab === "m:sharp" ? 1 : -1) : 0
        const clef = sysm.clefs.get(st.idx!) ?? "G"
        const want = (n > 0 ? KEY_SHARP_G : KEY_FLAT_G).slice(0, Math.abs(n))
        const got = real.map((g) => pyRound(accStep(g, st)) - (CLEF_SHIFT[clef] ?? 0))
        if (got.length !== want.length || got.some((v, i) => v !== want[i])) {
          problems.push(`стр. ${pageNo + 1}: знаки без нот за чертой, не похожие на знаки при ключе: ${reprInts(got)} (ключ ${clef})`)
          continue
        }
        for (const g of ks) g.used = "key"
        m.new_key = n
      }
    }
    // події по тактах
    for (const c of chords) if (grp.includes(c.staff)) place(sysm, c, problems, pageNo)
    for (const r of rests) if (grp.includes(r.staff)) place(sysm, r, problems, pageNo)
  }
  for (const sysm of systems) sysm.opens = opens.filter((o) => sysm.staves.includes(o.staff))
  // хвіст системи за останньою рискою без жодної ноти — попередження про зміну ключа, знаків чи розміру на
  // наступному рядку: це не такт
  for (const sysm of systems) {
    const ms = sysm.measures
    if (ms.length > 1 && ms[ms.length - 1].open_end && ![...ms[ms.length - 1].events.values()].some((v) => v.length)) {
      const tail = ms.pop()!
      ms[ms.length - 1].last_in_system = true
      for (const g of gs) {
        if (g.x0 < tail.x0 - 0.5 || !sysm.staves.some((st) => st.top - 3 * st.sp <= g.cy && g.cy <= st.bot + 3 * st.sp)) continue
        if (g.lab === "m:sharp" || g.lab === "m:flat" || g.lab === "m:natural" || (g.lab !== null && g.lab in CLEFS) || (g.lab ?? "").startsWith("m:time.")) g.used = "courtesy"
      }
    }
  }
  // знаки в кінці останнього такту системи, після останньої ноти, — попередження про зміну знаків із наступного рядка
  for (const sysm of systems) {
    if (!sysm.measures.length) continue
    const last = sysm.measures[sysm.measures.length - 1]
    const xs: number[] = []
    for (const evs of last.events.values()) for (const e of evs) xs.push(e.x)
    if (!xs.length) continue
    const mx = Math.max(...xs)
    for (const g of gs) {
      if (g.used || !(g.lab === "m:sharp" || g.lab === "m:flat" || g.lab === "m:natural") || Math.abs(g.size - 1) > 0.12) continue
      if (g.x0 > mx + 1.5 * sysm.staves[0].sp && g.x1 <= last.x1 + 0.5 && sysm.staves.some((st) => st.top - 2.5 * st.sp <= g.cy && g.cy <= st.bot + 2.5 * st.sp)) g.used = "courtesy"
    }
  }
  return systems
}

function place(sysm: System, ev: Ev, problems: string[], pageNo: number) {
  for (const m of sysm.measures) {
    if (m.x0 - 0.3 <= ev.x && ev.x <= m.x1 + 0.3) {
      const l = m.events.get(ev.staff.idx!)
      if (l) l.push(ev)
      else m.events.set(ev.staff.idx!, [ev])
      return
    }
  }
  problems.push(`стр. ${pageNo + 1}: событие вне тактов: ${ev}`)
}

/** Чий знак: 0 — першого голосу (штиль угору, пауза у верхній половині стану), 1 — другого, null — неясно. */
export function pref(e: Ev): 0 | 1 | null {
  if (e instanceof Chord) return e.dir === "up" ? 0 : e.dir === "down" ? 1 : null
  return e.pos >= 4.6 ? 0 : e.pos <= 3.4 ? 1 : null
}

/** Чи є на стані дві події на одній вертикалі (отже, голосів два). */
function facing(evs: Ev[], sp: number): boolean {
  const s = stableSort(evs, (e) => e.x)
  for (let i = 0; i + 1 < s.length; i++) if (s[i + 1].x - s[i].x < 0.45 * sp) return true
  return false
}

/** Пауза — єдина подія свого голосу в такті (судячи зі штилів і половин стану). */
function lonely(rest: Rest, allev: Ev[]): boolean {
  const k = pref(rest)
  if (k === null) {
    const ups = allev.filter((e) => pref(e) === 0)
    const downs = allev.filter((e) => pref(e) === 1)
    return !ups.length || !downs.length
  }
  return !allev.some((e) => e !== rest && pref(e) === k)
}

/**
 * Події частини такту → вертикалі зліва направо. Дві сусідні ноти різних голосів у секунду чи унісон, зсунуті на
 * ширину голівки, — одна вертикаль (так друкують, коли голівки заважають одна одній).
 */
function slotsOf(evs: Ev[], sp: number, reach = 1.4): Ev[][] {
  const slots: Ev[][] = []
  for (const e of stableSort(evs, (e) => e.x)) {
    if (slots.length && e.x - slots[slots.length - 1][0].x <= 0.45 * sp) slots[slots.length - 1].push(e)
    else slots.push([e])
  }
  const out: Ev[][] = []
  for (const s of slots) {
    if (out.length && s.length === 1 && s[0] instanceof Chord && s[0].dir) {
      const b = s[0]
      const prev = out[out.length - 1].filter((a): a is Chord => a instanceof Chord)
      const near = prev.length > 0 && b.x - Math.min(...prev.map((a) => a.x)) <= reach * sp && prev.some((a) => a.heads.some((x) => b.heads.some((y) => Math.abs(x.step - y.step) <= 1)))
      const same = prev.filter((a) => a.dir === b.dir)
      // зсунута нота: у свого голосу на цій вертикалі або ще нічого немає, або нота тієї самої тривалості
      if (near && prev.some((a) => a.dir && a.dir !== b.dir) && (!same.length || (reach > 2 && same.every((a) => dEq(a.dur(), b.dur()))))) {
        out[out.length - 1].push(b)
        continue
      }
    }
    out.push([...s])
  }
  return out
}

/** Той самий знак для другого голосу: спільна пауза чи нота на спільному штилі (унісон; в акорду — нижня нота). */
function mirror<T extends Ev>(e: T, heads: Chord["heads"] | null = null): T {
  const c = Object.assign(Object.create(Object.getPrototypeOf(e)), e) as T
  c.mirror = true
  c.voice = 1
  if (e instanceof Chord) {
    ;(c as unknown as Chord).heads = heads !== null ? heads : [...e.heads]
    c.slur_start = 0
    c.slur_end = 0
    for (const k of ["lyr", "harm", "dyn", "art", "hp", "hp_end", "txt"]) if (k in c) delete (c as Record<string, unknown>)[k]
  }
  return c
}

/**
 * Один прохід по вертикалях. need — скільки тривалостей кожен голос може взяти в іншого (спільні штилі);
 * apply — чи записувати час і голоси в події (інакше лише лік).
 */
function walk(partsSlots: Ev[][], where: string, si: number, need0: [Dur, Dur], apply: boolean): [Ev[][], [Dur, Dur], string[]] {
  const t: [Dur, Dur] = [0, 0]
  const v: [Ev[], Ev[]] = [[], []]
  const probs: string[] = []
  const need: [Dur, Dur] = [need0[0], need0[1]]
  const put = (k: number, e: Ev, st: Dur) => {
    if (apply) {
      e.t = st
      e.voice = k
    }
    v[k].push(e)
  }
  for (const slot of partsSlots) {
    const a = slot.filter((e) => pref(e) === 0)
    const b = slot.filter((e) => pref(e) === 1)
    let sharedRest: Rest | null = null
    for (const e of slot) {
      if (pref(e) !== null) continue
      if (e instanceof Rest && !a.length && !b.length && dEq(t[0], t[1])) {
        sharedRest = e // пауза посередині стану, обидва голоси вільні — спільна
        continue
      }
      if (!a.length && (b.length || dCmp(t[0], t[1]) <= 0)) a.push(e)
      else if (!b.length) b.push(e)
      else probs.push(`${where}, стан ${si + 1}: три события на одной вертикали (x ${fmt(e.x, 0)})`)
    }
    if (sharedRest !== null && !a.length && !b.length) {
      const e = sharedRest
      const st = t[0]
      put(0, e, st)
      if (apply) {
        const m = mirror(e)
        m.hide = true
        m.t = st
        v[1].push(m)
      } else v[1].push(e)
      t[0] = dAdd(t[0], e.dur())
      t[1] = dAdd(t[1], e.dur())
      continue
    }
    for (const lst of [a, b]) {
      if (lst.length > 1) {
        // дві ноти одного голосу на вертикалі з однією тривалістю — один акорд (секунду розведено в боки)
        if (lst.every((e) => e instanceof Chord) && lst.every((e) => dEq(e.dur(), lst[0].dur()))) {
          if (apply) {
            const first = lst[0] as Chord
            first.freeze()
            const all: Chord["heads"] = []
            for (const e of lst as Chord[]) for (const h of e.heads) if (!all.includes(h)) all.push(h)
            first.heads = stableSort(all, (h) => h.step)
            for (const e of lst.slice(1) as Chord[]) {
              e.t = null
              e.voice = null
              e.merged = true
              e.merged_into = first
              first.slur_start += e.slur_start
              first.slur_end += e.slur_end
              e.slur_start = 0
              e.slur_end = 0
            }
          }
          lst.length = 1
        } else probs.push(`${where}, стан ${si + 1}: два события одного голоса на одной вертикали (x ${fmt(slot[0].x, 0)})`)
      }
    }
    const ea = a.length ? a[0] : null
    const eb = b.length ? b[0] : null
    if (ea !== null && eb !== null) {
      // голос, що відстав, мовчав без пауз: його подія починається на цій вертикалі
      const st = dCmp(t[0], t[1]) >= 0 ? t[0] : t[1]
      put(0, ea, st)
      put(1, eb, st)
      t[0] = dAdd(st, ea.dur())
      t[1] = dAdd(st, eb.dur())
    } else if (ea !== null || eb !== null) {
      const k = ea !== null ? 0 : 1
      const e = (ea !== null ? ea : eb)!
      const o = 1 - k
      const st = t[k]
      if (dEq(t[o], t[k]) && dCmp(need[o], e.dur()) >= 0 && dCmp(need[o], 0) > 0) {
        // спільна подія: оригінал — першому голосу (на ньому слова), копія — другому
        need[o] = dSub(need[o], e.dur())
        if (apply) {
          let m: Ev
          if (e instanceof Chord && e.heads.length >= 2) {
            e.freeze()
            let low = e.heads[0]
            for (const h of e.heads) if (h.step < low.step) low = h
            m = mirror(e, [low])
            e.heads = e.heads.filter((h) => h !== low)
          } else {
            m = mirror(e)
            if (e instanceof Rest) m.hide = true
          }
          e.t = st
          e.voice = 0
          m.t = st
          v[0].push(e)
          v[1].push(m)
        } else {
          v[0].push(e)
          v[1].push(e)
        }
        t[0] = dAdd(t[0], e.dur())
        t[1] = dAdd(t[1], e.dur())
      } else {
        put(k, e, st)
        t[k] = dAdd(t[k], e.dur())
      }
    }
  }
  return [v, t, probs]
}

/**
 * Два голоси стану: прохід по вертикалях зліва направо. Повертає ([голос 1, голос 2], [кінець 1, кінець 2], зауваження).
 *
 * Голоси діляться за штилями (угору — перший, униз — другий; пауза — за половиною стану, пауза посередині — спільна).
 * Якщо так обидва голоси дають такт — більше нічого не робиться. Якщо голосу бракує тривалостей, він бере їх із подій
 * іншого голосу, що стоять там, де й йому час вступати: акорд на одному штилі ділиться (верх — першому, низ — другому),
 * одинока нота звучить в обох. Зсунуті вбік ноти (секунда між голосами) — одна вертикаль; у нот із крапкою зсув
 * більший, тож коли такт не сходиться, пробується й широкий зсув.
 */
function walkVoices(partsEvents: Ev[][], sp: number, where: string, si: number, L: Dur | null = null): [Ev[][], [Dur, Dur], string[]] {
  let chosen: [Ev[][], [Dur, Dur]] | null = null
  for (const reach of [1.4, 3.1]) {
    const slots: Ev[][] = []
    for (const evs of partsEvents) slots.push(...slotsOf(evs, sp, reach))
    const [v0, ends] = walk(slots, where, si, [0, 0], false)
    const own: [Dur, Dur] = [dSum(v0[0].map((e) => e.dur())), dSum(v0[1].map((e) => e.dur()))] // свої тривалості голосу (без пропусків)
    const target = L !== null && dCmp(ends[0], L) <= 0 && dCmp(ends[1], L) <= 0 ? L : dMax(ends)
    const need: [Dur, Dur] = [dSub(target, own[0]), dSub(target, own[1])]
    const [, e2, p2] = walk(slots, where, si, need, false)
    const ok = !p2.length && dEq(e2[0], e2[1]) && (L === null || dEq(e2[0], L))
    if (chosen === null || ok) chosen = [slots, need]
    if (ok) break
  }
  return walk(chosen![0], where, si, chosen![1], true)
}

/* ───────────────────────── час у такті і звірки ───────────────────────── */

/** Логічний такт п'єси: одна чи дві частини (такт, розірваний кінцем системи). */
export class Bar {
  [k: string]: any
  parts: Measure[]
  voices: Record<number, Ev[][]> = {}
  length: Dur | null = null
  sig: Sig | null = null
  key: number | null = null
  new_sig: Sig | null = null
  new_key: number | null = null
  pickup = false
  problems: string[] = []
  notes: string[] = []
  index: number | null = null
  short = false
  constructor(parts: Measure[]) {
    this.parts = parts
  }
  get first(): Measure {
    return this.parts[0]
  }
  get last(): Measure {
    return this.parts[this.parts.length - 1]
  }
  where(): string {
    return `стр. ${this.first.page! + 1}, система ${this.first.sys_no + 1}, такт ${this.first.no_in_sys + 1}`
  }
}

/** Голоси й час подій такту; зауваження про ритм, що не сходиться, — у bar.problems. */
export function solveBar(bar: Bar, sig: Sig | null) {
  const L: Dur | null = sig ? sig.length : null
  const sp = bar.first.system.staves[0].sp
  const staffIds = [...new Set(bar.parts.flatMap((p) => [...p.events.keys()]))].sort((a, b) => a - b)
  const raw: Record<number, Ev[][]> = {}
  const ends = new Map<string, Dur>() // «стан|голос» → кінець
  const setEnd = (si: number, k: number, x: Dur) => ends.set(`${si}|${k}`, x)
  for (const si of staffIds) {
    const per: Ev[][] = []
    for (const p of bar.parts) {
      const evs = (p.events.get(si) ?? []).filter((e) => e.size > 0.9)
      for (const e of evs) e.part = p
      per.push(evs)
    }
    const allev = per.flat()
    if (!allev.length) continue
    // пауза на весь такт (ціла — за будь-якого розміру; або пауза завдовжки в такт) стоїть посередині такту, а звучить
    // із його початку: у прохід по вертикалях не йде
    const whole = allev.filter((e): e is Rest => e instanceof Rest && ((dEq(e.base(), W64) && e.dots === 0 && (L === null || !dEq(L, W64) || lonely(e, allev))) || (L !== null && dEq(e.dur(), L) && lonely(e, allev))))
    for (const e of whole) {
      e.measure = true
      if (L) {
        e._base = L
        e.dots = 0
      }
    }
    const restOf = per.map((evs) => evs.filter((e) => !whole.includes(e as Rest)))
    const others = restOf.flat()
    if (whole.length && others.length) {
      // в одного голосу пауза на весь такт, інший співає: решта подій підряд — другий голос
      const r0 = whole[0]
      let k: 0 | 1 | null = pref(r0)
      if (k === null) k = !others.some((e) => pref(e) === 0) ? 0 : !others.some((e) => pref(e) === 1) ? 1 : null
      if (k === null || whole.length > 1 || restOf.some((evs) => facing(evs, sp))) {
        bar.problems.push(`${bar.where()}, стан ${si + 1}: пауза на весь такт при двух занятых голосах (x ${fmt(r0.x, 0)})`)
        k = k === null ? 0 : k
      }
      const seq = restOf.flatMap((evs) => stableSort(evs, (e) => e.x))
      let t: Dur = 0
      for (const e of seq) {
        e.t = t
        e.voice = 1 - k
        t = dAdd(t, e.dur())
      }
      r0.t = 0
      r0.voice = k
      const v: Ev[][] = [[], []]
      v[k] = [r0]
      v[1 - k] = seq
      raw[si] = v
      setEnd(si, k, r0.dur())
      setEnd(si, 1 - k, t)
      continue
    }
    let two = restOf.some((evs) => facing(evs, sp))
    if (!two) {
      const seq: Ev[] = whole.length ? whole.slice(0, 1) : restOf.flatMap((evs) => stableSort(evs, (e) => e.x))
      let t: Dur = 0
      for (const e of seq) {
        e.t = t
        e.voice = 0
        t = dAdd(t, e.dur())
      }
      if (L !== null && dCmp(t, L) > 0 && seq.length > 1) two = true // підряд не вміщаються: голосів два, хоч спільних вертикалей немає
      else {
        raw[si] = [seq]
        setEnd(si, 0, t)
      }
    }
    if (two) {
      const [v, t, probs] = walkVoices(restOf, sp, bar.where(), si, L)
      raw[si] = v
      setEnd(si, 0, t[0])
      setEnd(si, 1, t[1])
      bar.problems.push(...probs)
    }
  }
  if (!ends.size) {
    bar.length = 0
    bar.voices = raw
    return
  }
  const vals = [...ends.values()]
  const full: Dur = L !== null && vals.some((x) => dEq(x, L)) ? L : dMax(vals)
  bar.length = full
  const keys = [...ends.keys()].map((s) => s.split("|").map(Number) as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const [si, k] of keys) {
    const x = ends.get(`${si}|${k}`)!
    if (dCmp(x, full) > 0) bar.problems.push(`${bar.where()}, стан ${si + 1}, голос ${k + 1}: длительностей ${dStr(x)} при такте ${dStr(full)}`)
    else if (dCmp(x, full) < 0 && raw[si][k] && raw[si][k].length) bar.problems.push(`${bar.where()}, стан ${si + 1}, голос ${k + 1}: голос короче такта: ${dStr(x)} из ${dStr(full)}`)
  }
  bar.voices = raw
  // звірка вертикалей між станами: зліва направо час не спадає; на одній вертикалі — один час
  const rawKeys = Object.keys(raw).map(Number).sort((a, b) => staffIds.indexOf(a) - staffIds.indexOf(b))
  for (const p of bar.parts) {
    const pool: Ev[] = []
    for (const si of rawKeys) for (const v of raw[si]) for (const e of v) if (e.part === p && e.t !== null && e.t !== undefined && !e.mirror) pool.push(e)
    const evs = stableSort(pool, (e) => e.x)
    for (let i = 0; i + 1 < evs.length; i++) {
      const a = evs[i]
      const b = evs[i + 1]
      if (a.measure || b.measure) continue
      if (b.x - a.x <= 0.45 * sp) {
        if (!dEq(a.t, b.t)) bar.problems.push(`${bar.where()}: на одной вертикали (x ${fmt(a.x, 0)}) разное время: ${dStr(a.t!)} и ${dStr(b.t!)}`)
      } else if (dCmp(b.t!, a.t!) < 0 && !(a instanceof Rest || b instanceof Rest) && b.x - a.x > 1.4 * sp) {
        bar.problems.push(`${bar.where()}: правее (x ${fmt(a.x, 0)} → ${fmt(b.x, 0)}) время меньше: ${dStr(a.t!)} → ${dStr(b.t!)}`)
      }
    }
    // один час — одна вертикаль: нота, що стоїть помітно осторонь від нот того самого часу, — ознака третього голосу
    // чи хибної тривалості (зсув голівок через секунду — до 1,4 проміжку, з крапкою — до 3)
    const chs = evs.filter((e): e is Chord => e instanceof Chord)
    const byt = new Map<string, Chord[]>()
    for (const e of chs) {
      const key = dStr(e.t!)
      const l = byt.get(key)
      if (l) l.push(e)
      else byt.set(key, [e])
    }
    for (const [t0, es] of byt) {
      if (es.length < 2) continue
      const xs = es.map((e) => e.x).sort((a, b) => a - b)
      const span = xs[xs.length - 1] - xs[0]
      const msg = `${bar.where()}: одно время (${t0}), а ноты стоят на разных вертикалях (x ${fmt(xs[0], 0)} и ${fmt(xs[xs.length - 1], 0)})`
      if (span > 3.3 * sp) bar.problems.push(msg)
      else if (span > 1.6 * sp) {
        const far = es.filter((e) => e.x - xs[0] > 1.6 * sp)
        const base = es.filter((e) => e.x - xs[0] <= 0.45 * sp)
        if (!far.every((e) => base.some((q) => e.heads.some((h) => q.heads.some((g) => Math.abs(h.step - g.step) <= 1))))) bar.problems.push(msg)
      }
    }
  }
}

/**
 * Такт нестандартної довжини, але надрукований так: не менше трьох самостійних голосів (або двох на різних станах)
 * дають одну й ту саму довжину, і жодна звірка не спрацювала.
 */
function agree(bar: Bar): boolean {
  if (bar.problems.length) return false
  const own: number[] = []
  for (const siS of Object.keys(bar.voices)) {
    const si = Number(siS)
    for (const v of bar.voices[si] ?? []) {
      const real = (v ?? []).filter((e) => !e.mirror && !e.measure)
      if (real.length && real.some((e) => e instanceof Chord)) {
        const end = dMax(v.map((e) => dAdd(e.t ?? 0, e.dur())))
        if (dEq(end, bar.length)) own.push(si)
      }
    }
  }
  return own.length >= 3 || new Set(own).size >= 2
}

/** Файл → (такти п'єси, системи, зауваження, сторінки знаків). load(pno) — знаки сторінки й масштаб набору. */
export function readFile(nPages: number, load: (pno: number) => [G[], number]): { bars: Bar[]; systems: System[]; problems: string[]; pages: G[][] } {
  const problems: string[] = []
  const systems: System[] = []
  const pages: G[][] = []
  for (let pno = 0; pno < nPages; pno++) {
    const [gs, scale] = load(pno)
    pages.push(gs)
    systems.push(...readPage(gs, scale, pno, problems))
  }
  for (let k = 0; k + 1 < systems.length; k++) {
    const A = systems[k]
    const B = systems[k + 1]
    const rights = A.opens.filter((o) => o.side === "right")
    const lefts = B.opens.filter((q) => q.side === "left")
    const fits = (o: OpenArc, q: OpenArc): boolean => {
      const li = A.staves.indexOf(o.staff)
      if (q.done || (li >= B.staves.length && B.staves.length !== A.staves.length)) return false
      return !(A.staves.length === B.staves.length && B.staves.indexOf(q.staff) !== li)
    }
    // Спершу зв'язувальні — половини з голівками однієї висоти: у стану з двома голосами половина ліги верхнього
    // голосу зустрічала першою половину нижнього й записувалась із нею лігою фрази.
    for (const o of rights) {
      if (o.head === null) continue
      const q = lefts.find((q) => fits(o, q) && q.head !== null && q.head.step === o.head!.step)
      if (q) {
        o.head.tie = true
        q.head!.tie_src = o.head
        q.done = true
        o.done = true
      }
    }
    for (const o of rights) {
      if (o.done) continue
      for (const q of lefts) {
        if (!fits(o, q)) continue
        if (o.chord !== null && q.chord !== null && (o.head === null || q.head === null || o.head.step !== q.head.step)) {
          o.chord.slur_start += 1
          q.chord.slur_end += 1
          q.done = true
          o.done = true
          break
        }
      }
    }
  }
  for (const sysm of systems) {
    for (const o of sysm.opens) if (!o.done) problems.push(`стр. ${sysm.page + 1}: половина лиги у края системы без пары (x ${fmt(o.arc.x0, 0)})`)
  }
  const bars: Bar[] = []
  let pend: Bar | null = null
  let sig: Sig | null = null
  let key: number | null = null
  let repNext = false
  systems.forEach((sysm, k) => {
    sysm.measures.forEach((m, j) => {
      m.sys_no = k
      m.no_in_sys = j
      if (repNext) {
        m.rep_start = true
        repNext = false
      }
      let b: Bar
      if (pend !== null) {
        pend.parts.push(m)
        b = pend
        pend = null
      } else {
        b = new Bar([m])
        bars.push(b)
      }
      if (m.open_end) pend = b
    })
    if (sysm.rep_start_next) repNext = true
  })
  let alts: Sig[] | null = null // подвійний розмір: такт може йти будь-яким із цих розмірів
  bars.forEach((b, i) => {
    b.index = i
    for (const p of b.parts) {
      if (p.new_sig !== null) {
        const was = alts
        alts = p.new_sig.alts ?? null
        if (sig === null || !p.new_sig.eq(sig) || (alts === null) !== (was === null)) {
          b.new_sig = p.new_sig
          sig = p.new_sig
        }
      }
      if (p.new_key !== null && p.new_key !== key) {
        b.new_key = p.new_key
        key = p.new_key
      }
    }
    b.sig = sig
    b.key = key
    solveBar(b, sig)
    if (alts && alts.length && Object.keys(b.voices).length && sig !== null && !dEq(b.length, sig.length)) {
      let hit = alts.find((a) => dEq(a.length, b.length)) ?? null
      // Останній такт доповнює затакт: його довжина плюс затакт — один із двох розмірів
      if (hit === null && i === bars.length - 1 && i > 0 && Object.keys(bars[0].voices).length && bars[0].sig !== null && dCmp(bars[0].length!, bars[0].sig.length) < 0) {
        hit = alts.find((a) => dEq(a.length, dAdd(b.length!, bars[0].length!)) && !dEq(a.length, sig!.length)) ?? null
      }
      if (hit !== null && !b.problems.length) {
        sig = hit
        b.sig = hit
        b.new_sig = hit
        if (!bars.slice(0, i).some((bb) => bb.notes.some((n) => n.includes("двойной размер")))) {
          b.notes.push(`двойной размер ${alts.map((a) => a.text).join(" + ")}: размер выписан в каждом такте, где он меняется`)
        }
      }
    }
  })
  // затакт і короткі такти
  const closing = (m: Measure) => m.bar === "double" || m.bar === "final" || m.bar === "heavy"
  bars.forEach((b, i) => {
    const L = b.sig ? b.sig.length : null
    if (L === null || dEq(b.length, L) || !Object.keys(b.voices).length) return
    if (dCmp(b.length!, L) < 0) {
      const edge = i === 0 || i === bars.length - 1 || closing(b.last) || b.last.rep_end || b.first.rep_start || (i > 0 && (closing(bars[i - 1].last) || bars[i - 1].last.rep_end)) || (i + 1 < bars.length && bars[i + 1].first.rep_start)
      if (i === 0) b.pickup = true
      else if (edge) {
        b.short = true
        b.notes.push(`короткий такт у границы раздела: ${dStr(b.length!)} из ${dStr(L)}`)
      } else if (agree(b)) {
        b.short = true
        b.notes.push(`${b.where()}: такт короче размера (${dStr(b.length!)} из ${dStr(L)}) — так напечатано: голоса сходятся между собой`)
      } else b.problems.push(`${b.where()}: такт короче размера: ${dStr(b.length!)} из ${dStr(L)}`)
    } else if (agree(b)) b.notes.push(`${b.where()}: такт длиннее размера (${dStr(b.length!)} при ${dStr(L)}) — так напечатано: голоса сходятся между собой`)
    else b.problems.push(`${b.where()}: такт длиннее размера: ${dStr(b.length!)} при ${dStr(L)}`)
  })
  for (const b of bars) problems.push(...b.problems)
  // Ворота: такти, довші чи коротші за розмір, приймаються, коли голоси сходяться між собою («так надруковано»).
  // Але якщо таких тактів багато — хибно прочитано сам розмір або пропущено його зміну.
  const odd = bars.filter((b) => b.notes.some((n) => n.includes("голоса сходятся между собой")))
  if (odd.length >= 3 && odd.length >= 0.25 * bars.length) {
    problems.push(`размер не соответствует тактам: ${odd.length} из ${bars.length} тактов длиннее или короче размера, хотя голоса сходятся, — размер или его смена прочитаны неверно`)
  }
  return { bars, systems, problems, pages }
}
