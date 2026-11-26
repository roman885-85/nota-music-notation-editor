/**
 * Форми контурів і їхні класи — перенос tools/scan/vec.py (ShapeDict, rel_items) і page.contours.
 *
 * Видавничий набір (CorelDRAW → PDF) малює кожну ноту, штиль, літеру окремим закрашеним контуром; координати лежать
 * на сітці 0,072 pt. Один і той самий знак — один і той самий контур із точністю до зсуву й цієї сітки, тому знаки
 * не «розпізнаються», а звіряються: клас форми = порядок ланок (l — відрізок, c — крива, r — прямокутник, q — чотирикутник)
 * плюс точки відносно лівого верхнього кута рамки з допуском TOL. Різні знаки розходяться не менше ніж на 0,36 pt,
 * один і той самий — не більше ніж на 0,144, тож допуск 0,17 ділить їх без помилок (замір 05.10.2026).
 */
import { maxAbsDiff } from "./geom"

export const maxAbsDiffOf = maxAbsDiff

export const TOL = 0.17

/** Тип малювання: f — заливка, s — обведення, fs — обидва, g — контур знака шрифту (в одиницях кегля ×20). */
export type ShapeType = "f" | "s" | "fs" | "g"

/** Клас форми. rel — точки відносно лівого верхнього кута рамки, підряд x0,y0,x1,y1,… (у Python — float32 N×2). */
export type ShapeClass = {
  id: number
  type: ShapeType
  kind: string
  rel: Float64Array
  w: number
  h: number
  width: number
  n: number
  /** Підпис у словнику підписів (labels.py): «m:…» — нотний знак, «t:х» — літера, «x:…» — службове. */
  label?: string
  /** Нормовані точки (rel / [w, h]) — для літер іншого кегля (page.Labeler._index). */
  norm?: Float64Array
  [extra: string]: unknown
}

/** Скільки точок у ланці кожного виду. */
export const ITEM_POINTS: Record<string, number> = { l: 2, c: 4, r: 2, q: 4 }

/**
 * Класи форм. Перший зустрінутий контур — зразок класу; наступний належить класу, якщо всі його точки лежать у межах tol
 * від точок зразка (порівняння зі зразком, а не ланцюжком, — класи не «розповзаються»). Пошук — по клітинках
 * (тип, вид, ширина, висота), щоб десятки тисяч разових форм (ліги) його не сповільнювали.
 */
export class ShapeDict {
  static CELL = 0.4
  readonly tol: number
  readonly index = new Map<string, number[]>()
  readonly classes: ShapeClass[] = []

  constructor(tol = TOL) {
    this.tol = tol
  }

  private cells(type: string, kind: string, w: number, h: number): string[] {
    const a = Math.trunc(w / ShapeDict.CELL)
    const b = Math.trunc(h / ShapeDict.CELL)
    const out: string[] = []
    for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) out.push(`${type}|${kind}|${a + i}|${b + j}`)
    return out
  }

  find(type: string, kind: string, rel: ArrayLike<number>, w: number, h: number): number | null {
    let best: number | null = null
    let bd = this.tol
    for (const key of this.cells(type, kind, w, h)) {
      const ids = this.index.get(key)
      if (!ids) continue
      for (const ci of ids) {
        const c = this.classes[ci]
        if (Math.abs(c.w - w) > this.tol || Math.abs(c.h - h) > this.tol) continue
        const d = rel.length ? maxAbsDiff(c.rel, rel) : 0
        if (d <= bd) {
          bd = d
          best = ci
        }
      }
    }
    return best
  }

  add(type: ShapeType, kind: string, rel: ArrayLike<number>, w: number, h: number, width = 0, n = 0, extra: Record<string, unknown> = {}): number {
    const ci = this.classes.length
    // У Python rel зберігається float32: повторюємо округлення, щоб порівняння з допуском збігались до останнього знака.
    const r = Float64Array.from(Float32Array.from(rel as ArrayLike<number>))
    this.classes.push({ id: ci, type, kind, rel: r, w: +w, h: +h, width: +width, n, ...extra })
    const key = `${type}|${kind}|${Math.trunc(w / ShapeDict.CELL)}|${Math.trunc(h / ShapeDict.CELL)}`
    const ids = this.index.get(key)
    if (ids) ids.push(ci)
    else this.index.set(key, [ci])
    return ci
  }

  classify(type: ShapeType, kind: string, rel: ArrayLike<number>, w: number, h: number, width = 0): number {
    let ci = this.find(type, kind, rel, w, h)
    if (ci === null) ci = this.add(type, kind, rel, w, h, width)
    this.classes[ci].n += 1
    return ci
  }
}

