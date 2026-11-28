/**
 * Знаки сторінки → події нот: голівки на штилях (акорди), прапорці й ребра, крапки, знаки альтерації, паузи —
 * перенос tools/scan/music.py (без дуг: вони в arcs.ts).
 *
 * Усі відстані — в одиницях набору (sp — проміжок стану; ступінь — половина проміжку). Прив'язки знято заміром на
 * виданні (05.10.2026): штиль угору стоїть біля правого краю голівки й кінчається в її центрі; штиль униз — біля
 * лівого краю; крапка — на 1,1–1,3 pt правіше голівки, у ноти на лінії — в сусідньому проміжку; дієз і бекар стоять
 * центром на ноті, бемоль — нижнім краєм на 1,5 ступеня нижче ноти.
 */
import { Frac, fmt, pyRound, reprInts, type Dur } from "./geom"
import { Staff, VLine, stableSort } from "./layout"
import { G, SPACE } from "./page"

export const HEADS: Record<string, "b" | "h" | "w"> = { "m:head.b": "b", "m:head.h": "h", "m:head.w": "w" }
/** Знак альтерації → зміна висоти; попереджувальний знак у дужках одним контуром шрифту — теж. */
export const ACC: Record<string, number> = { "m:sharp": 1, "m:flat": -1, "m:natural": 0, "m:dsharp": 2, "m:dflat": -2, "x:paren.sharp": 1, "x:paren.flat": -1, "x:paren.natural": 0 }

/** Налаштування під набір (run.load): у шрифтовому наборі ліги починаються за крапкою, штиль кінчається біля боку голівки. */
export const settings = {
  /** як далеко від середини голівки починається зв'язувальна ліга */
  TIE_REACH: 1.33,
  /** як далеко від ноти може починатися фразувальна ліга */
  SLUR_REACH: 1.4,
  /** наскільки кінець штиля може не доходити до середини голівки */
  STEM_END: 0.12,
  /** цифра тексту → (скільки нот, замість скількох): у шрифтовому наборі цифра групи — звичайна цифра курсивом */
  TEXT_TUPLETS: {} as Record<string, [number, number]>,
  /** набір: 'corel' — контури видавничого набору, 'font' — PDF, набраний нотними шрифтами (lyrics.STYLE) */
  STYLE: "corel" as "corel" | "font",
}

/** Налаштування під набір файлу (run.load). */
export function useStyle(style: "corel" | "font") {
  settings.STYLE = style
  if (style === "corel") {
    settings.STEM_END = 0.12
    settings.SLUR_REACH = 1.4
    settings.TIE_REACH = 1.33
    settings.TEXT_TUPLETS = {}
  } else {
    settings.STEM_END = 0.24
    settings.SLUR_REACH = 2.6
    settings.TIE_REACH = 1.75
    settings.TEXT_TUPLETS = { "t:3": [3, 2], "t:2": [2, 3], "t:6": [6, 4] }
  }
}

export class Head {
  g: G
  kind: "b" | "h" | "w"
  staff: Staff
  step: number
  acc: number | null = null
  dots = 0
  stems: VLine[] = []
  size: number
  tie_to: Head | null = null
  tie_from: Head | null = null
  twin: Head | null = null
  tie = false
  tie_src: Head | null = null
  alter: number | null = null
  chord: Chord | null = null
  /** до цієї голівки веде (від неї йде) ПУНКТИРНА зв'язувальна ліга («для частини куплетів») */
  dashed = false
  dash_out = false
  /** знаки крапок, прочитані як крапки подовження цієї голівки (attachDots): розбір такту може повернути їх знакам гри */
  dot_gs: G[] = []
  /** форма головки: «x» — хрестик (речитатив, ритм без висоти: знак x:headx, score.crossHeads); ступінь у нього — лише місце на стані */
  shape: string | null = null
  constructor(g: G, staff: Staff) {
    this.g = g
    this.kind = HEADS[g.lab!]
    this.staff = staff
    const s = staff.step(g.cy)
    this.step = pyRound(s)
    this.size = g.size
    this.shape = g.extra && typeof g.extra.shape === "string" ? (g.extra.shape as string) : null
    if (this.shape !== "x" && Math.abs(s - this.step) > 0.2) throw new HeadError(`головка не на ступени: ${fmt(s, 2)} у ${g}`)
  }
  get x0(): number {
    return this.g.x0
  }
  get x1(): number {
    return this.g.x1
  }
  get cx(): number {
    return this.g.cx
  }
  get cy(): number {
    return this.g.cy
  }
}

export class HeadError extends Error {}

/** Голівки на одному штилі (або одна ціла нота без штиля). */
export class Chord {
  // події отримують у подальшому розборі довільні поля (слова, акорди, відтінки…), як об'єкти Python
  [k: string]: any
  staff: Staff
  heads: Head[]
  stem: VLine | null
  dir: "up" | "down" | null
  flags = 0
  beams = 0
  beam_objs: G[] = []
  /** x останньої ноти, залігованої на цю (слова: склад над серединою ліги) — ставить lyrics assign */
  span_end?: number
  size: number
  kind: "b" | "h" | "w"
  slur_start = 0
  slur_end = 0
  voice: number | null = null
  t: Dur | null = null
  art: unknown[] = []
  tuplet: [number, number] | null = null
  x: number
  constructor(staff: Staff, heads0: Head[], stem: VLine | null, direction: "up" | "down" | null) {
    const uniq: Head[] = []
    for (const h of stableSort(heads0, (h) => h.step, (h) => h.x0)) {
      const u = uniq[uniq.length - 1]
      if (u && u.step === h.step && Math.abs(u.x0 - h.x0) < 0.25 * staff.sp) {
        h.twin = u // друга голівка унісону: та сама нота
        continue
      }
      uniq.push(h)
    }
    const heads = uniq
    this.staff = staff
    this.heads = stableSort(heads, (h) => h.step)
    this.stem = stem
    this.dir = direction
    this.size = heads[0].size
    this.kind = heads[0].kind
    // стовпець: центр «звичайної» голівки — у штиля вгору вона зліва від нього, у штиля вниз — справа
    if (stem === null) this.x = Math.min(...heads.map((h) => h.cx))
    else {
      let norm = heads.filter((h) => h.cx < stem.cx === (direction === "up"))
      if (!norm.length) norm = heads
      this.x = norm.reduce((s, h) => s + h.cx, 0) / norm.length
    }
  }
  get dots(): number {
    return this._dots !== undefined ? this._dots : Math.max(...this.heads.map((h) => h.dots))
  }
  /** перед поділом акорду на голоси: крапки спільні */
  freeze() {
    this._dots = Math.max(...this.heads.map((h) => h.dots))
  }
  /** Тривалість без крапок у 64-х частках цілої: ціла 64, половинна 32, чверть 16, восьма 8… */
  base(): number {
    if (this.kind === "w") return 64
    if (this.kind === "h") return 32
    return 16 >> Math.max(this.flags, this.beams)
  }
  dur(): Dur {
    return durOf(this.base(), this.dots, this.tuplet)
  }
  toString(): string {
    return `Chord(x ${fmt(this.x, 1)} ${this.dir === null ? "None" : this.dir} ${this.kind} ${reprInts(this.heads.map((h) => h.step))} d${durStr(this.dur())})`
  }
}

