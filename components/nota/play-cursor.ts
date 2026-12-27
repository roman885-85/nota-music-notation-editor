/**
 * Курсор місця гри над нотами (власник 12.12: «переключатель отображения места проигрывания и логику отображения места
 * как в программе Songsterr»): де стоїть риска, котрий такт і які ноти звучать. Тут — розрахунок місця за годинником
 * гри; рух, підсвічування й прокрутка — play-strip.ts.
 */
import type { Timeline, TimelineEvent } from "@/lib/nota/midi"
import type { PlayClock } from "@/lib/nota/seq-clock"
import type { ScoreIndex } from "./score-index"
import type { NotaPlayer } from "./use-nota-player"

/** Що треба курсору від програвача. */
export type PlayCursor = {
  timeline: Timeline
  /** Годинник гри: час п'єси, який зараз чути. */
  clock: () => PlayClock
  /** Грає (курсор рухається, прокрутка стежить). */
  playing: boolean
  /** «Грати» натиснуто, звук ще вантажиться: курсор уже там, звідки піде гра. */
  loading: boolean
  /** Скільки разів перемотували: після кожного — до курсора. */
  seeks: number
}

/** Курсор програвача: є, коли ввімкнено «Місце гри» й ноти грають, вантажать звук чи стоять на паузі. */
export function playCursor(p: NotaPlayer): PlayCursor | null {
  if (!p.cursor || !p.timeline || p.status === "idle") return null
  return { timeline: p.timeline, clock: p.clock, playing: p.status === "playing", loading: p.status === "loading", seeks: p.seeks }
}

/** Ключ, ключові знаки й розмір на початку рядка: Verovio малює їх просто в нотоносці, поза голосами. */
const HEAD = ["clef", "keySig", "meterSig"].map((c) => `:scope > g.staff > g.${c}`).join(", ")
/** Ноти, що вступають із такою різницею (секунди), — одна доля: оркестр грає не мить у мить (lib/nota/perform.ts). */
const SAME_BEAT = 0.06
/** Верхня лінія кожного нотоносця такту. */
const STAFF_LINE = ":scope > g.staff > path:first-of-type"
const rects = (list: Iterable<Element>) => [...list].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 || r.height > 0)

type Box = { left: number; right: number; top: number; bottom: number }
/** start — звідки в такті йдуть ноти: на початку рядка перед ними ще ключ, знаки й розмір. */
export type MeasureGeo = Box & { start: number; system: Element | null }
type Point = { t: number; x: number }

/** Розміри нот на екрані для курсора: рахуються раз після малювання, далі — з пам'яті. Відлік — від блоку нот. */
export class CursorGeometry {
  private measures = new Map<number, MeasureGeo | null>()
  private rows = new Map<Element, { top: number; bottom: number }>()
  private xs = new Map<string, number | null>()
  private points = new Map<number, Point[]>()
  private timeline: Timeline | null = null
  constructor(
    private index: ScoreIndex,
    /** Відносно чого стоїть курсор (його батько, position: relative). */
    private frame: Element,
  ) {}

  /**
   * Такт: межі по горизонталі — за лініями нотоносців (рамка самої групи такту ширша: у ній і ліги, що тягнуться в
   * наступні такти, — риска їхала туди й стрибала назад); по вертикалі — увесь рядок нот. Такту на рисунку ще немає
   * (ноти щойно змінили) — найближчий перед ним: курсор не має зникати.
   */
  measure(index: number): MeasureGeo | null {
    const known = this.measures.get(index)
    if (known !== undefined) return known
    let el: Element | undefined
    for (let i = index; i >= 0 && !el; i--) el = this.index.find(`m${i}`)[0]
    let geo: MeasureGeo | null = null
    if (el) {
      const f = this.frame.getBoundingClientRect()
      const system = el.closest("g.system")
      const lines = rects(el.querySelectorAll(STAFF_LINE))
      const edge = lines.length ? lines : [el.getBoundingClientRect()]
      const left = Math.min(...edge.map((r) => r.left))
      const right = Math.max(...edge.map((r) => r.right))
      const head = Math.max(left, ...rects(el.querySelectorAll(HEAD)).map((r) => r.right))
      const pad = Math.min(10, (right - left) * 0.06)
      const row = this.row(system ?? el, f.top)
      geo = { left: left - f.left, right: right - f.left, start: (head > right - pad ? left : head) + pad - f.left, top: row.top, bottom: row.bottom, system }
    }
    this.measures.set(index, geo)
    return geo
  }

