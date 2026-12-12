/**
 * Курсор місця гри над нотами (власник 12.12: «переключатель отображения места проигрывания и логику отображения места
 * как в программе Songsterr»). Вертикальна риска плавно йде тактом від ноти до ноти, такт, що звучить, ледь
 * підсвічено. Прокрутка — як у Songsterr (songsterr.com/help, «Playback cursor»):
 *  - на новий рядок нот сторінка гортається, лише якщо не видно цього рядка й наступного; на скільки — скільки
 *    вміщається на екрані (рядок стає вгору);
 *  - людина прогорнула сама — гра йде далі, а сторінка не стрибає назад (і через п'ять секунд теж);
 *  - стеження вертається на зміні рядка, якщо гра стрибнула назад або з рядка, який щойно лишили, видно хоч половину;
 *  - пауза й «Грати» — одразу до курсора.
 * Час курсора — те, що чути (useNotaPlayer.now: з поправкою на затримку звуку, Bluetooth — до 0,2 с).
 */
import type { Timeline } from "@/lib/nota/midi"

/** Що треба курсору від програвача. */
export type PlayCursor = {
  timeline: Timeline
  /** Час у п'єсі, який зараз чути, секунди. */
  now: () => number
  /** Грає (курсор рухається, прокрутка стежить). */
  playing: boolean
}

type Box = { left: number; right: number; top: number; bottom: number }
type MeasureGeo = Box & { system: Element | null }

/** Розміри нот на екрані для курсора: рахуються раз після малювання, далі — з пам'яті. */
export class CursorGeometry {
  private measures = new Map<number, MeasureGeo | null>()
  private xs = new Map<string, number | null>()
  private points = new Map<number, { t: number; x: number }[]>()
  systems: Element[] = []
  constructor(
    private root: HTMLElement,
    /** Відносно чого стоїть курсор (його батько, position: relative). */
    private frame: HTMLElement,
    private find: (root: HTMLElement, id: string) => Element[],
  ) {
    this.systems = [...root.querySelectorAll("g.system")]
  }

  private rel(r: DOMRect): Box {
    const f = this.frame.getBoundingClientRect()
    return { left: r.left - f.left, right: r.right - f.left, top: r.top - f.top, bottom: r.bottom - f.top }
  }

  /** Такт: межі по горизонталі — його риски; по вертикалі — від верхнього нотоносця рядка до нижнього. */
  measure(index: number): MeasureGeo | null {
    if (this.measures.has(index)) return this.measures.get(index)!
    const el = this.find(this.root, `m${index}`)[0] ?? null
    let geo: MeasureGeo | null = null
    if (el) {
      const r = this.rel(el.getBoundingClientRect())
      const staves = [...el.querySelectorAll(":scope > g.staff")].map((s) => s.getBoundingClientRect()).filter((s) => s.height > 0)
      const top = staves.length ? Math.min(...staves.map((s) => s.top)) : null
      const bottom = staves.length ? Math.max(...staves.map((s) => s.bottom)) : null
      const f = this.frame.getBoundingClientRect()
      geo = {
        left: r.left,
        right: r.right,
        top: top !== null ? top - f.top : r.top,
        bottom: bottom !== null ? bottom - f.top : r.bottom,
        system: el.closest("g.system"),
      }
    }
    this.measures.set(index, geo)
    return geo
  }

  /** Середина голівки ноти (чи паузи) події. */
  x(id: string): number | null {
    if (this.xs.has(id)) return this.xs.get(id)!
    let x: number | null = null
    for (const el of this.find(this.root, id)) {
      if (el.closest("[data-id^='Y']")) continue // цифри табулатури — не по них
      const head = el.querySelector(".notehead") ?? el
      const r = head.getBoundingClientRect()
      if (!r.width) continue
      const cx = this.rel(r).left + r.width / 2
      if (x === null || cx < x) x = cx
    }
    this.xs.set(id, x)
    return x
  }

  /**
   * Точки руху курсора в такті, що звучить (номер — у шкалі часу): початок такту, кожна нова доля, де вступає нота,
   * і кінець такту — права риска.
   */
  track(timeline: Timeline, occurrence: number): { t: number; x: number }[] {
    const cached = this.points.get(occurrence)
    if (cached) return cached
    const m = timeline.measures[occurrence]
    const geo = this.measure(m.index)
    const out: { t: number; x: number }[] = []
    if (geo) {
      const at = new Map<number, number>()
      for (const e of timeline.events) {
        if (e.start >= m.end) break
        if (e.start < m.start - 1e-6 || e.measure !== m.index) continue
        const x = this.x(e.id)
        if (x === null) continue
        const key = Math.round(e.start * 1000)
        const was = at.get(key)
        if (was === undefined || x < was) at.set(key, x)
      }
      const notes = [...at.entries()].sort((a, b) => a[0] - b[0]).map(([k, x]) => ({ t: k / 1000, x }))
      const pad = Math.min(10, (geo.right - geo.left) * 0.06)
      if (!notes.length || notes[0].t > m.start + 0.02) out.push({ t: m.start, x: notes.length ? Math.min(notes[0].x, geo.left + pad) : geo.left + pad })
      out.push(...notes)
      out.push({ t: m.end, x: geo.right - pad })
    }
    this.points.set(occurrence, out)
    return out
  }
}

/** Котрий такт шкали часу звучить у мить t (останній, що почався). */
export function occurrenceAt(timeline: Timeline, t: number, hint = 0): number {
  const ms = timeline.measures
  if (!ms.length) return -1
  let i = Math.max(0, Math.min(hint, ms.length - 1))
  if (ms[i].start > t) i = 0
  while (i + 1 < ms.length && ms[i + 1].start <= t) i++
  return i
}

/** Де курсор у мить t: x — між точками такту, по вертикалі — рядок нот. */
export function cursorAt(geo: CursorGeometry, timeline: Timeline, occurrence: number, t: number): { x: number; m: MeasureGeo } | null {
  const m = timeline.measures[occurrence]
  if (!m) return null
  const box = geo.measure(m.index)
  if (!box) return null
  const pts = geo.track(timeline, occurrence)
  if (!pts.length) return null
  let x = pts[0].x
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    if (t < a.t) break
    if (!b || t < b.t) {
      x = b && b.t > a.t ? a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t) : a.x
      break
    }
  }
  return { x, m: box }
}

/** Найближча область прокрутки над нотами (якщо ноти в своєму вікні). */
export function scrollBoxOf(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4) return p
  }
  return null
}
