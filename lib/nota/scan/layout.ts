/**
 * Розкладка сторінки: стани, вертикальні лінії (штилі й риски зі шматків), системи, такти — перенос tools/scan/layout.py.
 *
 * Набір складено зі шматків: стан — з однакових відрізків із п'ятьма лініями, штиль — зі шматків в один проміжок,
 * тактова риска — зі шматків на весь стан (через кілька станів — стосом таких шматків). Шматки одного виду на одній
 * вертикалі зливаються в лінію; риска від верхньої лінії одного стану до нижньої лінії іншого зв'язує їх у систему.
 */
import { pyRound } from "./geom"
import { G, LINE_T, SPACE } from "./page"

/** Нотний стан: x0…x1, y п'яти ліній (центри), проміжок sp. step(y): 0 — нижня лінія, 8 — верхня. */
export class Staff {
  x0: number
  x1: number
  sp: number
  top: number
  bot: number
  scale: number
  pieces: G[]
  system: number | null = null
  idx: number | null = null
  bars: unknown[] = []
  constructor(x0: number, x1: number, ytop: number, scale: number, pieces: G[]) {
    this.x0 = x0
    this.x1 = x1
    this.sp = SPACE * scale
    this.top = ytop + (LINE_T * scale) / 2
    this.bot = this.top + 4 * this.sp
    this.scale = scale
    this.pieces = pieces
  }
  step(y: number): number {
    return (this.bot - y) / (this.sp / 2)
  }
  yOf(step: number): number {
    return this.bot - (step * this.sp) / 2
  }
  get cy(): number {
    return (this.top + this.bot) / 2
  }
  toString(): string {
    return `Staff(y ${this.top.toFixed(1)}, x ${this.x0.toFixed(1)}–${this.x1.toFixed(1)})`
  }
}

/** Вертикальна лінія зі шматків одного виду: kind 'bar' | 'stem' (у рисок — 'thin' | 'hl' | 'lh'); size — масштаб шматків. */
export class VLine {
  x: number
  y0: number
  y1: number
  w: number
  kind: string
  size: number
  parts: G[]
  used: string | null = null
  heads: unknown[] = []
  loose = false
  constructor(kind: string, g: G) {
    this.kind = kind
    this.x = g.x0
    this.y0 = g.y0
    this.y1 = g.y1
    this.w = g.w
    this.size = g.size
    this.parts = [g]
  }
  get h(): number {
    return this.y1 - this.y0
  }
  get cx(): number {
    return this.x + this.w / 2
  }
  toString(): string {
    return `${this.kind}(x ${fx(this.x, 1)}, y ${fx(this.y0, 1)}–${fx(this.y1, 1)})`
  }
}

import { fmt as fx } from "./geom"

/** Стійке сортування за числовими ключами (як list.sort у Python). */
function stableSort<T>(a: T[], ...keys: ((t: T) => number)[]): T[] {
  return a
    .map((t, i) => ({ t, i }))
    .sort((p, q) => {
      for (const k of keys) {
        const d = k(p.t) - k(q.t)
        if (d !== 0) return d
      }
      return p.i - q.i
    })
    .map((e) => e.t)
}

