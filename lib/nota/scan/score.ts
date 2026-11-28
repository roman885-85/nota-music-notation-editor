/**
 * Сторінки → системи → такти → голоси з часом. Тут же ворота перевірки ритму — перенос tools/scan/score.py.
 *
 * Час події не «розпізнається»: у кожному голосі він виходить додаванням тривалостей, а потім звіряється —
 * (1) сума голосу має дати розмір такту; (2) події різних голосів і станів, що стоять на одній вертикалі, мають
 * отримати один і той самий час. Помилка в будь-якій тривалості ламає одну з двох звірок, і такт потрапляє у звіт.
 */
import { attachArcs, type OpenArc } from "./arcs"
import { dAdd, dCmp, dEq, dMax, dStr, dSub, dSum, fmt, isDigits, pyRound, reprInts, type Dur } from "./geom"
import { allBars, findStaves, findSystems, mergeVertical, stableSort, staffBars, Staff, type VLine } from "./layout"
import { attachAccidentals, attachBeams, attachDots, attachFlags, attachTuplets, buildChords, Chord, findMultirests, findRests, keySignatures, nearestStaff, Rest, useLedgers, type Ev, type Head } from "./music"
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

/**
 * Нота, намальована ОДНИМ контуром («головка + штиль + прапорець» — 9×17 pt у восьмої, 5×17 pt у половинної й чверті), яку
 * словник знає як нотку метронома (x:metro.8, x:metro.2) або не знає зовсім, і під кінцем якої лежить окрема головка без
 * штиля. Сама головка читалась, штиля в неї не було — «головка без штиля», нота губилась. Фігура розкладається на штиль (і
 * прапорець восьмої): головка в нижнього кінця — штиль угору біля правого краю головки, у верхнього — штиль униз біля
 * лівого. Нотка метронома над станом («♩ = 60») такої головки під собою не має й не чіпається. Перенос _split_note_glyphs
 * з tools/scan/score.py.
 */
function splitNoteGlyphs(gs: G[], staves: Staff[]) {
  const heads = gs.filter((g) => isHeadLab(g.lab) && !g.used)
  const stems = gs.filter((g) => g.lab === "m:stem")
  const added: G[] = []
  for (const g of gs) {
    if (g.used || !(g.lab === null || g.lab.startsWith("x:metro."))) continue
    if (!(g.w >= 4.0 && g.w <= 10.0 && g.h >= 12.5 && g.h <= 20.0)) continue
    const st = nearestStaff(staves, g.cy, g.cx)
    if (!(st.top - 4 * st.sp < g.cy && g.cy < st.bot + 4 * st.sp)) continue
    const cand = heads.filter(
      (h) =>
        g.x0 - 1.2 <= h.x0 &&
        h.x1 <= g.x1 + 1.2 &&
        g.y0 - 0.6 <= h.y0 &&
        h.y1 <= g.y1 + 0.6 &&
        (g.y1 - h.y1 <= 1.6 || h.y0 - g.y0 <= 1.6) &&
        !stems.some((q) => (Math.abs(q.cx - h.x1) <= 0.8 || Math.abs(q.cx - h.x0) <= 0.8) && q.y1 >= h.y0 - 1.0 && q.y0 <= h.y1 + 1.0),
    )
    // Жодної окремої голівки: нота намальована цілком одним контуром (голівка + штиль), і кінець із голівкою відомий за контуром
    // (page.noteHeadEnd): голівка й штиль будуються за ним — раніше така нота лишалась знаком «метронома» в залишку й губилась із такту.
    if (cand.length === 0 && g.extra && g.extra.head_end && g.lab === "x:metro.2") {
      const hh = 0.95 * st.sp
      let hb: [number, number, number, number]
      let sbox: [number, number, number, number]
      if (g.extra.head_end === "top") {
        hb = [g.x0, g.y0, g.x1, g.y0 + hh]
        sbox = [g.x0, g.y0 + hh / 2, g.x0 + 0.4, g.y1]
      } else {
        hb = [g.x0, g.y1 - hh, g.x1, g.y1]
        sbox = [g.x1 - 0.4, g.y0, g.x1, g.y1 - hh / 2]
      }
      const head = new G("m:head.b", hb, -1, -1, null)
      head.size = 1.0
      const stem = new G("m:stem", sbox, -1, -1, null)
      stem.size = 1.0
      added.push(head, stem)
      g.used = "split"
      continue
    }
    const low = cand.filter((h) => g.y1 - h.y1 <= 1.6)
    const high = cand.filter((h) => h.y0 - g.y0 <= 1.6)
    if (low.length > 0 === high.length > 0) continue // ні однієї головки біля кінця або дві — незрозуміло
    const up = low.length > 0
    const h = up ? low.reduce((m, q) => (q.cy > m.cy ? q : m)) : high.reduce((m, q) => (q.cy < m.cy ? q : m))
    const box: [number, number, number, number] = up ? [h.x1 - 0.4, g.y0, h.x1, h.cy] : [h.x0, h.cy, h.x0 + 0.4, g.y1]
    const stem = new G("m:stem", box, -1, -1, null)
    stem.size = 1.0
    added.push(stem)
    if (g.w - h.w >= 2.5 && (g.lab === "x:metro.8" || g.w >= 8.0)) {
      const fbox: [number, number, number, number] = up ? [box[0], g.y0, g.x1, Math.min(g.y1, g.y0 + 6.6)] : [box[0], Math.max(g.y0, g.y1 - 6.6), g.x1, g.y1]
      const flag = new G(up ? "m:flag8u" : "m:flag8d", fbox, -1, -1, null)
      flag.size = 1.0
      added.push(flag)
    }
    g.used = "split"
  }
  gs.push(...added)
}

/**
 * Хрестик замість голівки («×» під чи над станом: речитатив, оплеск, слово без висоти) словник знає як «x:headx». Це голівка ноти зі штилем,
 * прапорцем, крапкою — така сама, як зафарбована, але форми «x»: у записі — `head: "x"` (звук — приглушено, 60 % довжини). Раніше знак лежав
 * у залишку, а штиль і прапорець при ньому — «штиль без нот» («Ісус любить тебе…»: восьма й чвертка з хрестиками).
 */
function crossHeads(gs: G[], staves: Staff[]) {
  for (const g of gs) {
    if (g.lab !== "x:headx" || g.used) continue
    const st = nearestStaff(staves, g.cy, g.cx)
    if (!(st.top - 4 * st.sp < g.cy && g.cy < st.bot + 4 * st.sp)) continue
    g.lab = "m:head.b"
    g.extra = { shape: "x" }
    // Штиль у хрестика — вертикаль ширша за звичайну (0,7 pt, словник: r:v) біля верхнього (нижнього) краю знака: вона не доходить до центра
    // голівки, а закінчується біля її краю (хрестик не зафарбований). Вертикаль стає штилем і дотягується до центра голівки.
    for (const q of gs) {
      if (q.lab !== "r:v" || q.used || q.w > 0.9 || q.h < 2.0 * st.sp || !(g.x0 - 0.9 <= q.cx && q.cx <= g.x1 + 0.9)) continue
      if (Math.abs(q.y1 - g.y0) <= 1.2) {
        q.lab = "m:stem"
        q.y1 = g.cy
        break
      }
      if (Math.abs(q.y0 - g.y1) <= 1.2) {
        q.lab = "m:stem"
        q.y0 = g.cy
        break
      }
    }
  }
}

/** Замітки збирання сторінок (врізки тощо): скидаються в readFile, readLoaded додає їх до заміток файлу. */
/** Знаки сторінок файлу (ставить readFile): потрібні звірці такту — «далі на стані нічого не надруковано». */
export const PAGES: G[][] = []