function durOf(b: number, dots: number, tuplet: [number, number] | null): Dur {
  let d = b
  let add = b
  for (let i = 0; i < dots; i++) {
    add = Math.floor(add / 2)
    d += add
  }
  if (tuplet) {
    const f = new Frac(d * tuplet[1], tuplet[0])
    return f.isInt ? f.n : f
  }
  return d
}

function durStr(d: Dur): string {
  return typeof d === "number" ? String(d) : d.toString()
}

export class Rest {
  [k: string]: any
  staff: Staff
  g: G
  x: number
  _base: Dur
  dots = 0
  voice: number | null = null
  t: Dur | null = null
  size: number
  pos: number
  measure = false
  tuplet: [number, number] | null = null
  kind = "r"
  constructor(staff: Staff, g: G, base: number) {
    this.staff = staff
    this.g = g
    this.x = g.cx
    this._base = base
    this.size = g.size
    this.pos = staff.step(g.cy)
  }
  base(): Dur {
    return this._base
  }
  dur(): Dur {
    if (typeof this._base !== "number" || !Number.isInteger(this._base)) {
      // пауза на весь такт дробової довжини: крапок і груп у неї немає
      return this._base
    }
    return durOf(this._base, this.dots, this.tuplet)
  }
  toString(): string {
    return `Rest(x ${fmt(this.x, 1)} d${durStr(this.dur())} pos ${fmt(this.pos, 1)})`
  }
}

export type Ev = Chord | Rest

export function nearestStaff(staves: Staff[], y: number, x: number | null = null): Staff {
  let cand = staves.filter((s) => x === null || (s.x0 - 3 <= x && x <= s.x1 + 3))
  if (!cand.length) cand = staves
  let best = cand[0]
  let bk = Infinity
  for (const s of cand) {
    const k = Math.max(s.top - y, y - s.bot, 0)
    if (k < bk) {
      bk = k
      best = s
    }
  }
  return best
}