/** Шматки стану → стани. Шматки однієї висоти y, що стоять встик, — один стан. */
export function findStaves(gs: G[], scale: number): Staff[] {
  const rows = new Map<number, G[]>()
  for (const g of gs) {
    if (g.lab === "m:staff") {
      const k = pyRound(g.y0 * 4) / 4.0
      const r = rows.get(k)
      if (r) r.push(g)
      else rows.set(k, [g])
    }
  }
  // Відрізок стану буває намальований не «блоком із п'яти ліній» (його словник знає), а п'ятьма окремими лініями іншої довжини — там,
  // де стан перетинає акорд, знак репризи чи напис. Без них стан рвався на два з просвітом, а голівки в просвіті належали чужому
  // стану й пропадали («За потоком Кедрон»: акорд біля початку репризи). П'ять ліній однієї довжини з кроком стану на висоті його
  // рядка — ще один шматок цього стану.
  const rh = gs.filter((g) => g.lab === "r:h" && !g.used && g.h <= 0.8 && g.w >= 3.0)
  if (rh.length) {
    for (const [k, ps] of [...rows.entries()]) {
      const ref = ps[0]
      const sp = (ref.h - 0.4) / 4.0
      if (sp <= 1.0) continue
      for (const t of rh.filter((g) => Math.abs(g.y0 - ref.y0) <= 0.35 && !g.used)) {
        const got: G[] = [t]
        for (let i = 1; i < 5; i++) {
          const m = rh.find((g) => !g.used && g !== t && Math.abs(g.y0 - (t.y0 + i * sp)) <= 0.35 && Math.abs(g.x0 - t.x0) <= 0.5 && Math.abs(g.x1 - t.x1) <= 0.5)
          if (!m) break
          got.push(m)
        }
        if (got.length < 5) continue
        const piece = new G("m:staff", [t.x0, t.y0, t.x1, got[got.length - 1].y1], t.ci, t.i)
        piece.size = ref.size
        for (const g of got) g.used = "staff"
        rows.get(k)!.push(piece)
      }
    }
  }
  const keys = [...rows.keys()].sort((a, b) => a - b)
  const merged: [number, G[]][] = []
  for (const k of keys) {
    // сусідні за y «рядки» (тремтіння сітки) — один
    if (merged.length && k - merged[merged.length - 1][0] < 0.6) merged[merged.length - 1][1].push(...rows.get(k)!)
    else merged.push([k, [...rows.get(k)!]])
  }
  const staves: G[][] = []
  for (const [, ps0] of merged) {
    const ps = stableSort(ps0, (g) => g.x0)
    let run = [ps[0]]
    for (const g of ps.slice(1)) {
      if (g.x0 - run[run.length - 1].x1 > 1.0) {
        staves.push(run)
        run = [g]
      } else run.push(g)
    }
    staves.push(run)
  }
  const out: Staff[] = []
  for (const run of staves) {
    const y = run.map((g) => g.y0).sort((a, b) => a - b)[Math.floor(run.length / 2)]
    const st = new Staff(Math.min(...run.map((g) => g.x0)), Math.max(...run.map((g) => g.x1)), y, Math.abs(run[0].size - 1) > 0.02 ? scale * run[0].size : scale, run)
    for (const g of run) g.used = "staff"
    out.push(st)
  }
  return stableSort(out, (s) => s.top, (s) => s.x0)
}

/** Шматки виду lab на одній вертикалі, що йдуть встик чи внапуск, — одна лінія. */
export function mergeVertical(gs: G[], lab: string, kind: string, xtol = 0.13, gap = 0.45): VLine[] {
  // три сортування підряд, як у Python (кожне стійке): підсумковий порядок — за (y0, x0), рівні — за (x0, y0), далі за (round(x0/xtol), size, y0)
  let ps = stableSort(gs.filter((g) => g.lab === lab), (g) => pyRound(g.x0 / xtol), (g) => g.size, (g) => g.y0)
  ps = stableSort(ps, (g) => g.x0, (g) => g.y0)
  ps = stableSort(ps, (g) => g.y0, (g) => g.x0)
  const lines: VLine[] = []
  const open: VLine[] = []
  for (const g of ps) {
    let hit: VLine | null = null
    for (const v of open) {
      if (Math.abs(v.x - g.x0) <= xtol && g.y0 <= v.y1 + gap && Math.abs(v.size - g.size) < 0.1 && (hit === null || Math.abs(v.x - g.x0) < Math.abs(hit.x - g.x0))) hit = v
    }
    if (hit === null) {
      const v = new VLine(kind, g)
      open.push(v)
      lines.push(v)
    } else {
      hit.y1 = Math.max(hit.y1, g.y1)
      hit.parts.push(g)
      hit.w = Math.max(hit.w, g.w)
    }
  }
  return lines
}