/**
 * Після події до тактової риски на його стані нема непрочитаних нотних знаків (голівок, штилів, пауз, прапорців): голос просто скінчився,
 * паузи в друку не намальовано (фортепіанний запис, арпеджіо під лігою), — не втрачені ноти. Перенос _empty_tail з tools/scan/score.py.
 */
function emptyTail(ev: Ev): boolean {
  const part = ev.part as Measure | undefined
  if (!part || part.page === undefined || part.page === null || part.page >= PAGES.length) return false
  const st = ev.staff
  const sp = st.sp
  for (const g of PAGES[part.page]) {
    if (g.used || g.x0 <= ev.x + 0.5 * sp || g.x1 >= part.x1 + 0.3 || !(st.top - 1.2 * sp <= g.cy && g.cy <= st.bot + 1.2 * sp)) continue
    const lab = g.lab ?? ""
    if (lab === "" || lab.startsWith("m:head") || lab.startsWith("m:stem") || lab.startsWith("m:rest") || lab.startsWith("m:flag")) return false
  }
  return true
}

export const NOTES: string[] = []

/**
 * Врізка: малий нотоносець (п'ять коротких ліній 8–30 pt з кроком 2,4–4,6 pt, зазвичай поруч зі словом темпу в куті аркуша) з
 * двома-трьома голівками БЕЗ штилів і косою лінією між ними — вказівка стартових тонів, а не нота п'єси. Врізка з голівками
 * БЕЗ штилів знімається цілком (лінії, голівки, коса лінія, ключ ліворуч) із заміткою; врізка зі штилями (оссія — справжні
 * ноти) не чіпається. Перенос _inset_staves з tools/scan/score.py.
 */
function insetStaves(gs: G[], pageNo: number) {
  const lines = gs.filter((g) => g.lab === "r:h" && !g.used && g.h <= 0.5 && g.w >= 8.0 && g.w <= 30.0)
  const ys: number[] = []
  for (const g of stableSort(lines, (g) => g.cy)) if (!ys.length || g.cy - ys[ys.length - 1] > 0.25) ys.push(g.cy)
  const usedY = new Set<string>()
  for (let i = 0; i + 4 < ys.length; i++) {
    const grp = ys.slice(i, i + 5)
    const gaps = grp.slice(1).map((b, k) => b - grp[k])
    if (gaps.some((d) => !(d >= 2.4 && d <= 4.6)) || Math.max(...gaps) - Math.min(...gaps) > 0.35 || grp.some((y) => usedY.has(y.toFixed(2)))) continue
    const mine = lines.filter((g) => grp.some((y) => Math.abs(g.cy - y) <= 0.25))
    const x0 = Math.min(...mine.map((g) => g.x0))
    const x1 = Math.max(...mine.map((g) => g.x1))
    const gap = gaps.reduce((a, b) => a + b, 0) / 4
    const top = grp[0] - 2 * gap
    const bot = grp[4] + 2 * gap
    const inside = (g: G, m = 1.5) => x0 - m <= g.cx && g.cx <= x1 + m && top <= g.cy && g.cy <= bot
    const heads = gs.filter((g) => isHeadLab(g.lab) && !g.used && inside(g))
    if (!heads.length || gs.some((g) => g.lab === "m:stem" && inside(g))) continue
    for (const g of mine) g.used = "inset"
    for (const g of heads) g.used = "inset"
    for (const g of gs) {
      const clef = (g.lab ?? "").startsWith("m:clef")
      if (g.used || !inside(g, clef ? 14.0 : 1.5)) continue
      if (g.lab === null || ["line", "arc", "arc.dashed", "m:ledger", "r:h", "r:v"].includes(g.lab) || clef) g.used = "inset"
    }
    for (const y of grp) usedY.add(y.toFixed(2))
    NOTES.push(`стр. ${pageNo + 1}: врезка — малый нотоносец с ${heads.length} головками без штилей (x ${fmt(x0, 0)}, y ${fmt(grp[0], 0)}): указание стартовых тонов, не нота пьесы — пропущено`)
  }
}

/**
 * Пунктирна ліга (ліга фрази лише для частини куплетів), намальована штрихами: кожен штрих — ланцюжок крихітних відрізків
 * (по 0,7 pt, товщина лінії 0,72; на рівному місці дуги відрізок на весь штрих, до 4,5 pt), а між штрихами просвіт такої самої довжини. Куски лежали «line» і «r:h» в залишку. Дотичні
 * кінцями куски — один штрих; штрихи з просвітом до 7 pt, що йдуть однією плавною кривою (нахил змінюється в один бік), — одна
 * дуга «arc.dashed», яку далі розбирає marks.place так само, як пунктирну дугу зі штрихового контуру. Пряма пунктирна лінія
 * («8va», педаль) дугою не вважається: у дуги нахил змінюється не менше ніж на 20°, а середина провисає від хорди не менше ніж
 * на 0,6 pt. Перенос _dashed_arcs з tools/scan/score.py.
 */
type DashPiece = { a: [number, number]; b: [number, number]; g: G }
type Dash = { start: [number, number]; end: [number, number]; pts: [number, number][]; gs: G[] }

function dashedArcs(gs: G[]) {
  const pool: DashPiece[] = []
  for (const g of gs) {
    if (g.used || (g.lab !== "line" && g.lab !== "r:h") || g.w > 4.5 || g.h > 1.0) continue
    let a: [number, number]
    let b: [number, number]
    if (g.lab === "line") {
      const e = (g.extra ?? {}) as { p0?: number[]; p1?: number[]; width?: number }
      if (!e.p0 || !e.p1 || (e.width ?? 9.0) > 1.0) continue
      a = [g.x0 + e.p0[0], g.y0 + e.p0[1]]
      b = [g.x0 + e.p1[0], g.y0 + e.p1[1]]
    } else {
      if (g.h > 0.8 || g.w < 0.2) continue
      a = [g.x0, g.cy]
      b = [g.x1, g.cy]
    }
    if (a[0] > b[0]) [a, b] = [b, a]
    pool.push({ a, b, g })
  }
  if (pool.length < 3) return
  pool.sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1])
  const nxt = new Map<number, number>()
  const hasPrev = new Set<number>()
  for (let i = 0; i < pool.length; i++) {
    const b = pool[i].b
    let best: [number, number] | null = null
    for (let j = i + 1; j < pool.length; j++) {
      const a2 = pool[j].a
      if (a2[0] - b[0] > 0.4) break
      const dd = Math.max(Math.abs(a2[0] - b[0]), Math.abs(a2[1] - b[1]))
      if (dd <= 0.4 && !hasPrev.has(j) && (best === null || dd < best[0])) best = [dd, j]
    }
    if (best !== null) {
      nxt.set(i, best[1])
      hasPrev.add(best[1])
    }
  }
  const dashes: Dash[] = []
  for (let i = 0; i < pool.length; i++) {
    if (hasPrev.has(i)) continue
    const chain = [i]
    while (nxt.has(chain[chain.length - 1])) chain.push(nxt.get(chain[chain.length - 1])!)
    const pts = [pool[chain[0]].a, ...chain.map((k) => pool[k].b)]
    dashes.push({ start: pts[0], end: pts[pts.length - 1], pts, gs: chain.map((k) => pool[k].g) })
  }
  dashes.sort((p, q) => p.start[0] - q.start[0])
  const taken = new Set<number>()
  const ang = (d: Dash) => (Math.atan2(d.end[1] - d.start[1], Math.max(d.end[0] - d.start[0], 0.05)) * 180) / Math.PI
  for (let i = 0; i < dashes.length; i++) {
    if (taken.has(i)) continue
    const grp = [i]
    let trend = 0
    for (;;) {
      const last = dashes[grp[grp.length - 1]]
      const [ex, ey] = last.end
      let best: [number, number, number] | null = null
      for (let j = grp[grp.length - 1] + 1; j < dashes.length; j++) {
        const dj = dashes[j]
        const gx = dj.start[0] - ex
        if (gx > 7.0) break
        if (taken.has(j) || gx < 0.3) continue
        const gy = dj.start[1] - ey
        if (Math.abs(gy) > 1.6 * gx + 0.8) continue
        const da = ang(dj) - ang(last)
        if (Math.abs(da) > 45) continue
        if (trend && da * trend < 0 && Math.abs(da) > 12) continue
        if (best === null || gx < best[0]) best = [gx, j, da]
      }
      if (best === null) break
      if (Math.abs(best[2]) > 4) trend = best[2] > 0 ? 1 : -1
      grp.push(best[1])
    }
    if (grp.length < 2) continue
    const ds = grp.map((k) => dashes[k])
    const p0 = ds[0].start
    const p1 = ds[ds.length - 1].end
    const span = p1[0] - p0[0]
    if (span < 8.0) continue
    const pts = ds.flatMap((d) => d.pts)
    const chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1.0
    const dev = pts.map((q) => ((q[0] - p0[0]) * (p1[1] - p0[1]) - (q[1] - p0[1]) * (p1[0] - p0[0])) / chord)
    let sag = dev[0]
    for (const v of dev) if (Math.abs(v) > Math.abs(sag)) sag = v
    if (Math.abs(sag) < 0.6 || dev.some((v) => v * sag < -0.35)) continue
    const dang = Math.abs(ang(ds[ds.length - 1]) - ang(ds[0]))
    if (dang < 20 || (ds.length < 3 && (dang < 30 || Math.min(...ds.map((d) => d.gs.length)) < 2))) continue
    for (const k of grp) taken.add(k)
    for (const d of ds) for (const g of d.gs) g.used = "dashed"
    const box = [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))]
    const arc = new G("arc.dashed", box, -1, -1, null)
    arc.size = 1.0
    gs.push(arc)
  }
}

