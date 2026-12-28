/**
 * Знак «%» — «ще раз попередній такт» (ударні в оркестрі пишуть ним цілі сторінки). Модель нот його не знає: читає
 * паузою, повтором чи нічим. А знак простий: навскісна риска посередині нотоносця й дві крапки обабіч. Знайдений такт
 * іде в MusicXML повтором такту, і Nota ставить у нього ноти попереднього — навіть із попередньої сторінки.
 */
import { EncodedSymbol, nonote } from "../homr-web/homr/transformer/vocabulary.ts"
import { isBar, isTimed } from "./long-staffs.ts"
import type { PageStaff } from "./page.ts"
import { fiveLines, type Gray, inkOf, type Staff5 } from "./words.ts"

type Spot = { x0: number; y0: number; x1: number; y1: number; area: number; cx: number; cy: number; tilt: number }

/** Плями такту від a до b без ліній нотоносця (y — від верхньої лінії); wide — ширша за стільки проміжків смужка — решта лінії. */
function spotsOf(ink: (x: number, y: number) => boolean, page: Gray, s: Staff5, a: number, b: number, wide: number): Spot[] {
  const u = s.u
  const left = Math.max(0, Math.round(a))
  const width = Math.min(page.width - 1, Math.round(b)) - left + 1
  const high = Math.round(0.4 * u)
  const height = Math.round(4 * u) + 2 * high + 1
  if (width < u) return []
  const dots = new Uint8Array(width * height)
  // Де саме лінії: знайдене на зменшеній сторінці буває на третину проміжку вище чи нижче — точне місце там, де чорного найбільше.
  const first = (x: number) => Math.round(s.top(x)) - high
  const line = (x: number, k: number, off: number) => Math.round(s.top(x) + ((s.bottom(x) - s.top(x)) * k) / 4 + off) - first(x)
  for (let i = 0; i < width; i++) for (let v = 0, y0 = first(left + i); v < height; v++) if (y0 + v >= 0 && y0 + v < page.height && ink(left + i, y0 + v)) dots[v * width + i] = 1
  const reach = Math.floor(0.45 * u)
  const thin = 0.36 * u
  for (let k = 0; k < 5; k++) {
    const offset = (from: number, to: number, low: number, high: number) => {
      let [best, off] = [-1, 0]
      for (let d = low; d <= high; d++) {
        let n = 0
        for (let i = from; i < to; i++) {
          const v = line(left + i, k, d)
          if (v >= 0 && v < height) n += dots[v * width + i]
        }
        if (n > best) [best, off] = [n, d]
      }
      return off
    }
    // Уздовж такту лінія ще й трохи відхиляється — уточнюємо по шматках.
    const whole = offset(0, width, -reach, reach)
    const pieces = Math.max(1, Math.round(width / (3 * u)))
    const piece = width / pieces
    const offs = Array.from({ length: pieces }, (_, q) => offset(Math.round(q * piece), Math.round((q + 1) * piece), whole - Math.ceil(0.25 * u), whole + Math.ceil(0.25 * u)))
    for (let i = 0; i < width; i++) {
      const q = Math.max(0, Math.min(pieces - 1, i / piece - 0.5))
      const near = offs[Math.floor(q)] + (offs[Math.ceil(q)] - offs[Math.floor(q)]) * (q - Math.floor(q))
      const at = line(left + i, k, near)
      const v = [0, 1, -1, 2, -2].map((d) => at + d).find((q) => q >= 0 && q < height && dots[q * width + i])
      if (v === undefined) continue
      let [from, to] = [v, v]
      while (from > 0 && dots[(from - 1) * width + i]) from--
      while (to < height - 1 && dots[(to + 1) * width + i]) to++
      if (to - from + 1 <= thin) for (let q = from; q <= to; q++) dots[q * width + i] = 0
    }
  }
  // Рештки ліній — довгі горизонтальні смужки: злились би зі знаком в одну пляму.
  for (let v = 0; v < height; v++)
    for (let i = 0, from = -1; i <= width; i++) {
      if (i < width && dots[v * width + i]) {
        if (from < 0) from = i
        continue
      }
      if (from >= 0 && i - from > wide * u) for (let q = from; q < i; q++) dots[v * width + q] = 0
      from = -1
    }
  const out: Spot[] = []
  const stack: number[] = []
  for (let p = 0; p < dots.length; p++) {
    if (!dots[p]) continue
    dots[p] = 0
    stack.push(p)
    let [x0, y0, x1, y1, n, sx, sy, xx, yy, xy] = [width, height, 0, 0, 0, 0, 0, 0, 0, 0]
    while (stack.length) {
      const q = stack.pop()!
      const x = q % width
      const y = (q / width) | 0
      n++
      sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy]
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || !dots[ny * width + nx]) continue
          dots[ny * width + nx] = 0
          stack.push(ny * width + nx)
        }
    }
    const [cx, cy] = [sx / n, sy / n]
    const [vx, vy, c] = [xx / n - cx * cx, yy / n - cy * cy, xy / n - cx * cy]
    out.push({ x0, y0: y0 - high, x1, y1: y1 - high, area: n, cx, cy: cy - high, tilt: vx > 0 && vy > 0 ? c / Math.sqrt(vx * vy) : 0 })
  }
  return out
}

const isDot = (s: Spot, u: number) => {
  const [w, h] = [(s.x1 - s.x0 + 1) / u, (s.y1 - s.y0 + 1) / u]
  return w > 0.2 && w < 0.85 && h > 0.2 && h < 0.85 && s.area > 0.5 * w * h * u * u
}