/** Системи: стани, зв'язані рискою від верхньої лінії одного до нижньої лінії іншого. */
export function findSystems(staves: Staff[], bars: VLine[]): Staff[][] {
  const parent = staves.map((_, i) => i)
  const root = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (const v of bars) {
    const cov: number[] = []
    staves.forEach((s, i) => {
      if (v.y0 <= s.top + 0.5 && v.y1 >= s.bot - 0.5 && s.x0 - 1.5 <= v.x && v.x <= s.x1 + 1.5) cov.push(i)
    })
    v.used = null
    for (let k = 0; k + 1 < cov.length; k++) parent[root(cov[k])] = root(cov[k + 1])
  }
  const groups = new Map<number, Staff[]>()
  staves.forEach((s, i) => {
    const r = root(i)
    const g = groups.get(r)
    if (g) g.push(s)
    else groups.set(r, [s])
  })
  const systems = stableSort(
    [...groups.values()].map((g) => stableSort(g, (s) => s.top)),
    (g) => g[0].top,
  )
  systems.forEach((g, k) =>
    g.forEach((s, j) => {
      s.system = k
      s.idx = j
    }),
  )
  return systems
}

/** Риски всіх видів: тонка, «жирна + тонка» (початок репризи, дужка хору), «тонка + жирна» (кінець). */
export function allBars(gs: G[]): VLine[] {
  const out: VLine[] = []
  for (const [lab, kind] of [
    ["m:bar", "thin"],
    ["m:bar.hl", "hl"],
    ["m:bar.lh", "lh"],
  ] as const) {
    for (const v of mergeVertical(gs, lab, "bar")) {
      v.kind = kind
      v.w = Math.max(...v.parts.map((g) => g.w))
      out.push(v)
    }
  }
  // риска, складена зі шматків іншої висоти (подвійна риска перед зміною знаків — із половинок): тонкі стоячі
  // прямокутники без підпису, злиті по вертикалі; рискою стане лише та, що пройде стан від лінії до лінії
  for (const v of mergeVertical(gs, "r:v", "bar")) {
    if (v.parts.length >= 2 || v.h > 12) {
      v.kind = "thin"
      v.w = Math.max(...v.parts.map((g) => g.w))
      v.loose = true
      out.push(v)
    }
  }
  return out
}

export type BarMark = { x0: number; x1: number; kind: string; staves: Set<number>; lines: VLine[] }

/** Тактові риски системи зліва направо. Риска стоїть на стані, якщо проходить його від верхньої лінії до нижньої. */
export function staffBars(system: Staff[], bars: VLine[], tol = 0.5): BarMark[] {
  const out: BarMark[] = []
  for (const v of bars) {
    const cov = system.filter((s) => v.y0 <= s.top + tol && v.y1 >= s.bot - tol && s.x0 - 4.5 <= v.x && v.x <= s.x1 + 1.5)
    if (!cov.length) continue
    if (v.loose && !(Math.abs(v.y0 - (Math.min(...cov.map((s) => s.top)) - 0.18 * cov[0].scale)) < 0.5 && Math.abs(v.y1 - (Math.max(...cov.map((s) => s.bot)) + 0.18 * cov[0].scale)) < 0.5)) continue
    let hit: BarMark | null = null
    for (const b of out) if (b.kind === v.kind && Math.abs(b.x0 - v.x) < 0.3) hit = b
    if (hit === null) {
      hit = { x0: v.x, x1: v.x + v.w, kind: v.kind, staves: new Set(), lines: [] }
      out.push(hit)
    }
    for (const s of cov) hit.staves.add(s.idx!)
    hit.lines.push(v)
  }
  return stableSort(out, (b) => b.x0)
}

export { stableSort }