/** Ланка контуру: вид і її точки (підряд x, y). */
export type Item = { k: string; pts: number[] }

/** Вид і точки класу → ланки [('l', p0, p1) | ('c', p0, p1, p2, p3) | ('r', p0, p1) | ('q', …)]. */
export function relItems(kind: string, rel: ArrayLike<number>): Item[] {
  const out: Item[] = []
  let i = 0
  for (const k of kind) {
    const n = ITEM_POINTS[k]
    const pts: number[] = []
    for (let j = 0; j < n * 2; j++) pts.push(rel[i + j])
    out.push({ k, pts })
    i += n * 2
  }
  return out
}

/** Замкнений шматок контуру: вид і точки (підряд x, y). */
export type Sub = { kind: string; pts: number[] }

/**
 * Контур → замкнені шматки без замикального відрізка (він є не в усіх однаково) — page.contours.
 * Межа шматка — там, де наступна ланка починається не з кінця попередньої (далі за 0,02 pt), або на прямокутнику.
 */
export function contours(kind: string, rel: ArrayLike<number>): Sub[] {
  const subs: Sub[] = []
  let i = 0
  let curK = ""
  let curP: number[] = []
  let last: [number, number] | null = null
  const close = () => {
    if (!curK) return
    let k = curK
    let pts = curP
    const n = pts.length
    if (k.length > 1 && k[k.length - 1] === "l" && n >= 4 && Math.max(Math.abs(pts[n - 2] - pts[0]), Math.abs(pts[n - 1] - pts[1])) < 0.02) {
      k = k.slice(0, -1)
      pts = pts.slice(0, n - 4)
    }
    subs.push({ kind: k, pts })
  }
  for (const k of kind) {
    const n = ITEM_POINTS[k]
    const pts: number[] = []
    for (let j = 0; j < n * 2; j++) pts.push(rel[i + j])
    i += n * 2
    const startsElsewhere = last !== null && (k === "l" || k === "c") && Math.max(Math.abs(pts[0] - last[0]), Math.abs(pts[1] - last[1])) > 0.02
    if (startsElsewhere || ((k === "r" || k === "q") && curK)) {
      close()
      curK = ""
      curP = []
    }
    curK += k
    curP.push(...pts)
    last = k === "l" || k === "c" ? [pts[pts.length - 2], pts[pts.length - 1]] : null
    if (k === "r" || k === "q") {
      close()
      curK = ""
      curP = []
      last = null
    }
  }
  close()
  return subs
}

/** Рамка точок (підряд x, y): [x0, y0, x1, y1]. */
export function bounds(pts: ArrayLike<number>): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i + 1 < pts.length; i += 2) {
    if (pts[i] < x0) x0 = pts[i]
    if (pts[i] > x1) x1 = pts[i]
    if (pts[i + 1] < y0) y0 = pts[i + 1]
    if (pts[i + 1] > y1) y1 = pts[i + 1]
  }
  return [x0, y0, x1, y1]
}

/** Точки, зсунуті на (−dx, −dy). */
export function shifted(pts: ArrayLike<number>, dx: number, dy: number): Float64Array {
  const out = new Float64Array(pts.length)
  for (let i = 0; i + 1 < pts.length; i += 2) {
    out[i] = pts[i] - dx
    out[i + 1] = pts[i + 1] - dy
  }
  return out
}

/** Точки, поділені на (sx, sy). */
export function scaled(pts: ArrayLike<number>, sx: number, sy: number): Float64Array {
  const out = new Float64Array(pts.length)
  for (let i = 0; i + 1 < pts.length; i += 2) {
    out[i] = pts[i] / sx
    out[i + 1] = pts[i + 1] / sy
  }
  return out
}

/** Площа многокутника за формулою шнурків (вершини — усі точки підряд, як у page.shape_rule). */
export function shoelace(pts: ArrayLike<number>): number {
  const n = pts.length / 2
  let s = 0
  for (let i = 0; i < n; i++) {
    const j = (i - 1 + n) % n
    s += pts[2 * i] * pts[2 * j + 1] - pts[2 * i + 1] * pts[2 * j]
  }
  return 0.5 * Math.abs(s)
}