/**
 * Штиль складається з кусків по 4,1 pt (m:stem), але на голівці й поруч із нею куски іншої висоти (4,25 pt) словник знає як
 * «r:v» (вертикальний прямокутник): штиль рвався на частини, не доходив до голівки, і та лишалась «без штиля». Тонкий кусок
 * r:v 3,8–4,6 pt, що лежить на тій самій вертикалі, що й штиль, і торкається його, — частина штиля (ланцюжком). Перенос
 * _join_stem_pieces з tools/scan/score.py.
 */
function joinStemPieces(gs: G[]) {
  const stems = gs.filter((g) => g.lab === "m:stem")
  if (!stems.length) return
  const pieces = gs.filter((g) => g.lab === "r:v" && !g.used && g.w <= 0.5 && g.h >= 3.8 && g.h <= 4.6)
  let changed = true
  while (changed && pieces.length) {
    changed = false
    for (const g of [...pieces]) {
      if (stems.some((q) => Math.abs(q.x0 - g.x0) <= 0.12 && Math.abs(q.x1 - g.x1) <= 0.12 && (Math.abs(g.y0 - q.y1) <= 0.25 || Math.abs(q.y0 - g.y1) <= 0.25 || (q.y0 < g.y1 && g.y0 < q.y1)))) {
        g.lab = "m:stem"
        stems.push(g)
        pieces.splice(pieces.indexOf(g), 1)
        changed = true
      }
    }
  }
}

/** Одна сторінка → системи з тактами й подіями (без часу). */
/**
 * Короткі рисочки (до 1,3 проміжка) на одній вертикалі — не штилі, а частини пунктирних ліній: пунктирна тактова риска (кінець
 * п'єси «Fine», розділ) і гачки кінців ліній «8va» та вольт. Штиль ноти довший за 2,5 проміжка й склеюється з дотичних шматків;
 * коротка рисочка, не взята жодною нотою, — частина малюнка: або в неї є сусіди на тій самій вертикалі (пунктир), або вона (до
 * 2,2 проміжка: два шматки впритул) стоїть поза станом (від 1,5 проміжка) далеко від голівок (гачок). Раніше кожна давала
 * зауваження «штиль без нот» і залишок зі знаків (42 штрихи однієї пунктирної риски в «Любов роднить людей серця»).
 */
function dashStubs(stems: VLine[], heads: Head[], staves: Staff[]): void {
  const short: [VLine, Staff][] = []
  for (const v of stems) {
    if (v.used === "stem" || v.w > 0.6) continue
    const st = nearestStaff(staves, (v.y0 + v.y1) / 2, v.cx)
    if (v.h <= 2.2 * st.sp) short.push([v, st])
  }
  for (const [v, st] of short) {
    const sp = st.sp
    const near = short.filter(([u]) => u !== v && Math.abs(u.cx - v.cx) <= 0.6 && Math.min(Math.abs(u.y0 - v.y1), Math.abs(v.y0 - u.y1)) <= 3.2 * sp)
    const ym = (v.y0 + v.y1) / 2
    const out = ym < st.top - 1.5 * sp || ym > st.bot + 1.5 * sp
    const far = !heads.some((h) => Math.abs(h.cx - v.cx) <= 1.2 * sp && v.y0 - 1.5 * sp <= h.cy && h.cy <= v.y1 + 1.5 * sp)
    if ((near.length > 0 && v.h <= 1.3 * sp) || (out && far)) {
      v.used = "dash"
      for (const g of v.parts) g.used = "dash"
    }
  }
}