/** Голівки → акорди. Повертає [акорди, голівки]. */
export function buildChords(gs: G[], staves: Staff[], stems: VLine[], problems: string[]): [Chord[], Head[]] {
  const heads: Head[] = []
  for (const g of gs) {
    if (g.lab !== null && g.lab in HEADS && g.used !== "inset") {
      const st = nearestStaff(staves, g.cy, g.cx)
      if (Math.max(st.top - g.cy, g.cy - st.bot) > 7.5 * st.sp) continue // далеко від стану — не нота (літера «о» в тексті)
      let h: Head | null
      try {
        h = new Head(g, st)
      } catch (e) {
        if (!(e instanceof HeadError)) throw e
        // Голівка між станами (акорд фортепіанної партитури: верхня нота на додаткових лінійках над нижнім станом) ближча до краю
        // верхнього стану, ніж нижнього, і сітка верхнього її не приймає («не на ступені»). Її стан — той, на сітку якого вона лягає:
        // із решти станів у межах 7,5 проміжка береться найближчий, де ступінь ціла.
        h = null
        const dist = (s2: Staff) => Math.max(s2.top - g.cy, g.cy - s2.bot, 0)
        const alt = staves.filter((s2) => s2 !== st && s2.x0 - 3 <= g.cx && g.cx <= s2.x1 + 3 && Math.max(s2.top - g.cy, g.cy - s2.bot) <= 7.5 * s2.sp).sort((a, b) => dist(a) - dist(b))
        for (const st2 of alt) {
          try {
            h = new Head(g, st2)
            break
          } catch (e2) {
            if (!(e2 instanceof HeadError)) throw e2
          }
        }
        if (h === null) {
          problems.push((e as Error).message)
          continue
        }
      }
      heads.push(h)
      g.used = "head"
    }
  }
  const STEM_END = settings.STEM_END
  // голівка ↔ штиль: штиль проходить через висоту голівки або кінчається в ній, по горизонталі — біля її краю
  for (const v of stems) v.heads = []
  for (const h of heads) {
    if (h.kind === "w") continue
    const sp = h.staff.sp * h.size
    for (const v of stems) {
      if (Math.abs(v.size - h.size) > 0.1) continue
      if (v.y1 < h.cy - STEM_END * sp || v.y0 > h.cy + STEM_END * sp) continue
      if (Math.abs(v.cx - h.x1) <= 0.19 * sp || Math.abs(v.cx - h.x0) <= 0.19 * sp) {
        h.stems.push(v)
        ;(v.heads as Head[]).push(h)
      }
    }
  }
  // Зміщена голівка секунди: в акорда з секундою нижня (або верхня) голівка зсунута вбік від штиля й перекриває його на ~0,9 pt —
  // далі допуску 0,19 проміжка, і голівка читалась «без штиля» (нота губилась). Допуск розширено до 0,32 проміжка, але лише
  // якщо на цьому штилі вже є голівка поруч за висотою (до 1,3 проміжка) і зсунута на ширину голівки по горизонталі.
  for (const h of heads) {
    if (h.kind === "w" || h.stems.length) continue
    const sp = h.staff.sp * h.size
    for (const v of stems) {
      if (Math.abs(v.size - h.size) > 0.1 || v.y1 < h.cy - STEM_END * sp || v.y0 > h.cy + STEM_END * sp) continue
      if (!(Math.abs(v.cx - h.x1) <= 0.32 * sp || Math.abs(v.cx - h.x0) <= 0.32 * sp)) continue
      const w = h.x1 - h.x0
      if ((v.heads as Head[]).some((o) => o !== h && Math.abs(o.cy - h.cy) <= 1.3 * sp && 0.7 * w <= Math.abs(o.cx - h.cx) && Math.abs(o.cx - h.cx) <= 1.4 * w)) {
        h.stems.push(v)
        ;(v.heads as Head[]).push(h)
        break
      }
    }
  }
  // Голівка в стовпці акорда над (під) голівкою зі штилем: у шрифтового набору штиль починається в крайньої голівки, а сусідня в
  // тому ж стовпці (терція) лежить далі його початку («Я так хочу быть для людей примером») — іде на той самий штиль.
  for (const h of heads) {
    if (h.kind === "w" || h.stems.length) continue
    const sp = h.staff.sp * h.size
    for (const o of heads) {
      if (o === h || !o.stems.length || o.kind === "w" || Math.abs(o.x0 - h.x0) > 0.35 || Math.abs(o.cy - h.cy) > 1.35 * sp) continue
      h.stems = [...o.stems]
      for (const v of h.stems) (v.heads as Head[]).push(h)
      break
    }
  }
  // Секунда двох голосів: штиль угору й штиль униз стоять на одній вертикалі між голівками, і кожна голівка
  // опиняється «в обох». Голівка зліва від вертикалі — у штиля вгору (він біля її правого краю), справа — у штиля вниз.
  for (const h of heads) {
    if (h.stems.length !== 2) continue
    const sp = h.staff.sp * h.size
    const [a, b] = h.stems
    const up = [a, b].filter((v) => v.y0 < h.cy - 1.0 * sp && v.y1 <= h.cy + 0.6 * sp)
    const dn = [a, b].filter((v) => v.y1 > h.cy + 1.0 * sp && v.y0 >= h.cy - 0.6 * sp)
    if (up.length === 1 && dn.length === 1 && up[0] !== dn[0] && Math.abs(up[0].cx - dn[0].cx) <= 0.25 * sp) {
      const drop = h.cx < (up[0].cx + dn[0].cx) / 2 ? dn[0] : up[0]
      h.stems.splice(h.stems.indexOf(drop), 1)
      ;(drop.heads as Head[]).splice((drop.heads as Head[]).indexOf(h), 1)
    }
  }
  // Схрещені голоси: голівка стоїть між двома штилями — зліва (униз) і справа (угору) — і коренем є лише одного з них. Верхня
  // нота зі штилем униз і нижня зі штилем угору в одному стовпці: кожен штиль проходить повз чужу голівку (вона торкається його
  // збоку), і обидві голівки вважались «в обох», штили не діставали напрямку, а ноти губились. Чужим штиль вважається, якщо
  // корінь його (нижній кінець у штиля вгору, верхній у штиля вниз) далі двох проміжків від голівки й інші голівки цього штиля —
  // іншої тривалості (чорна й біла голівки одним акордом не бувають).
  for (const h of heads) {
    if (h.stems.length !== 2) continue
    const sp = h.staff.sp * h.size
    let [a, b] = h.stems
    if (a.cx > b.cx) [a, b] = [b, a]
    if (!(a.cx < h.cx && h.cx < b.cx)) continue
    const rd = new Map<VLine, number>([
      [a, Math.abs(h.cy - a.y0)],
      [b, Math.abs(h.cy - b.y1)],
    ])
    let drop: VLine | null = null
    for (const [v, o] of [
      [a, b],
      [b, a],
    ] as [VLine, VLine][]) {
      if (rd.get(v)! > 2.0 * sp && rd.get(o)! <= 1.0 * sp && (v.heads as Head[]).some((q) => q !== h && q.kind !== h.kind)) drop = v
    }
    if (drop !== null) {
      h.stems.splice(h.stems.indexOf(drop), 1)
      ;(drop.heads as Head[]).splice((drop.heads as Head[]).indexOf(h), 1)
    }
  }
  const chords: Chord[] = []
  for (const v of stems) {
    const vh = v.heads as Head[]
    if (!vh.length) continue
    const sp = vh[0].staff.sp * v.size
    const top = Math.min(...vh.map((h) => h.cy))
    const bot = Math.max(...vh.map((h) => h.cy))
    let up = v.y0 < top - 1.2 * sp
    let down = v.y1 > bot + 1.2 * sp
    const oneSide = vh.every((h) => h.cx > v.cx) || vh.every((h) => h.cx < v.cx)
    if (up === down && oneSide && new Set(vh.map((h) => h.kind)).size === 1) {
      // Напрямок не ясний (штиль виступає за крайні голівки менш ніж на 1,2 проміжка з обох боків, чи з обох більше): вирішує
      // корінь. Штиль угору росте від нижньої голівки (≥ 2,5 проміжка вгору від неї, нижче неї — не більше 1,6), штиль униз — від
      // верхньої. Високий кластер (три голівки поспіль) дає штиль, що виступає над верхньою голівкою лише на проміжок, а секунда
      // біля верхівки — штиль униз, що не дотягнув до 1,2 за нижню голівку. Якщо коренів два — сторона штиля. Лише для голівок
      // по один бік штиля й однієї тривалості: голівки по обидва боки чи біла з чорною — два голоси на спільному штилі.
      let upOk = bot - v.y0 >= 2.5 * sp && v.y1 - bot <= 1.6 * sp
      let downOk = v.y1 - top >= 2.5 * sp && top - v.y0 <= 1.6 * sp
      if (upOk && downOk) {
        const left = vh.filter((h) => v.cx < h.cx).length
        const right = vh.filter((h) => v.cx > h.cx).length
        if (left !== right) {
          upOk = right > left
          downOk = left > right
        }
      }
      if (upOk !== downOk) {
        up = upOk
        down = downOk
      }
    }
    if (up && down) {
      // два голоси на одній вертикалі: зліва від неї голівки голосу зі штилем угору, справа — зі штилем униз
      const lh = vh.filter((h) => h.cx < v.cx)
      const rh = vh.filter((h) => h.cx > v.cx)
      if (lh.length && rh.length) {
        const vu = new VLine("stem", v.parts[0])
        vu.x = v.x
        vu.w = v.w
        vu.size = v.size
        vu.parts = []
        vu.y0 = v.y0
        vu.y1 = Math.max(...lh.map((h) => h.cy))
        vu.used = "stem"
        const vd = new VLine("stem", v.parts[0])
        vd.x = v.x
        vd.w = v.w
        vd.size = v.size
        vd.parts = []
        vd.y0 = Math.min(...rh.map((h) => h.cy))
        vd.y1 = v.y1
        vd.used = "stem"
        for (const h of lh) h.stems = h.stems.map((q) => (q === v ? vu : q))
        for (const h of rh) h.stems = h.stems.map((q) => (q === v ? vd : q))
        v.used = "stem"
        for (const g of v.parts) g.used = "stem"
        chords.push(new Chord(lh[0].staff, lh, vu, "up"))
        chords.push(new Chord(rh[0].staff, rh, vd, "down"))
        continue
      }
    }
    if (up === down) {
      problems.push(`штиль без ясного направления: ${v}, головки ${reprInts(vh.map((h) => h.step))}`)
      continue
    }
    v.used = "stem"
    for (const g of v.parts) g.used = "stem"
    chords.push(new Chord(vh[0].staff, vh, v, up ? "up" : "down"))
  }
  for (const h of heads) {
    if (h.kind === "w") chords.push(new Chord(h.staff, [h], null, null))
    else if (!h.stems.length) problems.push(`головка без штиля: ступень ${h.step}, x ${fmt(h.x0, 1)}, y ${fmt(h.cy, 1)}`)
  }
  // цілі ноти одного стовпця (акорд без штиля) — разом; голівка, відсунута вбік через секунду чи унісон, —
  // та сама вертикаль (у цілих немає штиля, за яким це видно). Яка нота чийого голосу, вирішує прохід по голосах.
  const whole = chords.filter((c) => c.stem === null)
  const merged: Chord[] = []
  for (const c of stableSort(whole, (c) => staves.indexOf(c.staff), (c) => c.x)) {
    const last = merged.length && merged[merged.length - 1].staff === c.staff ? merged[merged.length - 1] : null
    const dx = last !== null ? c.x - last.x : null
    if (last !== null && dx !== null && (Math.abs(dx) < 0.3 * c.staff.sp || (dx <= 2.0 * c.staff.sp && last.heads.some((h) => c.heads.some((g) => Math.abs(h.step - g.step) <= 1))))) {
      last.heads = stableSort(last.heads.concat(c.heads), (h) => h.step)
      chords.splice(chords.indexOf(c), 1)
    } else merged.push(c)
  }
  return [chords, heads]
}