/** Крапки знака обабіч точки (x, y): ліворуч угорі та праворуч унизу. */
function dotsBeside(spots: Spot[], u: number, x: number, y: number, far: number): Spot[] | null {
  const beside = (side: 1 | -1) => spots.find((d) => isDot(d, u) && side * (d.cx - x) > 0.25 * u && side * (d.cx - x) < far * u && side * (d.cy - y) > 0 && side * (d.cy - y) < 1.2 * u)
  const [a, b] = [beside(-1), beside(1)]
  return a && b ? [a, b] : null
}

/** Чи, крім знака, у такті нічого немає: з нотами поруч це збіг. Біля країв (edges) — другі лінії подвійних рисок. */
function alone(spots: Spot[], sign: Spot[], u: number, edges: number[]): boolean {
  const rest = spots.filter((d) => !sign.includes(d) && d.cy > 0 && d.cy < 4 * u && (d.y1 - d.y0 + 1) / u > 0.35 && edges.every((x) => Math.abs(d.cx - x) > 0.9 * u))
  return rest.reduce((n, d) => n + d.area, 0) < 0.6 * u * u
}

/** Чи стоїть у такті «%», і лише він: риска знизу вгору й дві крапки. */
function simile(spots: Spot[], u: number, width: number): boolean {
  return spots.some((s) => {
    const [w, h] = [(s.x1 - s.x0 + 1) / u, (s.y1 - s.y0 + 1) / u]
    if (w < 1 || w > 3.6 || h < 1.3 || h > 3.2 || Math.abs(s.cy - 2 * u) > 0.6 * u || s.tilt > -0.75) return false
    const dots = dotsBeside(spots, u, s.cx, s.cy, 2)
    return !!dots && alone(spots, [s, ...dots], u, [0, width])
  })
}

/** Повтор двох тактів: дві похилі риски на рисці між ними (x), крапки обабіч; більше в обох тактах нічого. */
function doubleSimile(spots: Spot[], u: number, width: number, x: number): boolean {
  return spots.some((s) => {
    const [w, h] = [(s.x1 - s.x0 + 1) / u, (s.y1 - s.y0 + 1) / u]
    if (s.x0 > x || s.x1 < x || w < 1.4 || w > 4.2 || h < 1.5 || s.area < 1.6 * u * u) return false
    const dots = dotsBeside(spots, u, x, 2 * u, 2.6)
    return !!dots && alone(spots, [s, ...dots], u, [0, width, x])
  })
}

/** Такти зі знаком «%» — позначити; inner — риски між тактами системи (evenBars). Повертає, скільки їх. */
export function similes(page: Gray, staffs: readonly PageStaff[], inner: readonly number[]): number {
  let found = 0
  const ink = inkOf(page, staffs[0].unit)
  for (const staff of staffs) {
    const [five, second] = fiveLines([staff])
    if (!five || second) continue
    const u = staff.unit
    // Початок рядка: ключ і знаки — не такт.
    let from = five.x0
    const bars: { from: number; to: number; x0: number; x1: number; empty: boolean; repeat?: 1 | 2 }[] = []
    let start = 0
    let open = false
    for (const [i, s] of staff.symbols.entries()) {
      const x = s.imageCoordinates?.[0]
      if (!bars.length && !open && !isTimed(s) && !isBar(s) && x !== undefined && x < Math.min(five.x0 + 16 * u, (inner[0] ?? five.x1) - 3 * u)) from = Math.max(from, x + 1.2 * u)
      if (isTimed(s)) open = true
      if (open && (isBar(s) || i === staff.symbols.length - 1)) {
        const k = bars.length
        const to = isBar(s) ? i : i + 1
        const [x0, x1] = [k ? inner[k - 1] : from, inner[k] ?? five.x1]
        // Де багато нот — знака немає. Модель часом читає ноти із самого знака, тож дивимось і на знайдені головки.
        const empty = staff.symbols.slice(start, to).filter((e) => e.rhythm.startsWith("note")).length < 2 || staff.heads.filter(([h]) => h > x0 && h < x1).length < 3
        bars.push({ from: start, to, x0, x1, empty })
        start = i + 1
        open = false
      }
    }
    if (bars.length !== inner.length + 1) continue
    const look = (x0: number, x1: number, wide: number) => [spotsOf(ink, page, five, x0 + 0.4 * u, x1 - 0.4 * u, wide), u, x1 - x0 - 0.8 * u] as const
    for (const b of bars) if (b.empty && simile(...look(b.x0, b.x1, 1.2))) b.repeat = 1
    for (const [k, b] of bars.entries()) {
      const next = bars[k + 1]
      if (!next || !b.empty || !next.empty || b.repeat || next.repeat || !doubleSimile(...look(b.x0, next.x1, 2.6), b.x1 - b.x0 - 0.4 * u)) continue
      b.repeat = next.repeat = 2
    }
    for (const b of bars.reverse()) {
      if (!b.repeat) continue
      found++
      const signs = staff.symbols.slice(b.from, b.to).filter((s) => /^(clef|keySignature|timeSignature)/.test(s.rhythm))
      const again = new EncodedSymbol("measureRest", nonote, nonote, nonote, nonote, "upper")
      again.extra = { repeat: b.repeat }
      staff.symbols.splice(b.from, b.to - b.from, ...signs, again)
    }
  }
  return found
}