export function readPage(gs: G[], scale: number, pageNo: number, problems: string[]): System[] {
  const staves = findStaves(gs, scale)
  if (!staves.length) return []
  insetStaves(gs, pageNo)
  dashedArcs(gs)
  splitNoteGlyphs(gs, staves)
  crossHeads(gs, staves)
  joinStemPieces(gs)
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
  dashStubs(stems, heads, staves)
  for (const v of stems) {
    if (v.used !== "stem" && v.used !== "dash") problems.push(`стр. ${pageNo + 1}: штиль без нот: x ${fmt(v.x, 1)}, y ${fmt(v.y0, 1)}–${fmt(v.y1, 1)}`)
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
    // Двокрапка знака репризи буває намальована двома окремими крапками (через проміжок, в одному стовпці): тоді це «m:dot», а не «m:repdots»
    const dots = gs.filter(
      (g) =>
        (g.lab === "m:repdots" || (g.lab === "m:dot" && !g.used && gs.some((q) => q !== g && q.lab === "m:dot" && !q.used && Math.abs(q.x0 - g.x0) <= 0.3 && Math.abs(q.cy - g.cy) >= 0.7 * sp && Math.abs(q.cy - g.cy) <= 1.3 * sp))) &&
        grp.some((s) => s.top - 1 <= g.cy && g.cy <= s.bot + 1),
    )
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
      findMultirests(gs, staves).filter((r) => grp.includes(r.st)).map((r) => r.bar.cx), // багатотактова пауза — такт, а не «ніщо» перед рискою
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
      // «+» між двома розмірами («6/8 + 9/8») — ті самі «два розміри поруч»: колонки склеюються в одну, як за просвіту менш ніж 0,6
      // проміжка, і «+» входить у знак розміру (раніше — дві колонки, «на станах різний розмір» і залишок «+»)
      const pluses = gs.filter((g) => g.lab === "x:plus" && !g.used && st.top - 0.8 * st.sp <= g.cy && g.cy <= st.bot + 0.8 * st.sp && st.x0 <= g.x0 && g.x0 <= st.x1)
      for (const g of digs) {
        const lastCol = cols[cols.length - 1]
        const pl = lastCol ? pluses.filter((q) => lastCol[lastCol.length - 1].x1 - 0.3 <= q.x0 && q.x1 <= g.x0 + 0.3) : []
        // Два розміри поруч («9/8 6/8») з проміжком до 1,7 інтервалу між знаками, кожен уже з чисельником і знаменником, — подвійний розмір, а не
        // зміна розміру всередині такту (раніше друга колонка перебивала першу: «на станах різний розмір»). Перенос з tools/scan/score.py.
        const full = !!lastCol && lastCol.some((q) => st.step(q.cy) > 4.2) && lastCol.some((q) => st.step(q.cy) < 3.8)
        if (lastCol && (g.x0 - lastCol[lastCol.length - 1].x1 < 0.6 * st.sp || pl.length || (full && g.x0 - lastCol[lastCol.length - 1].x1 < 1.7 * st.sp))) {
          lastCol.push(g)
          for (const q of pl) q.used = "time"
        } else cols.push([g])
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
  for (const sysm of systems) {
    sysm.opens = opens.filter((o) => sysm.staves.includes(o.staff))
    pairBarHalves(sysm)
  }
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
function slotsOf(evs: Ev[], sp: number, reach = 1.4, stemline = false): Ev[][] {
  const slots: Ev[][] = []
  for (const e of stableSort(evs, (e) => e.x)) {
    // stemline — окрема спроба: акорди зі штилями вгору й униз на одній лінії штиля (відстань ≤ 0,4 pt) — одна вертикаль, навіть якщо
    // їхні голівки рознесені далі звичайного («Притчи 8»). Перенос _slots з tools/scan/score.py.
    let mate: Ev[] | null = null
    if (stemline && e instanceof Chord && e.stem !== null && e.dir) {
      for (const sl of slots.slice(-2)) {
        if (sl.some((a) => a instanceof Chord && a.stem !== null && a.dir && a.dir !== e.dir && Math.abs(a.stem.cx - e.stem!.cx) <= 0.4 && Math.abs(a.x - e.x) <= reach * sp)) mate = sl
      }
    }
    if (mate !== null) mate.push(e)
    else if (slots.length && e.x - slots[slots.length - 1][0].x <= 0.45 * sp) slots[slots.length - 1].push(e)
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
/** Події частини такту → вертикалі для розбору в три голоси: ноти ближче за 0,9 проміжка — одна вертикаль (див. _slots3 у score.py). */
function slots3(evs: Ev[], sp: number): Ev[][] {
  const out: Ev[][] = []
  for (const e of stableSort(evs, (e) => e.x)) {
    const last = out[out.length - 1]
    if (last && e.x - last[last.length - 1].x <= 0.9 * sp) last.push(e)
    else out.push([e])
  }
  return out
}

/** Усі впорядковані вибірки по n різних елементів із items (itertools.permutations). */
function permutations<T>(items: T[], n: number): T[][] {
  if (n === 0) return [[]]
  const out: T[][] = []
  items.forEach((x, i) => {
    for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)], n - 1)) out.push([x, ...rest])
  })
  return out
}

/**
 * Запасний розбір стану в ТРИ голоси — для такту, який на двох не зійшовся, а на вертикалі стоять дві ноти зі штилями в
 * один бік і різної тривалості («Что меня ожидает в пути»). Перенос _walk3 з tools/scan/score.py (докладно — там).
 * Повертає [голоси 0..2, кінці, зауваження] або null, якщо на цьому стані три голоси не потрібні.
 */
/** Події частини такту → вертикалі: події не далі thr·sp від першої події вертикалі — одна вертикаль (див. _slotsx у score.py). */
function slotsX(evs: Ev[], sp: number, thr: number): Ev[][] {
  const out: Ev[][] = []
  for (const e of stableSort(evs, (e) => e.x)) {
    const last = out[out.length - 1]
    if (last && e.x - last[0].x <= thr * sp) last.push(e)
    else out.push([e])
  }
  return out
}

/**
 * Загальний пошук трьох голосів стану для такту, що не зійшовся ні на двох, ні на «трьох за штилями» (walk3): голоси — послідовності подій
 * без пропусків, усі починаються з нуля й кінчаються на L; події однієї вертикалі починаються одночасно й ідуть у різні голоси; вертикалі
 * йдуть зліва направо за зростанням часу. З розв'язків — з найменшою ціною: нота зі штилем угору в голосі 0, униз — в голосі 1, третій голос —
 * будь-який (трохи дорожче). Перенос _search3 з tools/scan/score.py.
 */
function search3(slots: Ev[][], L: Dur, limit = 60000): { slot: Ev[]; perm: number[]; T: Dur }[] | null {
  const n = slots.length
  const sols: { slot: Ev[]; perm: number[]; T: Dur }[][] = []
  let nodes = 0
  const rec = (i: number, ends: Dur[], prevT: Dur | null, plan: { slot: Ev[]; perm: number[]; T: Dur }[]) => {
    nodes++
    if (nodes > limit) return
    if (i === n) {
      const used = ends.filter((e) => dCmp(e, 0) > 0)
      if (used.length >= 2 && used.every((e) => dEq(e, L))) sols.push([...plan])
      return
    }
    const slot = slots[i]
    const k = slot.length
    if (k > 3) return
    const cands: Dur[] = []
    for (const e of ends) if (dCmp(e, L) < 0 && !cands.some((c) => dEq(c, e))) cands.push(e)
    cands.sort(dCmp)
    for (const T of cands) {
      if (i > 0 && prevT !== null && dCmp(T, prevT) <= 0) continue
      const free = [0, 1, 2].filter((v) => dEq(ends[v], T))
      if (free.length < k) continue
      for (const perm of permutations(free, k)) {
        const next = [...ends]
        let ok = true
        for (let q = 0; q < k; q++) {
          next[perm[q]] = dAdd(T, slot[q].dur())
          if (dCmp(next[perm[q]], L) > 0) {
            ok = false
            break
          }
        }
        if (ok) rec(i + 1, next, T, [...plan, { slot, perm, T }])
      }
    }
  }
  rec(0, [0, 0, 0], null, [])
  if (!sols.length) return null
  const cost = (sol: { slot: Ev[]; perm: number[] }[]) => {
    let c = 0
    for (const { slot, perm } of sol) {
      for (let q = 0; q < slot.length; q++) {
        const ev = slot[q]
        const d = ev instanceof Chord ? ev.dir : null
        const v = perm[q]
        if (v === 0 && d === "down") c += 1
        else if (v === 1 && d === "up") c += 1
        else if (v === 2) c += 0.5
      }
    }
    return c
  }
  let best = sols[0]
  let bc = cost(best)
  for (const s of sols.slice(1)) {
    const c = cost(s)
    if (c < bc) {
      best = s
      bc = c
    }
  }
  return best
}

/** Пошук трьох голосів (search3) на кількох розбиттях на вертикалі; з apply пише час і голос у події. Перенос _walk3g. */
function walk3g(partsEvents: Ev[][], sp: number, L: Dur, apply: boolean): [Ev[][], Dur[], string[]] | null {
  for (const thr of [0.9, 1.6, 2.2]) {
    const slots: Ev[][] = []
    for (const evs of partsEvents) slots.push(...slotsX(evs, sp, thr))
    const sol = search3(slots, L)
    if (sol === null) continue
    const v: Ev[][] = [[], [], []]
    for (const { slot, perm, T } of sol) {
      for (let q = 0; q < slot.length; q++) {
        if (apply) {
          slot[q].t = T
          slot[q].voice = perm[q]
        }
        v[perm[q]].push(slot[q])
      }
    }
    if (v.every((x) => x.length)) return [v, [L, L, L], []]
  }
  return null
}

function walk3(partsSlots: Ev[][], _where: string, _si: number, L: Dur | null, apply: boolean, need0: Dur[] = [0, 0, 0]): [Ev[][], Dur[], string[]] | null {
  let extra: number | null = null
  for (const slot of partsSlots) {
    for (const d of [0, 1]) {
      const ev = slot.filter((e) => pref(e) === d && e instanceof Chord)
      if (ev.length >= 2 && new Set(ev.map((e) => dStr(e.dur()))).size >= 2 && extra === null) extra = d
    }
  }
  if (extra === null) return null
  const elig: Record<number, number[]> = { 0: extra === 0 ? [0, 2] : [0], 1: extra === 1 ? [1, 2] : [1] }
  const t: Dur[] = [0, 0, 0]
  const v: Ev[][] = [[], [], []]
  const last: (number | null)[] = [null, null, null]
  let need = [...need0]
  const top = (e: Ev) => Math.max(...(e as Chord).heads.map((h) => h.step))
  for (const slot of partsSlots) {
    if (slot.some((e) => pref(e) === null || !(e instanceof Chord))) return null // паузи й ноти без штиля — не цей випадок
    const evs: Ev[][] = []
    for (const d of [0, 1]) {
      let ev = stableSort(slot.filter((e) => pref(e) === d), (e) => -top(e))
      // дві ноти одного напряму й однієї тривалості — один акорд (як у двоголосому розборі)
      if (ev.length === 2 && dEq(ev[0].dur(), ev[1].dur())) {
        if (apply) {
          const [a, b] = ev as Chord[]
          a.freeze()
          a.heads = stableSort([...new Set([...a.heads, ...b.heads])], (h) => h.step)
          b.t = null
          b.voice = null
          b.merged = true
          b.merged_into = a
          a.slur_start += b.slur_start
          a.slur_end += b.slur_end
          b.slur_start = 0
          b.slur_end = 0
        }
        ev = ev.slice(0, 1)
      }
      if (ev.length > elig[d].length) return null
      evs.push(ev)
    }
    // Усі призначення нот вертикалі голосам свого напряму: менше «простою», потім — вища нота має менший номер голосу, потім
    // — ближча за висотою до останньої ноти голосу.
    let best: { key: [Dur, number, number, number[]]; plan: [number, Ev][]; st: Dur } | null = null
    for (const pu of permutations(elig[0], evs[0].length)) {
      for (const pd of permutations(elig[1], evs[1].length)) {
        const plan: [number, Ev][] = [...pu.map((k, i) => [k, evs[0][i]] as [number, Ev]), ...pd.map((k, i) => [k, evs[1][i]] as [number, Ev])]
        if (!plan.length) continue
        const st = dMax(plan.map(([k]) => t[k]))
        const idle = dSum(plan.map(([k]) => dSub(st, t[k])))
        let inv = 0
        for (let i = 0; i < plan.length; i++) for (let j = i + 1; j < plan.length; j++) if (pref(plan[i][1]) === pref(plan[j][1]) && (top(plan[i][1]) - top(plan[j][1])) * (plan[i][0] - plan[j][0]) > 0) inv++
        let pitch = 0
        for (const [k, e] of plan) if (last[k] !== null) pitch += Math.abs(top(e) - (last[k] as number))
        const key: [Dur, number, number, number[]] = [idle, inv, pitch, plan.map(([k]) => k)]
        const less = (a: typeof key, b: typeof key) => {
          const c = dCmp(a[0], b[0])
          if (c) return c < 0
          if (a[1] !== b[1]) return a[1] < b[1]
          if (a[2] !== b[2]) return a[2] < b[2]
          for (let i = 0; i < Math.min(a[3].length, b[3].length); i++) if (a[3][i] !== b[3][i]) return a[3][i] < b[3][i]
          return a[3].length < b[3].length
        }
        if (best === null || less(key, best.key)) best = { key, plan, st }
      }
    }
    if (best === null) continue
    const { plan, st } = best
    // Спільний штиль (див. _walk3): акорд на одну подію, а голос протилежного напряму щойно звільнився й має нестачу
    if (plan.length === 1 && plan[0][1] instanceof Chord && (plan[0][1] as Chord).heads.length >= 2) {
      const [k0, e0] = plan[0] as [number, Chord]
      const d0 = pref(e0) as 0 | 1
      const opp = elig[1 - d0].filter((q) => dEq(t[q], st) && dCmp(need[q], e0.dur()) >= 0 && dCmp(need[q], 0) > 0)
      if (opp.length) {
        const q = opp.reduce((m, o) => ((last[o] !== null ? Math.abs(top(e0) - (last[o] as number)) : 99) < (last[m] !== null ? Math.abs(top(e0) - (last[m] as number)) : 99) ? o : m))
        need = [...need]
        need[q] = dSub(need[q], e0.dur())
        let edgeStep: number | null = null
        if (apply) {
          e0.freeze()
          const edge = d0 === 0 ? e0.heads.reduce((m, h) => (h.step < m.step ? h : m)) : e0.heads.reduce((m, h) => (h.step > m.step ? h : m))
          const m = mirror(e0, [edge])
          e0.heads = e0.heads.filter((h) => h !== edge)
          e0.t = st
          e0.voice = k0
          m.t = st
          m.voice = q
          v[q].push(m)
          edgeStep = edge.step
        } else v[q].push(e0)
        t[q] = dAdd(st, e0.dur())
        last[q] = edgeStep
      }
    }
    for (const [k, e] of plan) {
      if (apply) {
        e.t = st
        e.voice = k
      }
      v[k].push(e)
      t[k] = dAdd(st, e.dur())
      last[k] = top(e)
    }
  }
  if (apply) {
    // Голос, що скінчився раніше такту (наскрізна порожня нота, далі в нього нічого не надруковано), — прихована пауза до
    // кінця такту, а не помилка: події без місця лишилися б в остатку, а їх нема.
    const full = L === null ? dMax(t) : L
    for (let k = 0; k < 3; k++) if (v[k].length && dCmp(t[k], full) < 0) (v[k][v[k].length - 1] as Ev & { short_ok?: boolean }).short_ok = true
  }
  return [v, t, []]
}

/** Пари акордів різних штилів (вгору й униз) і різної тривалості на спільній голівці, у якої крапки ще не розділені. Перенос _shared_dot_pairs. */
function sharedDotPairs(partsEvents: Ev[][]): [Chord, Chord][] {
  const cs: Chord[] = []
  for (const evs of partsEvents) for (const e of evs) if (e instanceof Chord && e.size > 0.9 && e.stem !== null && e.dots >= 1 && e._dots === undefined) cs.push(e)
  const out: [Chord, Chord][] = []
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i]
    for (const b of cs.slice(i + 1)) {
      if (a.dir === b.dir || a.staff !== b.staff || Math.abs(a.x - b.x) > 0.6 * a.staff.sp || a.base() === b.base()) continue
      if (a.heads.some((h1) => b.heads.some((h2) => h1 === h2 || (h1.step === h2.step && Math.abs(h1.cx - h2.cx) < 0.6 * a.staff.sp)))) out.push([a, b])
    }
  }
  return out
}

