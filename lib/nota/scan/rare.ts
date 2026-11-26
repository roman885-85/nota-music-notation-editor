/**
 * Підпис за рисунком — перенос tools/scan/rare.py (Picture): клас без підпису отримує літеру чи знак за схожістю
 * рисунка з уже підписаними формами словника. Форма приводиться до квадрата N×N (розтягується на всю клітинку),
 * схожість — спільне чорнило до об'єднаного (min/max по клітинках). Підпис дається, лише якщо найближчий дуже
 * схожий, а перший «з іншою літерою» помітно далі.
 *
 * У Python рисунок робив MuPDF (згладжене заповнення); тут — свій растеризатор із точним покриттям по горизонталі
 * й чотирма підрядками по вертикалі (парне-непарне правило, як even_odd у Shape.finish).
 */
import { pyRound } from "./geom"
import { relItems, type ShapeClass } from "./shapes"

export const N = 32
const SUB = 4

/** Клас → рисунок N×N (значення 0…1), розтягнутий на всю клітинку (rare.raster). */
export function raster(c: { kind: string; rel: ArrayLike<number>; w: number; h: number }): Float32Array {
  const sx = N / Math.max(c.w, 1e-6)
  const sy = N / Math.max(c.h, 1e-6)
  // ребра многокутника: криві сплощуються, прямокутник і чотирикутник — чотири ребра
  const edges: number[] = [] // x0, y0, x1, y1
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    if (y0 !== y1) edges.push(x0 * sx, y0 * sy, x1 * sx, y1 * sy)
  }
  // Підшлях починається там, де ланка стартує не з кінця попередньої (так малює PyMuPDF Shape: новий «m»);
  // заливка PDF замикає кожен підшлях сама — додаємо замикальне ребро.
  let startX = 0
  let startY = 0
  let lastX = NaN
  let lastY = NaN
  const closeSub = () => {
    if (!Number.isNaN(lastX) && (lastX !== startX || lastY !== startY)) line(lastX, lastY, startX, startY)
    lastX = NaN
    lastY = NaN
  }
  for (const it of relItems(c.kind, c.rel)) {
    const p = it.pts
    if (it.k === "l" || it.k === "c") {
      if (p[0] !== lastX || p[1] !== lastY) {
        closeSub()
        startX = p[0]
        startY = p[1]
      }
    }
    if (it.k === "l") {
      line(p[0], p[1], p[2], p[3])
      lastX = p[2]
      lastY = p[3]
    } else if (it.k === "c") {
      let px = p[0]
      let py = p[1]
      const steps = 16
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        const u = 1 - t
        const x = u * u * u * p[0] + 3 * u * u * t * p[2] + 3 * u * t * t * p[4] + t * t * t * p[6]
        const y = u * u * u * p[1] + 3 * u * u * t * p[3] + 3 * u * t * t * p[5] + t * t * t * p[7]
        line(px, py, x, y)
        px = x
        py = y
      }
      lastX = p[6]
      lastY = p[7]
    } else if (it.k === "r") {
      closeSub()
      line(p[0], p[1], p[2], p[1])
      line(p[2], p[1], p[2], p[3])
      line(p[2], p[3], p[0], p[3])
      line(p[0], p[3], p[0], p[1])
    } else if (it.k === "q") {
      closeSub()
      line(p[0], p[1], p[2], p[3])
      line(p[2], p[3], p[4], p[5])
      line(p[4], p[5], p[6], p[7])
      line(p[6], p[7], p[0], p[1])
    }
  }
  closeSub()
  const out = new Float32Array(N * N)
  const xs: number[] = []
  for (let row = 0; row < N; row++) {
    for (let s = 0; s < SUB; s++) {
      const y = row + (s + 0.5) / SUB
      xs.length = 0
      for (let e = 0; e < edges.length; e += 4) {
        const y0 = edges[e + 1]
        const y1 = edges[e + 3]
        if (y0 === y1) continue
        if ((y >= y0 && y < y1) || (y >= y1 && y < y0)) xs.push(edges[e] + ((y - y0) * (edges[e + 2] - edges[e])) / (y1 - y0))
      }
      if (xs.length < 2) continue
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, xs[k])
        const b = Math.min(N, xs[k + 1])
        if (b <= a) continue
        let col = Math.floor(a)
        while (col < N && col < b) {
          const cover = Math.min(b, col + 1) - Math.max(a, col)
          out[row * N + col] += cover / SUB
          col++
        }
      }
    }
  }
  for (let i = 0; i < out.length; i++) if (out[i] > 1) out[i] = 1
  return out
}

/** Схожість рисунків: спільне чорнило до об'єднаного (rare.knn). */
export function similarity(a: Float32Array, b: Float32Array): number {
  let mn = 0
  let mx = 0
  for (let i = 0; i < a.length; i++) {
    mn += Math.min(a[i], b[i])
    mx += Math.max(a[i], b[i])
  }
  return mn / Math.max(mx, 1e-6)
}