/** Прапорець стоїть біля вільного кінця штиля: восьма — один, шістнадцята — подвійний знак. */
export function attachFlags(gs: G[], chords: Chord[], problems: string[]) {
  const FL: Record<string, [number, "up" | "down"]> = { "m:flag8u": [1, "up"], "m:flag8d": [1, "down"], "m:flag16u": [2, "up"], "m:flag16d": [2, "down"], "m:flag32u": [3, "up"], "m:flag32d": [3, "down"] }
  const byStem = chords.filter((c) => c.stem !== null)
  for (const g of gs) {
    if (g.lab === null || !(g.lab in FL)) continue
    const [n, d] = FL[g.lab]
    let best: [number, Chord] | null = null
    for (const c of byStem) {
      const v = c.stem!
      if (c.dir !== d || Math.abs(v.size - g.size) > 0.1) continue
      const sp = c.staff.sp * v.size
      if (Math.abs(g.x0 - v.x) > 0.12 * sp) continue
      const dy = d === "up" ? Math.abs(g.y0 - v.y0) : Math.abs(g.y1 - v.y1)
      // Подвійний (потрійний) прапорець виступає за кінець штиля далі за одинарний: у шрифтового набору верх прапорця шістнадцятої вищий за
      // штиль на 0,47 проміжка (допуск 0,45 не пускав: 79 прапорців у 41 файлі лежали в остачі, нота читалась без прапорця).
      if (dy <= (0.45 + 0.12 * (n - 1)) * sp && (best === null || dy < best[0])) best = [dy, c]
    }
    if (best === null) {
      problems.push(`флажок без штиля: ${g}`)
      continue
    }
    best[1].flags = Math.max(best[1].flags, n)
    g.used = "flag"
  }
}

/** Ребро — паралелограм (або прямокутник) завтовшки в півпроміжку; штиль кінчається на ньому. */
export function attachBeams(gs: G[], chords: Chord[], _problems: string[]) {
  const beams: [G, number, number, number][] = []
  for (const g of gs) {
    if (g.lab === "r:para") beams.push([g, g.extra!.t as number, g.extra!.yl as number, g.extra!.yr as number])
    else if (g.lab === "r:box") beams.push([g, g.h, 0.0, 0.0])
    // Коротке ребро другої балки (шістнадцяткова пара всередині групи восьмих) словник іноді називає «додатковою лінійкою»: форма
    // та сама, що в лінійки, але товщина — пів проміжка, а не 0,2–0,7 pt. Нотам така пара читалась без другої балки — восьмими.
    else if (g.lab === "m:ledger" && !g.used && g.h >= 1.2 && g.w >= 3.0) beams.push([g, g.h, 0.0, 0.0])
  }
  for (const [g, t, yl, yr] of beams) {
    const hit: Chord[] = []
    for (const c of chords) {
      const v = c.stem
      if (v === null) continue
      const sp = c.staff.sp * v.size
      if (!(0.42 * sp <= t && t <= 0.58 * sp)) continue
      if (v.cx < g.x0 - 0.15 * sp || v.cx > g.x1 + 0.15 * sp) continue
      const f = Math.min(Math.max((v.cx - g.x0) / Math.max(g.w, 1e-6), 0.0), 1.0)
      const ytop = g.y0 + yl + (yr - yl) * f
      const ybot = ytop + t
      const end = c.dir === "up" ? v.y0 : v.y1
      // кінець штиля лежить усередині ребра (перше ребро) або штиль проходить крізь нього (друге, третє)
      if ((ytop - 0.15 * sp <= end && end <= ybot + 0.15 * sp) || (v.y0 < ytop && v.y1 > ybot)) hit.push(c)
    }
    if (hit.length >= 1 && (hit.length >= 2 || g.w < 2.2 * hit[0].staff.sp)) {
      for (const c of hit) c.beam_objs.push(g)
      g.used = "beam"
    }
  }
  for (const c of chords) c.beams = c.beam_objs.length
}

function stavesSp(heads: Head[], g: G): number {
  if (!heads.length) return SPACE
  let best = heads[0]
  let bk = Infinity
  for (const h of heads) {
    const k = Math.abs(h.cy - g.cy) + Math.abs(h.cx - g.cx)
    if (k < bk) {
      bk = k
      best = h
    }
  }
  return best.staff.sp
}

/**
 * Крапки подовження. Крапка стоїть у проміжку стану правіше голівки: у ноти в проміжку — на її висоті, у ноти на
 * лінії — в сусідньому проміжку. В акорді із секундою крапки всіх голівок стоять одним стовпцем правіше зсунутої
 * голівки, тому крапка спершу шукає голівку «свого» ступеня й лише потім — ноту на сусідній лінії.
 * Число крапок акорду — число стовпців крапок (друга крапка — другий стовпець).
 */