/**
 * Акорди, в яких крапка подовження могла бути крапкою staccato: її центр стоїть під (над) чужою голівкою по центру голівки, поза її висотою.
 * Самою геометрією не вирішити (у нижнього голосу справжня крапка теж стоїть під голівкою верхнього), тож це лише кандидати — беруться,
 * коли такт не сходиться, а зі знятою крапкою сходиться. Перенос _stac_dot_chords з tools/scan/score.py.
 */
function stacDotChords(partsEvents: Ev[][], sp: number): [Chord, G[]][] {
  const chords: Chord[] = []
  for (const evs of partsEvents) for (const e of evs) if (e instanceof Chord && e.size > 0.9) chords.push(e)
  const heads = chords.flatMap((c) => c.heads)
  const out: [Chord, G[]][] = []
  for (const c of chords) {
    if (c.dots < 1 || c._dots !== undefined) continue
    const gl = c.heads.flatMap((h) => h.dot_gs)
    if (gl.length && gl.some((g) => c.heads.some((h) => heads.some((o) => o !== h && Math.abs(g.cx - o.g.cx) <= 0.32 * o.g.w && (g.cy > o.g.y1 + 0.2 * sp * o.size || g.cy < o.g.y0 - 0.2 * sp * o.size) && Math.abs(g.cy - o.g.cy) <= 3.0 * o.size * sp))))
      out.push([c, gl])
  }
  return out
}