  /**
   * Рядок нот по висоті: від верхнього нотоносця до нижнього, з усіма їхніми нотами. Пам'ятаємо теж від блоку нот (top), а
   * не від вікна: ноти відтоді прогорнуть, і риска, пущена з іншого такту того самого рядка, стала б на стільки ж не на
   * своє місце (28.12: виділили ноту раніше в рядку, «Грати» — риска на 1276 px нижче, за краєм вікна).
   */
  private row(system: Element, top: number): { top: number; bottom: number } {
    let row = this.rows.get(system)
    if (!row) {
      const staves = rects(system.querySelectorAll("g.staff"))
      const all = staves.length ? staves : [system.getBoundingClientRect()]
      row = { top: Math.min(...all.map((r) => r.top)) - top, bottom: Math.max(...all.map((r) => r.bottom)) - top }
      this.rows.set(system, row)
    }
    return row
  }

  /** Середина голівки ноти (чи паузи) події. */
  private x(id: string): number | null {
    const known = this.xs.get(id)
    if (known !== undefined) return known
    let x: number | null = null
    for (const el of this.index.find(id)) {
      if (el.closest("[data-id^='Y']")) continue // цифри табулатури — не по них
      const r = (el.querySelector(".notehead") ?? el).getBoundingClientRect()
      if (!r.width) continue
      const cx = r.left + r.width / 2 - this.frame.getBoundingClientRect().left
      if (x === null || cx < x) x = cx
    }
    this.xs.set(id, x)
    return x
  }

  /**
   * Точки руху курсора в такті, що звучить (номер — у шкалі часу): початок такту, кожна нова доля, де вступає нота,
   * і кінець такту — права риска.
   */
  track(timeline: Timeline, occurrence: number): Point[] {
    // Шкала інша (повтори, куплети, метроном) — номери тактів у ній уже про інше.
    if (this.timeline !== timeline) {
      this.timeline = timeline
      this.points.clear()
    }
    const cached = this.points.get(occurrence)
    if (cached) return cached
    const m = timeline.measures[occurrence]
    const geo = this.measure(m.index)
    const out: Point[] = []
    if (geo) {
      for (let i = started(timeline.events, m.start - 1e-6) + 1; i < timeline.events.length; i++) {
        const e = timeline.events[i]
        if (e.start >= m.end) break
        if (e.measure !== m.index) continue
        const x = this.x(e.id)
        if (x === null) continue
        const last = out[out.length - 1]
        if (!last) {
          // Перша нота — на початку такту (музиканти вступають не мить у мить) чи після паузи.
          const late = e.start > m.start + SAME_BEAT
          if (late) out.push({ t: m.start, x: Math.min(x, geo.start) })
          out.push({ t: late ? e.start : m.start, x })
          continue
        }
        // Назад у такті курсор не їде: нота, що вступає пізніше, а стоїть лівіше (форшлаг, другий голос), — на місці.
        const to = Math.max(x, last.x)
        if (to - last.x >= 4 || e.start - last.t >= SAME_BEAT) out.push({ t: e.start, x: to })
      }
      if (!out.length) out.push({ t: m.start, x: geo.start })
      out.push({ t: m.end, x: Math.max(geo.right - Math.min(10, (geo.right - geo.left) * 0.06), out[out.length - 1].x) })
    }
    this.points.set(occurrence, out)
    return out
  }
}