export function attachDots(gs: G[], heads: Head[], rests: Rest[], _chords: Chord[], _problems: string[]) {
  const byHead = new Map<Head, G[]>()
  for (const g of gs) {
    if (g.lab !== "m:dot" || g.used) continue
    const sp0 = stavesSp(heads, g)
    // Двокрапка знака репризи — дві крапки в одному стовпці (через проміжок) упритул до тактової риски: не крапки подовження останньої
    // ноти такту («Дети любил Спаситель», 2-га сторінка). Їх забирає розбір тактових рисок. Перенос з tools/scan/music.py.
    if (
      gs.some((q) => q !== g && q.lab === "m:dot" && !q.used && Math.abs(q.x0 - g.x0) <= 0.3 && Math.abs(q.cy - g.cy) >= 0.7 * sp0 && Math.abs(q.cy - g.cy) <= 1.3 * sp0) &&
      gs.some((b) => b.y0 <= g.cy && g.cy <= b.y1 && b.x0 - g.x1 >= 0 && b.x0 - g.x1 < 1.2 * sp0 && (b.lab === "m:bar" || b.lab === "m:bar.hl" || b.lab === "m:bar.lh" || (b.lab === "r:v" && b.h > 3 * sp0)))
    )
      continue
    const cand: [number, number, Head][] = []
    const smallDot = g.w < 0.29 * sp0 // крапка дрібної ноти (варіант ритму) менша за звичайну
    for (const h of heads) {
      if (h.twin !== null) continue
      if (smallDot !== h.size <= 0.9) continue
      const sp = h.staff.sp * h.size
      const gap = g.x0 - h.x1
      const tol = Math.max(0.14 * sp, 0.55)
      if (!(0.15 * sp <= gap && gap <= 2.9 * sp)) continue
      const dy = g.cy - h.cy
      const odd = ((h.step % 2) + 2) % 2 === 1
      if (odd && Math.abs(dy) <= tol) cand.push([0, gap, h])
      else if (!odd && Math.abs(dy + 0.5 * sp) <= tol) cand.push([1, gap, h]) // крапка в проміжку НАД лінією ноти
      else if (!odd && Math.abs(dy - 0.5 * sp) <= tol) cand.push([2, gap, h]) // під лінією — другий голос
    }
    if (cand.length) {
      const sorted = stableSort(cand, (t) => t[0], (t) => t[1])
      // Далека голівка «свого» щабля (клас 0) брала крапку, навіть коли біля самої крапки стоїть чужа нота на лінійці («Над Голгофой
      // тучи»: крапка квартової ноти акорду дісталась третій ноті тріолі, що лівіше на 2,1 проміжка). Тоді крапка віддається голівці
      // на лінійці, у якої вона стоїть у проміжку НАД лінією (клас 1) в межах 1,75 проміжка. Крапка під лінією (клас 2) так не
      // береться: під голівкою стоїть staccato, і попередня відмова лишає її для знаків гри. Перенос attach_dots з tools/scan/music.py.
      let pick = sorted[0]
      if (pick[0] === 0 && pick[1] > 1.75 * pick[2].staff.sp * pick[2].size) {
        const near1 = sorted.filter((c) => c[0] === 1 && c[1] <= 1.75 * c[2].staff.sp * c[2].size)
        if (near1.length) pick = near1[0]
      }
      const h = pick[2]
      if (pick[1] <= 1.75 * h.staff.sp * h.size || pick[0] === 0) {
        const l = byHead.get(h)
        if (l) l.push(g)
        else byHead.set(h, [g])
        g.used = "dot"
        continue
      }
    }
    let rb: [number, Rest] | null = null
    for (const r of rests) {
      const sp = r.staff.sp
      const gap = g.x0 - r.g.x1
      if (0.1 * sp <= gap && gap <= 1.4 * sp && r.g.y0 - 0.3 * sp <= g.cy && g.cy <= r.g.y1 + 0.3 * sp && (rb === null || gap < rb[0])) rb = [gap, r]
    }
    if (rb !== null) {
      rb[1].dots += 1
      g.used = "dot"
    }
  }
  // Друга крапка головки, відділена від першої ЧУЖОЮ головкою, — не її друга крапка, а крапка тієї головки: два голоси,
  // зсунуті секундою («Боже наш», такт 24: у лівої головки крапка між головками, у правої — після неї), читались однією
  // головкою з двома крапками («D4:2..» замість двох половинних з крапкою — тривалостей 56 при 48). Справжня друга
  // крапка стоїть упритул до першої, головки між ними немає.
  const moves: [Head, G, Head][] = []
  for (const [h, ds0] of byHead) {
    const ds = stableSort(ds0, (g) => g.x0)
    for (let i = 1; i < ds.length; i++) {
      const a = ds[i - 1]
      const g = ds[i]
      const sp = h.staff.sp * h.size
      if (g.x0 - a.x1 <= 0.3 * h.staff.sp) continue // той самий стовпчик
      const mid = heads.filter((o) => o !== h && o.staff === h.staff && o.twin === null && a.x1 - 0.3 <= o.x0 && o.x1 <= g.x0 + 0.3 && Math.abs(o.cy - g.cy) <= 0.75 * sp + 0.2)
      if (mid.length) moves.push([h, g, mid.reduce((m, o) => (g.x0 - o.x1 < g.x0 - m.x1 ? o : m))])
    }
  }
  for (const [h, g, o] of moves) {
    byHead.get(h)!.splice(byHead.get(h)!.indexOf(g), 1)
    const l = byHead.get(o)
    if (l) l.push(g)
    else byHead.set(o, [g])
  }
  const shared = new Map<Head, number>()
  for (const c of _chords) for (const h of c.heads) shared.set(h, (shared.get(h) ?? 0) + 1)
  for (const [h, ds] of byHead) {
    if (!ds.length) {
      h.dots = 0
      continue
    }
    // Крапки однієї головки: скільки їх В ОДНОМУ РЯДУ (стовпці). Крапки в різних рядах — не друга крапка: унісон двох голосів на
    // одній головці («Новый год у ворот», такт 9) читався як «дві крапки» (14 замість 12 в обох голосів).
    const rows: G[][] = []
    for (const g of stableSort(ds, (g) => g.cy)) {
      const last = rows[rows.length - 1]
      if (last && g.cy - last[last.length - 1].cy <= 0.3 * h.staff.sp) last.push(g)
      else rows.push([g])
    }
    let best = 0
    for (const row of rows) {
      const cols: number[] = []
      for (const g of stableSort(row, (g) => g.x0)) {
        if (!cols.length || g.x0 - cols[cols.length - 1] > 0.3 * h.staff.sp) cols.push(g.x0)
      }
      best = Math.max(best, cols.length)
    }
    // Головка унісону двох голосів (спільна в двох акордів): крапка в кожного голосу своя і стоїть поруч із крапкою іншого
    // («Новый год у ворот», система 6), тож крапок у голосу вдвічі менше, ніж видно.
    if (best >= 2 && (shared.get(h) ?? 0) >= 2) best = Math.floor((best + 1) / 2)
    h.dots = best
    h.dot_gs = [...ds]
  }
}

/** Цифра → (скільки нот, замість скількох): тріоль; дуоль у розмірах на 3. */
export const TUPLETS: Record<string, [number, number]> = { "m:tup3": [3, 2], "m:tup2": [2, 3] }

function baseSum(es: Ev[]): number {
  let s = 0
  for (const e of es) s += e.base() as number
  return s
}

/**
 * Тріоль і дуоль: цифра біля ребра групи, або в дужці над/під нотами, або просто над нотами.
 * Група — події стану під дужкою (або під ребром); її тривалості мають складатися в ціле число часток.
 */