function walkVoices(partsEvents: Ev[][], sp: number, where: string, si: number, L: Dur | null = null): [Ev[][], Dur[], string[]] {
  const attempt = (): [[Ev[][], [Dur, Dur]] | null, boolean] => {
    let chosen: [Ev[][], [Dur, Dur]] | null = null
    let chosenOk = false
    // Третя спроба — «широка» вертикаль (ноти ближче за 0,9 проміжка — один час): головки двох голосів на відстані терції стоять
    // зі зсувом більшим, ніж сусідні щаблі, і звичайний розбір ставив їх одну за одною («Ты предвечен»).
    for (const [reach, stl] of [[1.4, false], [3.1, false], ["wide", false], [1.4, true], [3.1, true]] as const) {
      const slots: Ev[][] = []
      for (const evs of partsEvents) slots.push(...(reach === "wide" ? slots3(evs, sp) : slotsOf(evs, sp, reach, stl)))
      const [v0, ends] = walk(slots, where, si, [0, 0], false)
      const own: [Dur, Dur] = [dSum(v0[0].map((e) => e.dur())), dSum(v0[1].map((e) => e.dur()))] // свої тривалості голосу (без пропусків)
      const target = L !== null && dCmp(ends[0], L) <= 0 && dCmp(ends[1], L) <= 0 ? L : dMax(ends)
      const need: [Dur, Dur] = [dSub(target, own[0]), dSub(target, own[1])]
      const [, e2, p2] = walk(slots, where, si, need, false)
      const ok = !p2.length && dEq(e2[0], e2[1]) && (L === null || dEq(e2[0], L))
      if (chosen === null || ok) {
        chosen = [slots, need]
        chosenOk = ok
      }
      if (ok) break
    }
    return [chosen, chosenOk]
  }
  let [chosen, chosenOk] = attempt()
  if (!chosenOk && L !== null) {
    // Спільна голівка двох голосів (штиль угору й униз, ноти різної тривалості) з ОДНІЄЮ крапкою: крапка належить одному з голосів,
    // а обидва записи брали її собі («Я жду Тебя»: чверть з крапкою вгорі й восьма внизу на одній голівці — у нижнього голосу
    // тривалостей 104 при такті 96). Пробуються поділи крапки між голосами; приймається той, за якого голоси дають такт; не
    // зійшовся жоден — усе лишається як було. Перенос walk_voices з tools/scan/score.py.
    const pairs = sharedDotPairs(partsEvents).slice(0, 3)
    if (pairs.length) {
      const total = 3 ** pairs.length
      for (let n = 1; n < total; n++) {
        const combo: number[] = []
        for (let k = 0, m = n; k < pairs.length; k++, m = Math.floor(m / 3)) combo.unshift(m % 3)
        for (let k = 0; k < pairs.length; k++) {
          if (combo[k] === 1) pairs[k][1]._dots = 0
          else if (combo[k] === 2) pairs[k][0]._dots = 0
        }
        const [ch2, ok2] = attempt()
        if (ok2) {
          chosen = ch2
          chosenOk = true
          break
        }
        for (const [a, b] of pairs) {
          a._dots = undefined
          b._dots = undefined
        }
      }
    }
  }
  if (!chosenOk && L !== null) {
    // Крапка staccato під голівкою («Когда придёт весна»: повторні акорди восьмими зі staccato під кожним, одну крапку прочитано крапкою
    // подовження — «8.» замість «8»). Пробуються зняття крапки в одного кандидата, в усіх і в пар; приймається перше, за якого голоси
    // дають такт; знята крапка повертається знакам гри (staccato). Перенос walk_voices з tools/scan/score.py.
    const cands = stacDotChords(partsEvents, sp).slice(0, 8)
    if (cands.length) {
      const combos: number[][] = cands.map((_, k) => [k])
      if (cands.length > 1) combos.push(cands.map((_, k) => k))
      let pairsN = 0
      for (let a = 0; a < cands.length && pairsN < 20; a++) for (let b = a + 1; b < cands.length && pairsN < 20; b++, pairsN++) combos.push([a, b])
      const seen = new Set<string>()
      for (const combo of combos) {
        const key = combo.join(",")
        if (seen.has(key)) continue
        seen.add(key)
        for (const k of combo) cands[k][0]._dots = 0
        const [ch2, ok2] = attempt()
        if (ok2) {
          chosen = ch2
          chosenOk = true
          for (const k of combo) for (const g of cands[k][1]) g.used = null
          break
        }
        for (const k of combo) cands[k][0]._dots = undefined
      }
    }
  }
  if (!chosenOk) {
    // Не зійшлося на двох голосах: якщо на вертикалі дві ноти зі штилями в один бік і різної тривалості, пробуємо три голоси.
    // Приймається, лише коли всі голоси вкладаються в такт, два з них — рівно в нього, а подій без місця нема.
    const sl3: Ev[][] = []
    for (const evs of partsEvents) sl3.push(...slots3(evs, sp))
    const r3a = walk3(sl3, where, si, L, false)
    if (r3a !== null) {
      const need3: Dur[] = L !== null ? r3a[1].map((x) => (dCmp(x, L) < 0 ? dSub(L, x) : 0)) : [0, 0, 0]
      const r3 = walk3(sl3, where, si, L, false, need3)!
      const [v3, t3, p3] = r3
      const target = L !== null ? L : dMax(t3)
      if (!p3.length && v3[2].length && t3.every((x) => dCmp(x, target) <= 0) && t3.filter((x) => dEq(x, target)).length >= 2) return walk3(sl3, where, si, L, true, need3)!
    }
    // Не зійшлося й на трьох голосах за штилями: загальний пошук трьох голосів. Перенос walk_voices з tools/scan/score.py.
    if (L !== null) {
      const r3g = walk3g(partsEvents, sp, L, true)
      if (r3g !== null) return r3g
    }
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

/**
 * Голос, що переходить зі стану на стан («Над Голгофой тучи», «Боже, в мире суеты»: арпеджіо восьмими йде через обидва стани рояля). Кожна
 * частина читається своїм голосом з нуля, і на вертикалях між станами час розходиться. Дві частини (на різних станах), кожна коротша за такт,
 * що дають разом рівно такт (e_A + e_B = L), усі події яких стоять на різних вертикалях (не ближче 0,45 проміжка), — один голос: час подій
 * рахується по порядку зліва направо через обидва стани. Хвости частин до такту — не втрачені ноти. Перенос _join_cross_staff з tools/scan/score.py.
 */
function joinCrossStaff(bar: Bar, raw: Record<number, Ev[][]>, ends: Map<string, Dur>, L: Dur | null, sp: number) {
  if (L === null) return
  const cand: [number, number, Ev[]][] = []
  for (const si of Object.keys(raw).map(Number)) {
    raw[si].forEach((v, k) => {
      const ev = (v ?? []).filter((e) => e.t !== null && e.t !== undefined && !e.measure && !e.mirror)
      const en = ends.get(`${si}|${k}`)
      if (ev.length && en !== undefined && dCmp(en, 0) > 0 && dCmp(en, L) < 0 && dEq(ev.reduce((m, e) => (dCmp(e.t!, m) < 0 ? e.t! : m), ev[0].t!), 0)) cand.push([si, k, ev])
    })
  }
  const done = new Set<string>()
  for (let a = 0; a < cand.length; a++) {
    const [sa, ka, va] = cand[a]
    if (done.has(`${sa}|${ka}`)) continue
    for (let b = a + 1; b < cand.length; b++) {
      const [sb, kb, vb] = cand[b]
      if (sb === sa || done.has(`${sb}|${kb}`)) continue
      if (!dEq(dAdd(ends.get(`${sa}|${ka}`)!, ends.get(`${sb}|${kb}`)!), L)) continue
      if (va.some((ea) => vb.some((eb) => Math.abs(ea.x - eb.x) <= 0.45 * sp))) continue
      let t: Dur = 0
      for (const e of stableSort([...va, ...vb], (e) => e.x)) {
        e.t = t
        t = dAdd(t, e.dur())
      }
      if (!dEq(t, L)) continue
      ends.set(`${sa}|${ka}`, L)
      ends.set(`${sb}|${kb}`, L)
      done.add(`${sa}|${ka}`)
      done.add(`${sb}|${kb}`)
      bar.notes.push(`${bar.where()}: голос идёт через два стана (${sa + 1} и ${sb + 1}) — время событий считается слева направо через оба стана`)
      break
    }
  }
}

/**
 * Прихована пауза за вирівнюванням станів. Час події — сума тривалостей голосу до неї, але в виданні події різних станів на
 * одній вертикалі стоять в один час. Якщо голос «відстає» від сусіднього стану (його подія на цій вертикалі починається
 * раніше, ніж у стану, чий голос рівно в такт), а після зсуву він усе ще вкладається в такт, — у голосі не надрукована пауза
 * (прихована, як у Finale) завдовжки з відставання, і події голосу з цієї вертикалі зсуваються на неї («Гаснет над землёй»,
 * такт 20). Загублена крапка тут виключена: крапка, не взята в читання, лишилась би знаком без місця, а такий файл «нечистий».
 * Кожен зсув — у замітки. Перенос _align_gaps з tools/scan/score.py.
 */
function alignGaps(bar: Bar, raw: Record<number, Ev[][]>, ends: Map<string, Dur>, L: Dur | null, sp: number) {
  if (L === null) return
  for (const p of bar.parts) {
    const evs: [Ev, number, number][] = []
    for (const si of Object.keys(raw).map(Number)) {
      raw[si].forEach((v, k) => {
        for (const e of v ?? []) if (e.part === p && e.t !== null && e.t !== undefined && !e.measure) evs.push([e, si, k])
      })
    }
    const sorted = stableSort(evs, (z) => z[0].x)
    const groups: [Ev, number, number][][] = []
    for (const z of sorted) {
      const last = groups[groups.length - 1]
      if (last && z[0].x - last[last.length - 1][0].x <= 0.45 * sp) last.push(z)
      else groups.push([z])
    }
    for (const g of groups) {
      const tmax = dMax(g.map((z) => z[0].t as Dur))
      if (g.every((z) => dEq(z[0].t as Dur, tmax))) continue
      // ведучий — голос іншого стану, що кінчається рівно в такт
      const lead = g.filter((z) => dEq(z[0].t as Dur, tmax) && ends.has(`${z[1]}|${z[2]}`) && dEq(ends.get(`${z[1]}|${z[2]}`)!, L))
      if (!lead.length) continue
      for (const [e, si, k] of g) {
        if (dCmp(e.t as Dur, tmax) >= 0 || lead.some((z) => z[1] === si)) continue // відстає лише голос іншого стану
        const delta = dSub(tmax, e.t as Dur)
        const end = ends.get(`${si}|${k}`)
        if (end === undefined || dCmp(dAdd(end, delta), L) > 0) continue
        for (const x of raw[si][k]) if (x.t !== null && x.t !== undefined && dCmp(x.t, e.t as Dur) >= 0 && x.x >= e.x - 0.01) x.t = dAdd(x.t, delta)
        ends.set(`${si}|${k}`, dAdd(end, delta))
        bar.notes.push(`${bar.where()}, стан ${si + 1}, голос ${k + 1}: перед событием на x ${fmt(e.x, 0)} не напечатана пауза длиной ${dStr(delta)} — по выравниванию со станом ${lead[0][1] + 1} (скрытая пауза)`)
      }
    }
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
      t.forEach((x, k) => setEnd(si, k, x))
      bar.problems.push(...probs)
    }
  }
  if (!ends.size) {
    bar.length = 0
    bar.voices = raw
    return
  }
  joinCrossStaff(bar, raw, ends, L, sp)
  alignGaps(bar, raw, ends, L, sp)
  const vals = [...ends.values()]
  const full: Dur = L !== null && vals.some((x) => dEq(x, L)) ? L : dMax(vals)
  bar.length = full
  const keys = [...ends.keys()].map((s) => s.split("|").map(Number) as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const [si, k] of keys) {
    const x = ends.get(`${si}|${k}`)!
    if (dCmp(x, full) > 0) bar.problems.push(`${bar.where()}, стан ${si + 1}, голос ${k + 1}: длительностей ${dStr(x)} при такте ${dStr(full)}`)
    else if (dCmp(x, full) < 0 && raw[si][k] && raw[si][k].length) {
      if ((raw[si][k][raw[si][k].length - 1] as Ev & { short_ok?: boolean }).short_ok || emptyTail(raw[si][k][raw[si][k].length - 1])) bar.notes.push(`${bar.where()}, стан ${si + 1}, голос ${k + 1}: короче такта (${dStr(x)} из ${dStr(full)}) — после последней ноты голоса до тактовой черты ничего не напечатано (паузы не нарисованы: скрытая пауза)`)
      else bar.problems.push(`${bar.where()}, стан ${si + 1}, голос ${k + 1}: голос короче такта: ${dStr(x)} из ${dStr(full)}`)
    }
  }
  bar.voices = raw
  // звірка вертикалей між станами: зліва направо час не спадає; на одній вертикалі — один час
  const rawKeys = Object.keys(raw).map(Number).sort((a, b) => staffIds.indexOf(a) - staffIds.indexOf(b))
  for (const p of bar.parts) {
    const pool: Ev[] = []
    for (const si of rawKeys) for (const v of raw[si]) for (const e of v) if (e.part === p && e.t !== null && e.t !== undefined && !e.mirror) pool.push(e)
    let evs = stableSort(pool, (e) => e.x)
    // Два акорди різних штилів на ОДНІЙ лінії штиля (до 0,4 pt) стоять в одному стовпці, хоч голівки рознесені по боках штриха (до
    // 1,5 проміжку): голівка нижнього голосу правіше, і за голівками вона опинялась поряд із чужою нотою наступної долі («Притчи 8»).
    // Стовпець — за найлівішою голівкою. Перенос з tools/scan/score.py.
    const stm = evs.filter((e): e is Chord => e instanceof Chord && e.stem !== null && !!e.dir)
    const colx = new Map<Ev, number>()
    for (const e of stm) {
      for (const f of stm) {
        if (f !== e && f.staff === e.staff && f.dir !== e.dir && Math.abs(f.stem!.cx - e.stem!.cx) <= 0.4 && Math.abs(f.x - e.x) > 0.45 * sp && Math.abs(f.x - e.x) <= 1.5 * sp) colx.set(e, Math.min(colx.get(e) ?? e.x, f.x))
      }
    }
    const cxOf = (e: Ev) => colx.get(e) ?? e.x
    if (colx.size) evs = stableSort(evs, cxOf)
    for (let i = 0; i + 1 < evs.length; i++) {
      const a = evs[i]
      const b = evs[i + 1]
      if (a.measure || b.measure) continue
      if (cxOf(b) - cxOf(a) <= 0.45 * sp) {
        if (!dEq(a.t, b.t)) bar.problems.push(`${bar.where()}: на одной вертикали (x ${fmt(a.x, 0)}) разное время: ${dStr(a.t!)} и ${dStr(b.t!)}`)
      } else if (dCmp(b.t!, a.t!) < 0 && !(a instanceof Rest || b instanceof Rest) && cxOf(b) - cxOf(a) > 1.4 * sp) {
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
  if (own.length >= 3 || new Set(own).size >= 2) return true
  // Два голоси одного стану сходяться в одну довжину, без спільних подій (копій нот на спільному штилі — вони подвоюють обидва
  // голоси, як у «Что меня ожидает в пути»), і довжина кратна долі розміру: такт надрукований нестандартної довжини
  // («Родился Иисус», такт 8). Перенос agree з tools/scan/score.py.
  const sig = bar.sig
  if (own.length === 2 && sig !== null && bar.length !== null && dCmp(bar.length, sig.length) > 0) {
    const beat = sig.den === 8 && sig.num % 3 === 0 ? 24 : 64 / sig.den
    const mirrored = Object.values(bar.voices).some((vs) => (vs ?? []).some((v) => (v ?? []).some((e) => e.mirror)))
    const len = Number(bar.length)
    return !mirrored && beat > 0 && Number.isInteger(len) && len % beat === 0 && len <= 2 * sig.length
  }
  return false
}

/** Файл → (такти п'єси, системи, зауваження, сторінки знаків). load(pno) — знаки сторінки й масштаб набору. */
/**
 * Дві половини ліги по боках однієї тактової риски всередині системи (реприза, вольта): дуга «до риски» і дуга «після риски»
 * на одному стані — одна ліга. Голівки однієї висоти — зв'язувальна, інакше ліга фрази. Пару шукають не далі за 4,5 проміжка
 * одна від одної: між ними немає нот (так їх і вибирала attachArcs).
 */
function pairBarHalves(sysm: System): void {
  const rs = sysm.opens.filter((o) => o.side === "right" && o.bar !== undefined && !o.done)
  const ls = sysm.opens.filter((q) => q.side === "left" && q.bar !== undefined && !q.done)
  const near = (o: OpenArc, q: OpenArc): boolean => o.staff === q.staff && q.arc.x0 - o.arc.x1 >= 0 && q.arc.x0 - o.arc.x1 <= 4.5 * o.staff.sp
  for (const o of rs) {
    // спершу зв'язувальні — голівки однієї висоти (як між системами)
    if (o.head === null) continue
    const q = ls.find((q) => !q.done && near(o, q) && q.head !== null && q.head.step === o.head!.step)
    if (q) {
      o.head.tie = true
      q.head!.tie_src = o.head
      q.done = true
      o.done = true
    }
  }
  for (const o of rs) {
    if (o.done) continue
    const q = ls.find((q) => !q.done && near(o, q))
    if (q && o.chord !== null && q.chord !== null) {
      o.chord.slur_start += 1
      q.chord.slur_end += 1
      q.done = true
      o.done = true
    }
  }
}

export function readFile(nPages: number, load: (pno: number) => [G[], number]): { bars: Bar[]; systems: System[]; problems: string[]; pages: G[][] } {
  const problems: string[] = []
  const systems: System[] = []
  const pages: G[][] = []
  NOTES.length = 0
  PAGES.length = 0
  for (let pno = 0; pno < nPages; pno++) {
    const [gs, scale] = load(pno)
    pages.push(gs)
    PAGES.push(gs)
    systems.push(...readPage(gs, scale, pno, problems))
  }
  for (let k = 0; k + 1 < systems.length; k++) {
    const A = systems[k]
    const B = systems[k + 1]
    // половина біля риски посеред системи (не біля краю), що не зустріла другої половини, на іншу систему не тягнеться
    const rights = A.opens.filter((o) => o.side === "right" && !o.done && (o.edge ?? true))
    const lefts = B.opens.filter((q) => q.side === "left" && !q.done && (q.edge ?? true))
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
    // Дуга між станами (ліга нижнього голосу верхнього стану йде під ним) ближча до сусіднього стану: «найближчий стан» у двох
    // половин на різних рядках буває різним, а ноти — на тому самому стані. Ті, що не знайшли пари за найближчим станом,
    // звіряються за станом своїх нот; уже знайдені пари не змінюються.
    const fits2 = (o: OpenArc, q: OpenArc): boolean => {
      if (q.done || o.chord === null || q.chord === null || A.staves.length !== B.staves.length) return false
      return A.staves.indexOf(o.chord.staff) === B.staves.indexOf(q.chord.staff)
    }
    for (const o of rights) {
      if (o.done || o.head === null) continue
      const q = lefts.find((q) => fits2(o, q) && q.head !== null && q.head.step === o.head!.step)
      if (q) {
        o.head.tie = true
        q.head!.tie_src = o.head
        q.done = true
        o.done = true
      }
    }
    for (const o of rights) {
      if (o.done) continue
      const q = lefts.find((q) => fits2(o, q))
      if (q) {
        o.chord!.slur_start += 1
        q.chord!.slur_end += 1
        q.done = true
        o.done = true
      }
    }
    // Зв'язувальна ліга через кінець системи намальована ОДНІЄЮ половиною (у друку другої немає). Коротка половина (до 5 проміжків) з
    // голівкою і нота тієї самої висоти по інший бік розриву системи на тому самому стані — зв'язувальна ліга: інакше нота береться
    // заново, а не тягнеться. Довгі половини (ліги фрази) й половини біля тактової риски всередині системи не чіпаються.
    // Перенос з tools/scan/score.py.
    if (A.staves.length === B.staves.length && A.measures.length && B.measures.length) {
      for (const o of rights) {
        if (o.done || o.head === null || o.arc.x1 - o.arc.x0 > 5.0 * o.staff.sp) continue
        const cs = ((B.measures[0].events.get(A.staves.indexOf(o.staff)) ?? []) as Ev[]).filter((e): e is Chord => e instanceof Chord).sort((a, b) => a.x - b.x)
        const h2 = cs.length ? cs[0].heads.find((h) => h.step === o.head!.step) : undefined
        if (h2 && h2.tie_src === null && !o.head.tie) {
          o.head.tie = true
          h2.tie_src = o.head
          o.done = true
        }
      }
      for (const q of lefts) {
        if (q.done || q.head === null || q.arc.x1 - q.arc.x0 > 5.0 * q.staff.sp) continue
        const cs = ((A.measures[A.measures.length - 1].events.get(B.staves.indexOf(q.staff)) ?? []) as Ev[]).filter((e): e is Chord => e instanceof Chord).sort((a, b) => a.x - b.x)
        const h0 = cs.length ? cs[cs.length - 1].heads.find((h) => h.step === q.head!.step) : undefined
        if (h0 && !h0.tie && q.head.tie_src === null) {
          h0.tie = true
          q.head.tie_src = h0
          q.done = true
        }
      }
    }
  }
  for (const sysm of systems) {
    for (const o of sysm.opens) {
      if (o.done) continue
      if (o.edge ?? true) problems.push(`стр. ${sysm.page + 1}: половина лиги у края системы без пары (x ${fmt(o.arc.x0, 0)})`)
      else problems.push(`стр. ${sysm.page + 1}: половина лиги у тактовой черты без пары (x ${fmt(o.arc.x0, 0)})`)
    }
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
    // Подвійний розмір: такт не зійшовся з нинішнім розміром, а з іншим із пари сходиться цілком — іде ним. Перенос з tools/scan/score.py.
    if (alts && alts.length && Object.keys(b.voices).length && b.problems.length && sig !== null) {
      const savedNotes = [...b.notes]
      let won: Sig | null = null
      for (const a of alts) {
        if (dEq(a.length, sig.length)) continue
        b.problems = []
        b.notes = [...savedNotes]
        solveBar(b, a)
        if (!b.problems.length) {
          won = a
          break
        }
      }
      if (won === null) {
        b.problems = []
        b.notes = [...savedNotes]
        solveBar(b, sig)
      } else {
        sig = won
        b.sig = won
        b.new_sig = won
        if (!bars.slice(0, i).some((bb) => bb.notes.some((n) => n.includes("двойной размер")))) {
          b.notes.push(`двойной размер ${alts.map((a) => a.text).join(" + ")}: размер выписан в каждом такте, где он меняется`)
        }
      }
    }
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