/** Номер останнього, що почалось не пізніше t (−1 — ще нічого): перелік упорядковано за початком. */
function started(list: readonly { start: number }[], t: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].start <= t) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

/** Котрий такт шкали часу звучить у мить t (до першого — перший; −1 — тактів немає). */
export function occurrenceAt(timeline: Timeline, t: number): number {
  return Math.max(timeline.measures.length ? 0 : -1, started(timeline.measures, t))
}

/** Нота світиться, поки звучить, і ще стільки секунд після — між нотами ноти не «блимають». */
export const LINGER = 0.15

/** Для кожної події — найпізніший кінець серед неї й усіх раніших: далі назад можна не шукати. */
const reach = new WeakMap<Timeline, Float64Array>()

/** Події, що звучать у мить t; linger — і ті, що замовкли не більше ніж стільки секунд тому. За часом початку. */
export function soundingAt(timeline: Timeline, t: number, linger = 0): TimelineEvent[] {
  const { events } = timeline
  let ends = reach.get(timeline)
  if (!ends) {
    ends = new Float64Array(events.length)
    let max = -Infinity
    for (let i = 0; i < events.length; i++) ends[i] = max = Math.max(max, events[i].end)
    reach.set(timeline, ends)
  }
  const out: TimelineEvent[] = []
  for (let i = started(events, t); i >= 0 && ends[i] + linger > t; i--) if (events[i].end + linger > t) out.push(events[i])
  return out.reverse()
}

/** Кадр руху: де й якої ширини в мить t (по вертикалі рядок нот один на весь рух). */
export type StripFrame = { t: number; x: number; w: number }
/**
 * Рух риски й підсвіченого такту від такту first до last — у межах одного рядка нот. На новий рядок риска стає разом із
 * прокруткою (play-strip.ts), тож до того чекає в кінці рядка, а не тікає туди, де її не видно.
 */
export type StripPlan = { first: number; last: number; top: number; height: number; line: StripFrame[]; bar: StripFrame[]; system: Element | null }

/** На скільки риска й такт виступають над верхнім нотоносцем і під нижнім. */
const OVER = 8

export function planStrip(geo: Pick<CursorGeometry, "measure" | "track">, timeline: Timeline, occurrence: number, horizon = 30): StripPlan | null {
  const head = timeline.measures[occurrence]
  const box = head && geo.measure(head.index)
  if (!box) return null
  const plan: StripPlan = { first: occurrence, last: occurrence, top: box.top - OVER, height: box.bottom - box.top + OVER * 2, line: [], bar: [], system: box.system }
  for (let k = occurrence; k < timeline.measures.length; k++) {
    const m = timeline.measures[k]
    const g = geo.measure(m.index)
    if (!g || g.system !== box.system || (k > occurrence && m.start > head.start + horizon)) break
    const next = timeline.measures[k + 1]
    const n = next && geo.measure(next.index)
    // Наступний такт — одразу праворуч: риска їде до його першої ноти, не спиняючись перед тактовою рискою.
    const on = !!n && n.system === g.system && Math.abs(n.left - g.right) < 40
    const pts = geo.track(timeline, k)
    pts.forEach((p, i) => plan.line.push({ t: p.t, x: on && i === pts.length - 1 ? Math.max(p.x, geo.track(timeline, k + 1)[0].x) : p.x, w: 0 }))
    plan.bar.push({ t: m.start, x: g.left, w: g.right - g.left }, { t: m.end, x: g.left, w: g.right - g.left })
    plan.last = k
  }
  return plan
}

/** Де риска (чи такт) у мить t за кадрами руху. */
export function frameAt(frames: readonly StripFrame[], t: number): StripFrame {
  let i = frames.length - 1
  while (i > 0 && frames[i].t > t) i--
  const a = frames[i]
  const b = frames[i + 1]
  if (!b || t <= a.t || b.t <= a.t) return a
  const k = (t - a.t) / (b.t - a.t)
  return { t, x: a.x + (b.x - a.x) * k, w: a.w + (b.w - a.w) * k }
}