export function attachTuplets(gs: G[], chords: Chord[], rests: Rest[], staves: Staff[], _problems: string[]) {
  const TEXT = settings.TEXT_TUPLETS
  for (const g of gs) {
    if (g.used || g.lab === null || (!(g.lab in TUPLETS) && !(g.lab in TEXT))) continue
    const asText = !(g.lab in TUPLETS)
    const [num, den] = asText ? TEXT[g.lab] : TUPLETS[g.lab]
    const st = nearestStaff(staves, g.cy, g.cx)
    const sp = st.sp
    const above = g.cy < st.cy
    if (asText) {
      if (Math.max(st.top - g.cy, g.cy - st.bot) > 6 * sp || g.h > 1.8 * sp) continue
      if (gs.some((h) => h !== g && (h.lab ?? "").startsWith("t:") && Math.abs(h.cy - g.cy) < 0.8 * sp && Math.min(Math.abs(h.x0 - g.x1), Math.abs(g.x0 - h.x1)) < 1.5 * sp)) continue
    }
    // дужка: тонкі лінії на висоті цифри зліва й справа від неї
    let br = gs.filter((h) => (h.lab === "r:h" || h.lab === "r:para" || h.lab === "wedge") && !h.used && Math.abs(h.cy - g.cy) < 1.2 * sp && ((0 <= g.x0 - h.x1 && g.x0 - h.x1 < 5 * sp) || (0 <= h.x0 - g.x1 && h.x0 - g.x1 < 5 * sp)))
    // шматок дужки на висоті додаткової лінійки підписано лінійкою — але нот у нього немає
    br = br.concat(gs.filter((h) => h.lab === "m:ledger" && !h.used && Math.abs(h.cy - g.cy) < 0.8 * sp && ((0 <= g.x0 - h.x1 && g.x0 - h.x1 < 2 * sp) || (0 <= h.x0 - g.x1 && h.x0 - g.x1 < 2 * sp))))
    if (asText) {
      // у цифри тексту дужка — два короткі шматки по обидва боки, на її висоті: лінія вольти над цифрою «2» — не дужка
      const lf = br.filter((h) => 0 <= g.x0 - h.x1 && g.x0 - h.x1 < 2.5 * sp && h.w < 8 * sp && Math.abs(h.cy - g.cy) < 0.7 * sp)
      const rt = br.filter((h) => 0 <= h.x0 - g.x1 && h.x0 - g.x1 < 2.5 * sp && h.w < 8 * sp && Math.abs(h.cy - g.cy) < 0.7 * sp)
      br = lf.length && rt.length ? lf.concat(rt) : []
    }
    // дужка одним контуром: тонка форма без підпису, що охоплює цифру
    let whole = gs.filter((h) => h.lab === null && !h.used && h.x0 < g.cx && g.cx < h.x1 && Math.abs(h.cy - g.cy) < 1.5 * sp && 3 * sp < h.w && h.w < 30 * sp && h.h < 3 * sp)
    // дві дужки (над нотами й під ними) однією фігурою: цифра стоїть біля її верхнього чи нижнього краю
    whole = whole.concat(gs.filter((h) => h.lab === null && h.x0 < g.cx && g.cx < h.x1 && 3 * sp < h.w && h.w < 30 * sp && 3 * sp <= h.h && h.h < 16 * sp && (Math.abs(h.y0 - g.cy) < 1.5 * sp || Math.abs(h.y1 - g.cy) < 1.5 * sp) && (h.used === null || h.used === "tuplet")))
    if (whole.length) br = whole.concat(whole)
    const evs: Ev[] = stableSort(([] as Ev[]).concat(chords.filter((c) => c.staff === st && c.size > 0.9), rests.filter((r) => r.staff === st)), (e) => e.x)
    let grp: Ev[] | null = null
    if (br.length >= 2 || (br.length && br[0].x0 < g.x0 && g.x0 < br[0].x1)) {
      const x0 = Math.min(...br.map((h) => h.x0))
      const x1 = Math.max(...br.map((h) => h.x1))
      const inside = evs.filter((e) => x0 - 0.5 * sp <= e.x && e.x <= x1 + 0.5 * sp)
      const side = inside.filter((e) => !(e instanceof Chord) || e.dir === null || (e.dir === "up") === above)
      for (const cand of [side, inside]) {
        if (cand.length && baseSum(cand) % num === 0 && cand.length >= 2) {
          grp = cand
          break
        }
      }
    }
    if (grp === null) {
      let best: [number, G] | null = null
      for (const c of chords) {
        if (c.staff !== st) continue
        for (const b of c.beam_objs) {
          if (b.x0 - 1 <= g.cx && g.cx <= b.x1 + 1) {
            const d = Math.min(Math.abs(g.cy - b.y0), Math.abs(g.cy - b.y1))
            // цифра тексту — лише посередині ребра й упритул до нього
            if (asText && (d > 2.2 * sp || Math.abs(g.cx - (b.x0 + b.x1) / 2) > 0.3 * (b.x1 - b.x0) + 0.5 * sp)) continue
            if (d < 3.0 * sp && (best === null || d < best[0])) best = [d, b]
          }
        }
      }
      if (best !== null) {
        const cand = chords.filter((c) => c.beam_objs.includes(best![1]))
        const tot = baseSum(cand)
        const q = Math.floor(tot / num)
        if (tot % num === 0 && (!asText || (cand.length <= (num === 2 ? num : 2 * num) && (q & (q - 1)) === 0))) grp = cand
      }
    }
    if (grp === null && num === 3 && !asText) {
      // без дужки й ребра: три сусідні події одного напряму штиля, середина яких найближча до цифри
      let best: [number, Ev[]] | null = null
      for (const d of ["up", "down"] as const) {
        const line = evs.filter((e) => e instanceof Chord && e.dir === d)
        for (let i = 0; i + 2 < line.length; i++) {
          const run = line.slice(i, i + 3)
          if (new Set(run.map((e) => e.base())).size !== 1) continue
          const mid = (run[0].x + run[2].x) / 2
          if (Math.abs(mid - g.cx) < 1.5 * sp && (best === null || Math.abs(mid - g.cx) < best[0])) best = [Math.abs(mid - g.cx), run]
        }
      }
      if (best !== null) grp = best[1]
    }
    if (grp === null) continue
    for (const e of grp) e.tuplet = [num, den]
    // другий голос на тих самих вертикалях (свої штилі, та сама дужка) — та сама група
    const G0 = grp
    for (const e of evs) {
      if (G0.includes(e) || e.tuplet) continue
      if (G0.some((q) => Math.abs(e.x - q.x) <= 0.45 * sp && e.base() === q.base())) e.tuplet = [num, den]
      else if (G0[0].x - 0.45 * sp <= e.x && e.x <= G0[G0.length - 1].x + 0.45 * sp && e instanceof Chord && baseSum(evs.filter((q) => q instanceof Chord && q.dir === e.dir && G0[0].x - 0.45 * sp <= q.x && q.x <= G0[G0.length - 1].x + 0.45 * sp)) === baseSum(G0)) e.tuplet = [num, den]
    }
    g.used = "tuplet"
    for (const h of br) h.used = "tuplet"
    // гачки дужки — короткі стоячі лінії біля її кінців
    for (const h of gs) {
      if ((h.lab === "r:v" || h.lab === "line") && !h.used && br.length && Math.abs(h.cy - g.cy) < 1.2 * sp && (Math.abs(h.cx - Math.min(...br.map((b) => b.x0))) < 0.5 || Math.abs(h.cx - Math.max(...br.map((b) => b.x1))) < 0.5)) h.used = "tuplet"
    }
  }
}