/** Літера без регістру й без різниці кирилиці та латиниці для однакових начертань (rare.ident). */
export function ident(ch: string): string {
  const lo = ch.toLowerCase()
  const same: Record<string, string> = { a: "а", c: "с", e: "е", o: "о", p: "р", x: "х", y: "у", k: "к", m: "м", t: "т", h: "н", b: "в", "0": "о", "3": "з", i: "і", l: "і", "1": "і", j: "ј" }
  return same[lo] ?? lo
}

/** Рядок таблиці поправок: [обмежено знаками акорду, вид, точки в тисячних pt, підпис Python, висота зразка]. */
export type PictureFix = [number, string, number[], string | null, number | null]

/** Підпис за рисунком для класу без підпису: порівняння з підписаними формами словника (rare.Picture). */
export class Picture {
  private lab: ShapeClass[]
  private names: string[]
  private aspects: number[]
  private G: Float32Array[] | null = null
  private minSim: number
  private margin: number

  constructor(items: ShapeClass[], minSim = 0.88, margin = 0.1) {
    this.lab = items.filter((c) => !!c.label && (c.label.startsWith("t:") || c.label.startsWith("m:")) && c.type === "f" && c.h >= 2.0 && c.w >= 0.9 && c.kind.length >= 4)
    this.names = this.lab.map((c) => c.label!)
    this.aspects = this.lab.map((c) => c.w / c.h)
    this.minSim = minSim
    this.margin = margin
  }

  private sums: Float32Array | null = null
  private fixes = new Map<string, [string, number] | null>()

  /**
   * Поправки: форми, на яких цей растеризатор розходиться з MuPDF Python-сканера, — і відповідь Python
   * (tools/scan-ts/picture-fix.ts, tools/scan/dict/picture-fix.json). Ключ — як у tools/scan/picdump.py.
   */
  setFixes(rows: PictureFix[]) {
    for (const [a, k, rel, lab, sh] of rows) this.fixes.set(`${a}|${k}|${rel.join(",")}`, lab === null ? null : [lab, sh!])
  }

  private templates(): Float32Array[] {
    if (!this.G) {
      this.G = this.lab.map((c) => raster(c))
      this.sums = Float32Array.from(this.G, (g) => g.reduce((a, b) => a + b, 0))
    }
    return this.G
  }

  /**
   * (підпис, висота зразка) або null. allowed — допустимі підписи (знаки буквеного акорду): тоді порівняння лише
   * з ними й пороги м'якші — схожих чужих знаків серед них немає.
   */
  label(c: { type: string; kind: string; rel: ArrayLike<number>; w: number; h: number }, allowed?: Set<string> | null): [string, number] | null {
    if (c.type !== "f" || c.h < 2.0 || c.w < 0.9 || c.kind.length < 4 || c.h > 40 || c.w > 40) return null
    if (this.fixes.size) {
      const f = this.fixes.get(`${allowed ? 1 : 0}|${c.kind}|${Array.from(c.rel, (v) => pyRound(v * 1000)).join(",")}`)
      if (f !== undefined) return f
    }
    const F = raster(c)
    const G = this.templates()
    const sums = this.sums!
    let sumF = 0
    for (let i = 0; i < F.length; i++) sumF += F[i]
    const sims: { j: number; s: number }[] = []
    for (let j = 0; j < G.length; j++) {
      if (allowed && !allowed.has(this.names[j])) continue // серед усіх за схожістю ці однаково пропускаються
      const g = G[j]
      let mn = 0
      for (let i = 0; i < F.length; i++) mn += F[i] < g[i] ? F[i] : g[i]
      sims.push({ j, s: mn / Math.max(sumF + sums[j] - mn, 1e-6) })
    }
    sims.sort((a, b) => b.s - a.s || a.j - b.j)
    const top = allowed ? sims : sims.slice(0, 8)
    let best: { name: string; s: number; key: string; h: number } | null = null
    const asp = c.w / c.h
    const minSim = allowed ? 0.78 : this.minSim
    const margin = allowed ? 0.06 : this.margin
    for (const { j, s } of top) {
      if (allowed && !allowed.has(this.names[j])) continue
      if (!(0.6 < asp / this.aspects[j] && asp / this.aspects[j] < 1.65)) continue
      const nm = this.names[j]
      const key = nm.startsWith("t:") ? ident(nm.slice(2)) : nm
      if (best === null) {
        if (s < minSim) return null
        best = { name: nm, s, key, h: this.lab[j].h }
        continue
      }
      if (key !== best.key) return best.s - s >= margin ? [best.name, best.h] : null
    }
    return best ? [best.name, best.h] : null
  }
}