/** Знак зліва від голівки на її висоті. Решта знаків на стані — ключові (їх розбирає заголовок). Повертає вільні знаки. */
export function attachAccidentals(gs: G[], heads: Head[], _staves: Staff[], _problems: string[]): G[] {
  const accOf = new Map<Head, G>() // голівка → її знак
  const attach = (g: G, stagOk: boolean): boolean => {
    let best: [number, Head] | null = null
    for (const h of heads) {
      if (Math.abs(h.size - g.size) > 0.12 || h.twin !== null) continue
      const sp = h.staff.sp * h.size
      const gap = h.x0 - g.x1
      // попереджувальний знак у дужках «(♮)»: між знаком і голівкою стоїть закривальна дужка
      const paren = gap > 1.35 * sp && gs.some((p) => p.lab === "m:paren.r" && g.x1 - 0.5 <= p.cx && p.cx <= h.x0 + 0.5 && Math.abs(p.cy - h.cy) < 1.5 * sp)
      // знак біля відсунутої голівки секунди: між ним і голівкою стоїть сусідня голівка того самого акорду
      const second = gap > 1.35 * sp && heads.some((o) => o !== h && o.staff === h.staff && Math.abs(o.step - h.step) === 1 && g.x1 - 0.3 <= o.x0 && o.x1 <= h.x0 + 0.4 * sp)
      // знаки акорду драбинкою: у сусідньої ноти акорду свій знак, він стоїть між цим знаком і голівками
      const stag =
        stagOk &&
        gap > 1.35 * sp &&
        heads.some((o) => {
          const ao = accOf.get(o)
          return ao !== undefined && o !== h && o.staff === h.staff && Math.abs(o.x0 - h.x0) <= 1.5 * sp && Math.abs(o.step - h.step) <= 6 && g.x0 + 0.3 * sp <= ao.x0 && ao.x1 <= h.x0 + 0.3 * sp
        })
      if (!(-0.05 * sp <= gap && gap <= (paren ? 2.6 : second ? 2.9 : stag ? 3.6 : 1.35) * sp)) continue
      const ya = g.lab === "m:flat" || g.lab === "m:dflat" || g.lab === "x:paren.flat" ? g.y1 - 0.75 * sp : g.cy
      if (Math.abs(ya - h.cy) <= 0.2 * sp && (best === null || gap < best[0])) best = [gap, h]
    }
    if (best !== null && best[1].acc === null) {
      best[1].acc = ACC[g.lab!]
      g.used = "acc"
      accOf.set(best[1], g)
      return true
    }
    return false
  }
  let free = gs.filter((g) => g.lab !== null && g.lab in ACC && !g.used)
  free = free.filter((g) => !attach(g, false))
  let again = true
  while (again && free.length) {
    again = false
    for (const g of [...free]) {
      if (attach(g, true)) {
        free.splice(free.indexOf(g), 1)
        again = true
      }
    }
  }
  return free
}

export function findRests(gs: G[], staves: Staff[]): Rest[] {
  const R: Record<string, number> = { "m:rest4": 16, "m:rest8": 8, "m:rest16": 4, "m:rest32": 2 }
  const out: Rest[] = []
  for (const g of gs) {
    if (g.lab !== null && g.lab in R) {
      const st = nearestStaff(staves, g.cy, g.cx)
      if (Math.max(st.top - g.cy, g.cy - st.bot) > 6 * st.sp) continue
      out.push(new Rest(st, g, R[g.lab]))
      g.used = "rest"
    } else if (g.lab === "m:resthw") {
      const st = nearestStaff(staves, g.cy, g.cx)
      if (!(st.x0 < g.cx && g.cx < st.x1) || Math.max(st.top - g.cy, g.cy - st.bot) > 9 * st.sp) continue
      const top = st.step(g.y0)
      const bot = st.step(g.y1)
      // ціла пауза висить під лінією (верх на парному ступені), половинна лежить на лінії (низ на парному)
      let hang = Math.abs(top - pyRound(top)) < 0.15 && ((pyRound(top) % 2) + 2) % 2 === 0
      let sit = Math.abs(bot - pyRound(bot)) < 0.15 && ((pyRound(bot) % 2) + 2) % 2 === 0
      // коротка риска під паузою (над паузою): додаткова лінійка; у шрифтовому наборі її малюють і поверх крайньої
      // лінії стану, коли паузу голосу зсунуто на край
      const led = gs.filter((l) => (l.lab === "m:ledger" || l.lab === "r:h") && !l.used && l.w < 2.6 * st.sp && l.h < 1.0 && l.x0 - 0.5 <= g.cx && g.cx <= l.x1 + 0.5 && (Math.abs(l.cy - g.y0) < 1.0 || Math.abs(l.cy - g.y1) < 1.0))
      // поза станом ступені не допомагають (пауза стоїть із просвітом від лінійки): вирішує сама лінійка
      if (hang === sit && led.length && (bot > 9.0 || top < -1.0)) {
        hang = Math.abs(led[0].cy - g.y0) < Math.abs(led[0].cy - g.y1)
        sit = !hang
      }
      if (hang === sit) continue
      const onStaff = (hang && -0.5 <= top && top <= 8.5) || (sit && -0.5 <= bot && bot <= 8.5)
      if (!onStaff) {
        // поза станом пауза тримається за додаткову лінійку: висить під нею — ціла, лежить на ній — половинна
        if (!led.length) continue
        hang = Math.abs(led[0].cy - g.y0) < Math.abs(led[0].cy - g.y1)
      }
      for (const l of led) l.used = "ledger"
      out.push(new Rest(st, g, hang ? 64 : 32))
      g.used = "rest"
    }
  }
  return out
}

/** Додаткова лінійка належить голівці за межами стану над нею / під нею. */
/**
 * Багатотактові паузи: [(цифри числа, товста риска, число тактів, стан)]. Товста риска (пів проміжка) лежить на середній лінії
 * стану між двома засічками, над нею стоять цифри числа порожніх тактів («2», «12» — знаки «розміру» над станом; цифри, що стоять
 * поруч, — одне число). Знаки не позначаються: їх розбирають readPage (риска — межа такту, а не «ніщо») і place.
 */
export function findMultirests(gs: G[], staves: Staff[]): { ds: G[]; bar: G; n: number; st: Staff }[] {
  const dg = gs.filter((g) => !g.used && /^m:time\.\d$/.test(g.lab ?? "")).sort((a, b) => pyRound(a.cy / 3.0) - pyRound(b.cy / 3.0) || a.x0 - b.x0)
  const grp: G[][] = []
  for (const g of dg) {
    const st = nearestStaff(staves, g.cy, g.cx)
    const last = grp.length ? grp[grp.length - 1] : null
    if (last && Math.abs(last[last.length - 1].cy - g.cy) <= 0.3 * st.sp && g.x0 - last[last.length - 1].x1 >= 0 && g.x0 - last[last.length - 1].x1 <= 0.8 * st.sp) last.push(g)
    else grp.push([g])
  }
  const out: { ds: G[]; bar: G; n: number; st: Staff }[] = []
  for (const ds of grp) {
    const st = nearestStaff(staves, ds[0].cy, ds[0].cx)
    const sp = st.sp
    const above = (st.top - Math.max(...ds.map((g) => g.y1))) / sp
    if (!(above >= -0.3 && above <= 3.5) || Math.max(...ds.map((g) => g.h)) > 3.3 * sp) continue
    const cx = (Math.min(...ds.map((g) => g.x0)) + Math.max(...ds.map((g) => g.x1))) / 2
    const bars = gs.filter(
      (b) =>
        !b.used && (b.lab === "r:box" || b.lab === "r:h") && b.w >= 1.8 * sp && b.w <= 40 * sp && b.h >= 0.3 * sp && b.h <= 0.8 * sp &&
        Math.abs((b.cy - st.top) / sp - 2.0) <= 0.5 && Math.abs(b.cx - cx) <= 1.2 * sp,
    )
    if (!bars.length) continue
    const n = parseInt(ds.map((g) => g.lab!.slice(-1)).join(""), 10)
    if (!(n >= 2 && n <= 300)) continue
    let best = bars[0]
    for (const b of bars.slice(1)) if (Math.abs(b.cx - cx) < Math.abs(best.cx - cx)) best = b
    out.push({ ds, bar: best, n, st })
  }
  return out
}

/**
 * Додаткова лінійка без голівки, далі 3,4 проміжка від стану, — не лінійка: верхній кінчик вольти («└»), останній штрих лінії «8va»,
 * підкреслення складу. Справжні лінійки лежать у межах п'яти проміжків і завжди біля голівки; загублена голова лишає лінійки з
 * голівкою поряд (їх не чіпаємо: залишок повідомляє про втрату). Викликається з leftovers, коли всі розбори вже взяли своє: верхню
 * риску вольти place бере з тих самих нерозібраних «лінійок».
 */
export function strayLedgers(gs: G[], staves: Staff[]) {
  for (const g of gs) {
    if (g.lab !== "m:ledger" || g.used) continue
    const st = nearestStaff(staves, g.cy, g.cx)
    const sp = st.sp
    const d = g.cy < st.top ? (st.top - g.cy) / sp : g.cy > st.bot ? (g.cy - st.bot) / sp : 0
    if (d < 3.4) continue
    if (gs.some((o) => (o.lab ?? "").startsWith("m:head") && o.x0 - 1.5 * sp <= g.cx && g.cx <= o.x1 + 1.5 * sp && Math.abs(o.cy - g.cy) < 2.5 * sp)) continue
    g.used = "deco"
  }
}

export function useLedgers(gs: G[], heads: Head[]) {
  for (const g of gs) {
    if (g.lab !== "m:ledger") continue
    for (const h of heads) {
      if (g.x0 - 0.3 <= h.cx && h.cx <= g.x1 + 0.3 && Math.abs(h.size - g.size) < 0.12) {
        const s = h.staff.step(g.cy)
        if ((s <= -1.5 && h.step <= s + 0.6) || (s >= 9.5 && h.step >= s - 0.6)) {
          g.used = "ledger"
          break
        }
      }
    }
  }
}

/**
 * Знаки при ключі: ряд знаків одразу за ключем, кожен на своєму ступені (фа–до–соль… / сі–мі–ля…).
 * clefs: стан → [(знак ключа, ім'я)]; groups — стани по системах. Повертає стан → число знаків (+ дієзи, − бемолі);
 * знаки позначаються.
 *
 * Останній знак ряду може виявитися випадковим знаком першої ноти системи. Відрізняє його не відстань, а згода:
 *   • на іншому стані тієї самої системи такий самий ряд стоїть без ноти за ним — це знаки при ключі;
 *   • ряд довший, ніж на іншому стані, рівно на знак біля голівки — це знак ноти;
 *   • стан один (або всі впираються в голівку) — як у сусідній системі сторінки; сусіда немає — знак упритул до
 *     голівки (до 0,45 проміжку).
 */
export function keySignatures(gs: G[], staves: Staff[], clefs: Map<Staff, [G, string][]>, groups: Staff[][] | null = null): Map<Staff, number> {
  const SH = [8, 5, 9, 6, 3, 7, 4]
  const FL = [4, 7, 3, 6, 2, 5, 1]
  const SHIFT: Record<string, number> = { G: 0, F: -2 }
  const isHead = (l: string | null) => l === "m:head.b" || l === "m:head.h" || l === "m:head.w"
  const runs = new Map<Staff, G[]>()
  const gap = new Map<Staff, number | null>()
  for (const st of staves) {
    for (const [cg, name] of clefs.get(st) ?? []) {
      if (cg.x0 > st.x0 + 3 * st.sp) continue
      const acc = stableSort(
        gs.filter((g) => (g.lab === "m:sharp" || g.lab === "m:flat") && !g.used && Math.abs(g.size - 1) < 0.12 && st.top - 2.5 * st.sp <= g.cy && g.cy <= st.bot + 2.5 * st.sp && cg.x1 - 0.5 <= g.x0 && g.x0 <= cg.x1 + 9 * st.sp),
        (g) => g.x0,
      )
      const run: G[] = []
      let x = cg.x1
      let tailY: number | null = null
      for (const g of acc) {
        if (g.x0 - x > (run.length ? 1.35 : 2.2) * st.sp) break
        if (run.length && g.lab !== run[0].lab) break
        const pat = g.lab === "m:sharp" ? SH : FL
        if (run.length >= 7) break
        const y = g.lab === "m:flat" ? g.y1 - 0.75 * st.sp * g.size : g.cy
        const step = pyRound(st.step(y)) - (SHIFT[name] ?? 0)
        if (step !== pat[run.length]) break
        run.push(g)
        x = g.x0
        tailY = y
      }
      runs.set(st, run)
      // наскільки останній знак ряду близький до голівки на своєму ступені (null — голівки за ним немає)
      const near = run.length ? gs.filter((h) => isHead(h.lab) && -0.2 * st.sp <= h.x0 - run[run.length - 1].x1 && h.x0 - run[run.length - 1].x1 <= 0.7 * st.sp && Math.abs(h.cy - tailY!) < 0.35 * st.sp).map((h) => h.x0 - run[run.length - 1].x1) : []
      gap.set(st, near.length ? Math.min(...near) / st.sp : null)
    }
  }
  const count = (run: G[]) => (run.length ? run.length * (run[0].lab === "m:sharp" ? 1 : -1) : 0)
  let prev: number | null = null
  for (const grp of groups !== null ? groups : staves.map((st) => [st])) {
    const mine = grp.filter((st) => runs.has(st))
    if (!mine.length) continue
    const sus = mine.filter((st) => gap.get(st) !== null && gap.get(st) !== undefined)
    const firm = mine.filter((st) => gap.get(st) === null || gap.get(st) === undefined).map((st) => Math.abs(count(runs.get(st)!)))
    if (sus.length && firm.length) {
      for (const st of sus) if (runs.get(st)!.length > Math.max(...firm)) runs.get(st)!.pop()
    } else if (sus.length) {
      const full = mine.map((st) => count(runs.get(st)!))
      const short = mine.map((st) => count(runs.get(st)!.slice(0, -1)))
      if (prev !== null && full.every((c) => c === prev)) {
        // збіглося з сусідньою системою цілком — знаки при ключі
      } else if (prev !== null && short.every((c) => c === prev)) {
        for (const st of mine) runs.get(st)!.pop()
      } else {
        for (const st of mine) if ((gap.get(st) as number) <= 0.45) runs.get(st)!.pop()
      }
    }
    prev = count(runs.get(mine[0])!)
  }
  const out = new Map<Staff, number>()
  for (const st of staves) {
    if (!runs.has(st)) continue
    for (const g of runs.get(st)!) g.used = "key"
    out.set(st, count(runs.get(st)!))
  }
  return out
}
