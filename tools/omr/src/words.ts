/**
 * Слова з картинки сторінки: рядки тексту між нотоносцями (куплети), над нотами (назва, автори) — і склад кожної ноти.
 *
 * Рушій нот (homr) тексту не читає. Де він — видно з самих нотоносців: рядки слів ідуть паралельно їм. Тож смугу
 * між двома нотоносцями вирівнюємо за лінією верхнього, збираємо в ній плями-літери, шукаємо їхні спільні основи
 * (базові лінії) — це рядки. Рядок складаємо без дірок між складами й читаємо моделлю тексту: так вона бачить звичайні
 * слова, а де в них дефіси й проміжки, ми вже знаємо з плям.
 *
 * Координати — пікселі сторінки, u — проміжок між лініями нотоносця.
 */

import { fixScoreName } from "../../../lib/nota/score-names.ts"
import type { PageStaff } from "./page.ts"

export type Gray = { width: number; height: number; data: Uint8Array }

/** Модель тексту: рядок заввишки 48 точок, 0…1 (1 — біле) → імовірності символів за кроками. */
export type TextModel = (line: Float32Array, width: number) => Promise<{ data: ArrayLike<number>; steps: number; classes: number }>

/** Склад (чи слово): що написано й де (at — середина кожної літери). hyphen — далі те саме слово; line — після нього риска розспіву. */
export type Syllable = { text: string; at: number[]; x0: number; x1: number; sure: number; hyphen: boolean; line: boolean }
/** Рядок тексту. base — базова лінія від нижньої лінії нотоносця над ним (чи верхньої під ним, коли above). */
export type TextRow = { base: number; size: number; y: number; syllables: Syllable[]; sure: number; /** Рядок починається дефісом: перший склад продовжує слово попереднього рядка. */ lead: boolean }
/** Смуга сторінки з рядками: під нотоносцем upper (null — над першим) і над lower (null — під останнім). */
export type Zone = { upper: Staff5 | null; lower: Staff5 | null; rows: TextRow[]; height: number }

/** П'ять ліній: у пари нотоносців їх двоє. */
export type Staff5 = { of: PageStaff; part: 0 | 1; u: number; x0: number; x1: number; top: (x: number) => number; bottom: (x: number) => number }

const median = (a: number[]) => {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  return s[s.length >> 1]
}

/** Лінія нотоносця як функція від x: між точками — навпростець, за краями — як на краю. */
function curve(points: number[][], k: number): (x: number) => number {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[k])
  return (x) => {
    if (x <= xs[0]) return ys[0]
    const n = xs.length - 1
    if (x >= xs[n]) return ys[n]
    let a = 0
    let b = n
    while (b - a > 1) {
      const m = (a + b) >> 1
      if (xs[m] <= x) a = m
      else b = m
    }
    return ys[a] + ((ys[b] - ys[a]) * (x - xs[a])) / (xs[b] - xs[a] || 1)
  }
}

export function fiveLines(staffs: readonly PageStaff[]): Staff5[] {
  const out: Staff5[] = []
  for (const s of staffs) {
    const pts = [...s.grid].sort((a, b) => a[0] - b[0])
    if (pts.length < 2) continue
    const lines = pts[0].length - 1
    for (let part = 0; part * 5 < lines; part++)
      out.push({ of: s, part: part as 0 | 1, u: s.unit, x0: pts[0][0], x1: pts[pts.length - 1][0], top: curve(pts, 1 + part * 5), bottom: curve(pts, 5 + part * 5) })
  }
  const mid = (s: Staff5) => s.top((s.x0 + s.x1) / 2)
  return out.sort((a, b) => mid(a) - mid(b))
}

/** Чорне/біле: поріг — за найсвітлішим і найтемнішим поряд (клітинки ~2 проміжки): тінь і жовтий папір не заважають. */
export function inkOf(page: Gray, u: number): (x: number, y: number) => boolean {
  const cell = Math.max(8, Math.round(2 * u))
  const cw = Math.ceil(page.width / cell)
  const ch = Math.ceil(page.height / cell)
  const light = new Float32Array(cw * ch)
  const dark = new Float32Array(cw * ch)
  const hist = new Uint32Array(256)
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      hist.fill(0)
      let n = 0
      for (let y = cy * cell; y < Math.min(page.height, (cy + 1) * cell); y++)
        for (let x = cx * cell; x < Math.min(page.width, (cx + 1) * cell); x++) {
          hist[page.data[y * page.width + x]]++
          n++
        }
      let k = 0
      let v = 0
      while (v < 255 && (k += hist[v]) < n * 0.03) v++
      dark[cy * cw + cx] = v
      k = 0
      v = 255
      while (v > 0 && (k += hist[v]) < n * 0.35) v--
      light[cy * cw + cx] = v
    }
  const limit = new Float32Array(cw * ch)
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      let l = 0
      let d = 255
      for (let y = Math.max(0, cy - 1); y <= Math.min(ch - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(cw - 1, cx + 1); x++) {
          l = Math.max(l, light[y * cw + x])
          d = Math.min(d, dark[y * cw + x])
        }
      limit[cy * cw + cx] = l - Math.max(28, (l - d) * 0.45)
    }
  return (x, y) => page.data[y * page.width + x] < limit[((y / cell) | 0) * cw + ((x / cell) | 0)]
}

/** Пляма: рамка й площа (y — у смузі). */
type Blob = { x0: number; y0: number; x1: number; y1: number; area: number; id: number }

/** Смуга, вирівняна за кривою: стовпчик x починається на рядку from(x) і має len(x) точок. */
class Strip {
  readonly ink: Uint8Array
  readonly label: Int32Array
  blobs: Blob[] = []

  constructor(readonly page: Gray, readonly left: number, readonly width: number, readonly height: number, readonly from: Int32Array, readonly len: Int32Array, ink: (x: number, y: number) => boolean) {
    this.ink = new Uint8Array(width * height)
    this.label = new Int32Array(width * height)
    for (let i = 0; i < width; i++) for (let v = 0; v < len[i]; v++) if (ink(left + i, from[i] + v)) this.ink[v * width + i] = 1
  }

  /** Сірий колір точки смуги (за краєм — біле). */
  gray(i: number, v: number): number {
    if (i < 0 || i >= this.width || v < 0) return 255
    const y = this.from[i] + v
    return v < this.len[i] ? this.page.data[y * this.page.width + this.left + i] : 255
  }

  /** Риски від краю до краю смуги (тактові риски системи) — стерти: літери, які їх торкались, лишаться. known — де риски на нотоносцях. */
  dropBars(u: number, known: readonly number[]) {
    const { width, height, ink, len } = this
    const bars: number[] = []
    for (let i = 0; i < width; i++) {
      let run = 0
      let best = 0
      let gap = 0
      let all = 0
      for (let v = 0; v < len[i]; v++) {
        if (ink[v * width + i]) {
          run += 1 + gap
          gap = 0
          all++
        } else if (++gap > 2) {
          run = 0
          gap = 0
        }
        best = Math.max(best, run)
      }
      // Бліда риска друкується уривками: там, де вона є на нотоносці, досить половини.
      if (len[i] > 3 * u && (best > len[i] * 0.85 || (all > len[i] * 0.4 && known.some((x) => Math.abs(x - this.left - i) < 0.4 * u)))) bars.push(i)
    }
    // Разом із нерівними краями риски: по одній-дві точки обабіч.
    const edge = Math.max(2, Math.round(0.14 * u))
    for (const i of bars)
      for (let v = 0; v < height; v++) {
        for (const side of [-1, 1]) for (let d = 1; d <= edge; d++) {
          const c = i + side * d
          if (c < 0 || c >= width || !ink[v * width + c]) break
          if (!bars.includes(c)) ink[v * width + c] = 2
        }
      }
    for (const i of bars) for (let v = 0; v < height; v++) ink[v * width + i] = 0
    for (let q = 0; q < ink.length; q++) if (ink[q] === 2) ink[q] = 0
  }

  /** Плями (сусідні точки, і навскіс). */
  label8() {
    const { width, height, ink, label } = this
    label.fill(0)
    const stack: number[] = []
    const out: Blob[] = []
    for (let s = 0; s < ink.length; s++) {
      if (!ink[s] || label[s]) continue
      const b: Blob = { x0: width, y0: height, x1: 0, y1: 0, area: 0, id: out.length + 1 }
      stack.push(s)
      label[s] = b.id
      while (stack.length) {
        const p = stack.pop()!
        const x = p % width
        const y = (p / width) | 0
        b.area++
        if (x < b.x0) b.x0 = x
        if (x > b.x1) b.x1 = x
        if (y < b.y0) b.y0 = y
        if (y > b.y1) b.y1 = y
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx
            const ny = y + dy
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
            const q = ny * width + nx
            if (ink[q] && !label[q]) {
              label[q] = b.id
              stack.push(q)
            }
          }
      }
      out.push(b)
    }
    this.blobs = out
  }
}

const w = (b: Blob) => b.x1 - b.x0 + 1
const h = (b: Blob) => b.y1 - b.y0 + 1

/** Рядок плям: базова лінія й висота малої літери. */
type BlobRow = { base: number; size: number; blobs: Blob[] }

/** Плями-літери → рядки. u — проміжок нотоносця; sizes — якими можуть бути малі літери (між нотоносцями — як у куплетах). */
function rowsOf(strip: Strip, blobs: Blob[], u: number, sizes: [number, number] = [0, Infinity]): BlobRow[] {
  const letters = blobs.filter((b) => h(b) >= 0.4 * u && h(b) <= 3.2 * u)
  const rows: BlobRow[] = []
  let left = letters
  for (let tries = 0; left.length && tries < 24; tries++) {
    // Скільки плям стоїть на цій лінії: гострий горб ±0,2 проміжка.
    const near = Math.max(1, Math.round(0.2 * u))
    const at = new Float32Array(strip.height + 2 * near + 2)
    for (const b of left) for (let d = -near; d <= near; d++) if (b.y1 + d + near >= 0) at[b.y1 + d + near] += (1 - Math.abs(d) / (near + 1)) * Math.min(3, Math.max(1, w(b) / h(b)))
    let top = 0
    for (let k = 1; k < at.length; k++) if (at[k] > at[top]) top = k
    if (at[top] < 1.6) break
    const base = top - near
    const on = left.filter((b) => Math.abs(b.y1 - base) <= Math.max(2, 0.22 * u))
    const size = median(on.map(h))
    const taken = new Set(on)
    // Ті, що спускаються під рядок (р, у, ц), і великі — той самий рядок.
    for (const b of left) if (!taken.has(b) && b.y1 > base && b.y1 <= base + 0.8 * size && b.y0 < base - 0.35 * size && b.y0 > base - 2.1 * size) taken.add(b)
    if (size >= sizes[0] && size <= sizes[1] && rows.every((r) => Math.abs(r.base - base) > 0.75 * Math.min(size, r.size))) rows.push({ base, size, blobs: [] })
    left = left.filter((b) => !taken.has(b))
  }
  rows.sort((a, b) => a.base - b.base)
  // Літери — у найближчий рядок за висотою; дрібне (крапки, коми, дефіси, бреве) — туди, де поряд є літери.
  const nearest = (b: Blob, cost: (r: BlobRow) => number) => {
    const mid = (b.y0 + b.y1) / 2
    let best: BlobRow | null = null
    let far = Infinity
    for (const r of rows) {
      if (mid < r.base - 2.1 * r.size || mid > r.base + 0.6 * r.size || h(b) > 3 * r.size) continue
      const d = Math.abs(mid - (r.base - 0.55 * r.size)) / r.size + cost(r)
      if (d < far) {
        far = d
        best = r
      }
    }
    return best
  }
  const big = (b: Blob) => h(b) >= 0.4 * u
  for (const b of blobs) if (big(b)) nearest(b, () => 0)?.blobs.push(b)
  const letters2 = new Map(rows.map((r) => [r, [...r.blobs]]))
  for (const b of blobs)
    if (!big(b))
      nearest(b, (r) => {
        let d = Infinity
        for (const l of letters2.get(r)!) d = Math.min(d, Math.max(0, l.x0 - b.x1, b.x0 - l.x1))
        return Math.min(6, (0.35 * d) / r.size)
      })?.blobs.push(b)
  return rows.filter((r) => r.blobs.some(big))
}

/** Кусок рядка без дірок: літери підряд; далі — дефіс, тире, риска розспіву чи просто проміжок. */
type Piece = { x0: number; x1: number; blobs: Blob[]; hyphen: boolean; dash: boolean; line: boolean }

const isMark = (b: Blob, row: BlobRow) => h(b) <= Math.max(3, 0.38 * row.size) && w(b) >= 0.4 * row.size && w(b) / h(b) >= 1.7 && (b.y0 + b.y1) / 2 > row.base - 0.85 * row.size
const levelOf = (b: Blob, row: BlobRow) => (row.base - (b.y0 + b.y1) / 2) / row.size

/** Чим на цій сторінці дефіс відрізняється від тире: стоїть на самій лінії рядка (збірка «Песнь возрождения») чи коротший. */
function dashRule(rows: BlobRow[]): (b: Blob, row: BlobRow) => boolean {
  const marks = rows.flatMap((r) => r.blobs.filter((b) => isMark(b, r)).map((b) => [levelOf(b, r), w(b) / r.size]))
  if (marks.length >= 8 && marks.filter(([l]) => l < 0.25).length > 0.6 * marks.length) return (b, r) => levelOf(b, r) > 0.3
  const usual = median(marks.map(([, x]) => x)) || 0.5
  return (b, r) => levelOf(b, r) > 0.25 && w(b) / r.size > Math.max(0.95, 1.35 * usual)
}

/** Проміжки між сусідніми літерами рядка, частки висоти малої літери: у слові — вузькі, між словами — ширші. */
function gapsOf(row: BlobRow): number[] {
  const out: number[] = []
  let end = -Infinity
  for (const b of row.blobs.filter((b) => h(b) >= 0.45 * row.size).sort((a, b) => a.x0 - b.x0)) {
    if (end > -Infinity && b.x0 > end && b.x0 - end < 1.4 * row.size) out.push((b.x0 - end) / row.size)
    end = Math.max(end, b.x1)
  }
  return out
}

function piecesOf(row: BlobRow, limit: number, isDash: (b: Blob, row: BlobRow) => boolean): { pieces: Piece[]; lead: boolean } {
  const s = row.size
  const marks = row.blobs.filter((b) => isMark(b, row))
  const rest = row.blobs.filter((b) => !isMark(b, row)).sort((a, b) => a.x0 - b.x0)
  const all: Piece[] = []
  let cur: Piece | null = null
  let end = -Infinity
  for (const b of rest) {
    const between = marks.some((m) => m.x0 > end - 0.35 * s && m.x1 < b.x0 + 0.35 * s && (m.x0 + m.x1) / 2 > end && (m.x0 + m.x1) / 2 < b.x0)
    if (!cur || b.x0 - end > limit * s || between) {
      cur = { x0: b.x0, x1: b.x1, blobs: [b], hyphen: false, dash: false, line: false }
      all.push(cur)
    } else {
      cur.blobs.push(b)
      cur.x1 = Math.max(cur.x1, b.x1)
    }
    end = Math.max(end, b.x1)
  }
  // Без жодної літери: розділовий знак — до слова перед ним, а уривки рисок і порошинки — геть.
  const out: Piece[] = []
  for (const p of all) {
    const last = out[out.length - 1]
    if (p.blobs.some((b) => h(b) >= 0.55 * s && w(b) >= 0.13 * s + 1)) out.push(p)
    else if (last && p.x0 - last.x1 < 0.9 * s && p.blobs.some((b) => w(b) >= 0.13 * s + 1)) {
      last.blobs.push(...p.blobs)
      last.x1 = Math.max(last.x1, p.x1)
    }
  }
  for (const [i, p] of out.entries()) {
    const next = out[i + 1]?.x0 ?? Infinity
    const mine = marks.filter((m) => (m.x0 + m.x1) / 2 > p.x1 - 0.2 * s && (m.x0 + m.x1) / 2 < next)
    // Коротка риска — дефіс; довга біля самого низу — розспів.
    // «кто-то»: коротка риска впритул до обох складів — дефіс слова, а не тире.
    const inWord = (m: Blob) => w(m) < 0.9 * s && m.x0 - p.x1 < 0.4 * s && next - m.x1 < 0.4 * s
    const dash = (m: Blob) => w(m) <= 2.2 * s && isDash(m, row) && !inWord(m)
    p.dash = mine.some(dash)
    p.line = mine.some((m) => w(m) > 2.2 * s)
    p.hyphen = !p.line && mine.some((m) => !dash(m))
  }
  return { pieces: out, lead: !!out.length && marks.some((m) => m.x1 < out[0].x0 + 0.2 * s && out[0].x0 - m.x1 < 1.5 * s && w(m) < 2.2 * s && !isDash(m, row)) }
}

/** Межа між «у слові» й «між словами»: найрідше місце між двома купками проміжків. */
function wordGap(gaps: number[]): number {
  const usual = 0.5
  if (gaps.length < 40) return usual
  let best = usual
  let least = Infinity
  for (let cut = 0.36; cut <= 0.72; cut += 0.02) {
    let near = 0
    for (const g of gaps) near += Math.max(0, 1 - Math.abs(g - cut) / 0.09)
    // За рівної рідкості — ближче до звичайного.
    const score = near / gaps.length + 0.02 * Math.abs(cut - usual)
    if (score < least) {
      least = score
      best = cut
    }
  }
  return best
}

const HEIGHT = 48
/** Найширший шматок рядка для моделі, точок. */
const WIDEST = 960

/** Рядок, пропущений крізь модель: імовірності й де на картинці моделі який шматок. */
type Read = { data: ArrayLike<number>; steps: number; classes: number; width: number; pieces: Piece[]; at: number[]; k: number }

/** Один рядок: картинка без дірок між складами → модель (шматками, бо ширина обмежена). */
async function seeRow(strip: Strip, row: BlobRow, pieces: Piece[], model: TextModel): Promise<Read[]> {
  const s = row.size
  const above = 1.9 * s
  const below = 0.7 * s
  const k = HEIGHT / (above + below)
  // Шматки: ширина моделі обмежена. Усі — приблизно однакові (у куцому хвості з двох літер модель плутає абетки),
  // ділимо між словами, а як ні — між складами.
  const widths = pieces.map((p) => (p.x1 - p.x0 + 1) * k + 20)
  const total = widths.reduce((a, b) => a + b, 0)
  const parts = Math.ceil(total / (0.8 * WIDEST))
  const chunks: Piece[][] = []
  for (let i = 0, done = 0; i < pieces.length; ) {
    const goal = (total * (chunks.length + 1)) / parts
    let end = i
    let sum = done
    let cut = -1
    let far = Infinity
    while (end < pieces.length && (end === i || sum - done + widths[end] <= WIDEST)) {
      sum += widths[end++]
      const miss = Math.abs(sum - goal) + (end < pieces.length && pieces[end - 1].hyphen ? 0.12 * WIDEST : 0)
      if (miss <= far) {
        far = miss
        cut = end
      }
    }
    chunks.push(pieces.slice(i, cut))
    done += widths.slice(i, cut).reduce((a, b) => a + b, 0)
    i = cut
  }
  const out: Read[] = []
  for (const chunk of chunks) {
    if (!chunk.length) continue
    // Де кожен шматок стоятиме в складеному рядку.
    const pad = Math.round(0.5 * s * k)
    const at: number[] = []
    let x = pad
    for (const [i, p] of chunk.entries()) {
      at.push(x)
      x += Math.round((p.x1 - p.x0 + 1) * k) + Math.round((p.hyphen || chunk.length === i + 1 ? 0.45 : 0.6) * s * k)
    }
    const width = Math.max(HEIGHT, x + pad)
    const line = new Float32Array(width * HEIGHT).fill(1)
    for (const [i, p] of chunk.entries()) draw(strip, p, row.base - above, k, line, width, at[i])
    out.push({ ...(await model(line, width)), width, pieces: chunk, at, k })
  }
  return out
}

/** Прочитане моделлю → склади на своїх місцях. allowed — які знаки бувають (мова сторінки), small — висота малої літери (0 — невідома). */
function spell(strip: Strip, row: BlobRow, reads: Read[], chars: readonly string[], allowed: Uint8Array | null, small = 0): Syllable[] {
  const s = row.size
  const out: Syllable[] = []
  for (const { data, steps, classes, width, pieces, at, k } of reads) {
    const letters = decode(data, steps, classes, chars, allowed).map((c) => ({ ...c, x: ((c.at + 0.5) * width) / steps }))
    // Порожнім може лишитись хіба дрібний уривок: літера без тексту — помилка.
    const weight = pieces.map((p) => Math.min(1, p.blobs.reduce((n, b) => n + b.area, 0) / (0.35 * s * s)))
    const own = assign(letters, pieces.map((p, i) => [at[i], at[i] + (p.x1 - p.x0 + 1) * k]), weight, 0.45 * s * k)
    for (const [i, p] of pieces.entries()) {
      const mine = letters.filter((_, j) => own[j] === i)
      // «3ов», «С0» — цифра серед літер: та сама форма, що й літера.
      if (mine.some((c) => /[а-яёіїєґ]/i.test(c.ch))) for (const [q, c] of mine.entries()) if (DIGITS[c.ch] && /[\p{L}]/u.test((mine[q + 1] ?? mine[q - 1])?.ch ?? "")) c.ch = DIGITS[c.ch]
      const xs = mine.map((c) => Math.min(p.x1, Math.max(p.x0, p.x0 + (c.x - at[i]) / k)))
      const text = mine.map((c, j) => (small ? lettering(c.ch, xs[j], p, row, small) : c.ch)).join("")
      out.push({ text: p.dash && text ? `${text} –` : text, at: [...xs, ...(p.dash && text ? [p.x1, p.x1] : [])].map((x) => strip.left + x), x0: strip.left + p.x0, x1: strip.left + p.x1, sure: mine.length ? mine.reduce((n, c) => n + c.p, 0) / mine.length : 0, hyphen: p.hyphen, line: p.line })
    }
  }
  return out
}

/** Літери, у яких велика — та сама форма, лише вища: модель бачить їх без сусідів і плутає. Вирішує висота плями. */
const DIGITS: Record<string, string> = { 3: "з", 0: "о", 6: "б" }
const SAME_SHAPE = /[ВГДЖЗИЙКЛМНОПСТХЧШЪЫЬЭЮЯІЇCKOSUVWXZ]/i

function lettering(ch: string, x: number, p: Piece, row: BlobRow, small: number): string {
  if (!SAME_SHAPE.test(ch)) return ch
  // Тіло літери: найвища пляма на цьому місці, що стоїть на рядку (бреве й крапки — вище, вони не рахуються).
  let body: Blob | null = null
  for (const b of p.blobs) if (b.x0 <= x + 0.15 * row.size && b.x1 >= x - 0.15 * row.size && b.y1 > row.base - 0.5 * row.size && (!body || h(b) > h(body))) body = b
  if (!body || w(body) > 2 * row.size) return ch
  const tall = (Math.min(body.y1, row.base) - body.y0 + 1) / small
  return tall > 1.22 ? ch.toUpperCase() : tall < 1.14 ? ch.toLowerCase() : ch
}

/** Латинські й кириличні двійники: слово — однією абеткою («Mуз. Ph. Bliss»). */
const TWINS: [string, string] = ["AaBCcEeHKkMOoPpTXxyi", "АаВСсЕеНКкМОоРрТХхуі"]

function oneScript(list: Syllable[]): Syllable[] {
  const kind = (t: string) => ((t.match(CYRILLIC) ?? []).length > (t.match(LATIN) ?? []).length ? 1 : (t.match(LATIN) ?? []).length ? 0 : -1)
  const kinds = list.map((s) => kind(s.text))
  // Ініціали («C. P.») самі мови не показують — за сусіднім словом праворуч, а ні — ліворуч.
  for (let i = kinds.length - 2; i >= 0; i--) if (kinds[i] < 0) kinds[i] = kinds[i + 1]
  for (let i = 1; i < kinds.length; i++) if (kinds[i] < 0) kinds[i] = kinds[i - 1]
  return list.map((s, i) => {
    if (kinds[i] < 0) return s
    const [from, to] = kinds[i] ? TWINS : [TWINS[1], TWINS[0]]
    let text = [...s.text].map((c) => (from.includes(c) ? to[from.indexOf(c)] : c)).join("")
    // Літери, схожі лише в курсиві чи без сусідів: «Mиrphy», «Lyoв», «Garvе».
    if (!kinds[i]) text = text.replace(/[ивпгтмк]/g, (c) => "uvnrtmk"["ивпгтмк".indexOf(c)])
    // Велика літера посеред слова — лише в «McGranahan», «DeMille»; решта — мала, прочитана за формою.
    text = text.replace(/(\p{L}*?\p{Ll})(\p{Lu})(?=\p{Ll})/gu, (all, head: string, c: string) => (/^(Mc|Mac|De|Di|Du|La|Le|Van|Von|Fitz)$/.test(head) ? all : head + c.toLowerCase()))
    return { ...s, text }
  })
}

/** Рядок куплету: великі літери — лише на початку слова, цифри в словах — літери, «Бо. же» — це «Бо-же». */
function sentence(list: Syllable[], lead: boolean) {
  for (const [i, s] of list.entries()) {
    const next = list[i + 1]
    const inside = i ? list[i - 1].hyphen : lead
    s.text = s.text.replace(/3(?=\p{Ll})|(?<=\p{L})3/gu, "з").replace(/0(?=\p{L})|(?<=\p{L})0/gu, "о")
    s.text = s.text.replace(/(?<=\p{L})\p{Lu}+/gu, (t) => t.toLowerCase())
    if (inside) s.text = s.text.toLowerCase()
    if (!s.hyphen && next && /\p{L}\.$/u.test(s.text) && /^\p{Ll}/u.test(next.text)) {
      s.text = s.text.slice(0, -1)
      s.at.pop()
      s.hyphen = true
    }
  }
}

/** Розділові знаки — до свого складу, уривки рисок і крапинки без літер — геть. */
function tidy(list: Syllable[], size: number): Syllable[] {
  const out: Syllable[] = []
  for (const s of list) {
    const last = out[out.length - 1]
    // Проміжок після коми вузький: «шим,нам» — два слова.
    const cut = /^(.*?\p{L}[,;:!?.]+["”»)]*)(?=\p{L}{2})/u.exec(s.text)?.[1].length ?? 0
    if (cut) {
      const x = (s.at[cut - 1] + s.at[cut]) / 2
      out.push({ ...s, text: s.text.slice(0, cut), at: s.at.slice(0, cut), x1: x, hyphen: false, line: false }, { ...s, text: s.text.slice(cut), at: s.at.slice(cut), x0: x })
    } else if (/[\p{L}\p{N}]/u.test(s.text)) out.push(s)
    else if (last && s.x0 - last.x1 < 0.9 * size && /^[,.;:!?»”")…]+$/.test(s.text) && s.sure > 0.5) {
      last.text += s.text
      last.at.push(...s.at)
      last.x1 = s.x1
      last.hyphen ||= s.hyphen
      last.line ||= s.line
    } else if (last && (s.hyphen || s.line)) {
      last.hyphen ||= s.hyphen
      last.line ||= s.line
    }
  }
  return out
}

/** Плями шматка — у рядок моделі (сірим, як на сторінці; чуже поряд — біле). */
function draw(strip: Strip, p: Piece, top: number, k: number, line: Float32Array, width: number, at: number) {
  const ids = new Set(p.blobs.map((b) => b.id))
  const W = p.x1 - p.x0 + 5
  const y0 = Math.floor(top) - 2
  const H = Math.ceil(HEIGHT / k) + 4
  // Своє: точки плям і сусідні з ними (м'які краї літер).
  const own = new Uint8Array(W * H)
  for (const b of p.blobs)
    for (let v = b.y0; v <= b.y1; v++)
      for (let i = b.x0; i <= b.x1; i++) {
        if (!ids.has(strip.label[v * strip.width + i])) continue
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const c = i + dx - (p.x0 - 2)
            const r = v + dy - y0
            if (c >= 0 && r >= 0 && c < W && r < H) own[r * W + c] = 1
          }
      }
  const src = new Float32Array(W * H).fill(255)
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = p.x0 - 2 + c
      const v = y0 + r
      if (!own[r * W + c]) continue
      const id = i >= 0 && i < strip.width && v >= 0 && v < strip.height ? strip.label[v * strip.width + i] : 0
      if (!id || ids.has(id)) src[r * W + c] = strip.gray(i, v)
    }
  const area = 1 / k
  for (let y = 0; y < HEIGHT; y++)
    for (let x = Math.max(0, at - 2); x < Math.min(width, at + (p.x1 - p.x0 + 1) * k + 2); x++) {
      const cx = (x + 0.5 - at) / k + 2
      const cy = (y + 0.5) / k + (top - y0)
      const v = sample(src, W, H, cx, cy, area) / 255
      const q = y * width + x
      if (v < line[q]) line[q] = v
    }
}

/** Середній колір квадратика (зменшення) чи між чотирма точками (збільшення). */
function sample(src: Float32Array, W: number, H: number, cx: number, cy: number, size: number): number {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 255 : src[y * W + x])
  if (size <= 1.2) {
    const x = Math.floor(cx - 0.5)
    const y = Math.floor(cy - 0.5)
    const fx = cx - 0.5 - x
    const fy = cy - 0.5 - y
    return (at(x, y) * (1 - fx) + at(x + 1, y) * fx) * (1 - fy) + (at(x, y + 1) * (1 - fx) + at(x + 1, y + 1) * fx) * fy
  }
  const r = size / 2
  let sum = 0
  let all = 0
  for (let y = Math.floor(cy - r); y <= Math.floor(cy + r); y++)
    for (let x = Math.floor(cx - r); x <= Math.floor(cx + r); x++) {
      const wy = Math.min(y + 1, cy + r) - Math.max(y, cy - r)
      const wx = Math.min(x + 1, cx + r) - Math.max(x, cx - r)
      if (wx <= 0 || wy <= 0) continue
      sum += at(x, y) * wx * wy
      all += wx * wy
    }
  return all ? sum / all : 255
}

type Letter = { ch: string; p: number; at: number }

/** Латинська літера → кирилична тієї самої (чи майже тієї) форми й навпаки: у короткому слові модель бачить то ту, то ту. */
const LOOKS: [string, string] = ["AaBbCcEeHKkMmOoPpTtXxYyrnuRN", "АаВьСсЕеНКкМмОоРрТтХхУугпиЯИ"]
const families = new WeakMap<readonly string[], Map<string, Int32Array>>()

/** Клас моделі → «родина» літери: велика й мала — разом, чужа абетка — до свого двійника, решта чужого — нікуди (−1). */
function familyOf(chars: readonly string[], classes: number, allowed: Uint8Array | null): Int32Array {
  const known = families.get(chars) ?? new Map<string, Int32Array>()
  families.set(chars, known)
  const key = allowed ? allowed.join("") : ""
  const ready = known.get(key)
  if (ready) return ready
  const index = new Map(chars.map((c, i) => [c, i + 1] as const))
  const out = new Int32Array(classes).fill(-1)
  const home = (c: string) => index.get(c.toLowerCase()) ?? index.get(c)!
  for (const [i, c] of chars.entries()) {
    if (!allowed || allowed[i + 1]) out[i + 1] = home(c)
    else
      for (const [from, to] of [LOOKS, [LOOKS[1], LOOKS[0]]]) {
        const twin = c && from.includes(c) ? to[from.indexOf(c)] : ""
        if (twin && allowed[index.get(twin) ?? 0]) out[i + 1] = home(twin)
      }
  }
  out[0] = 0
  known.set(key, out)
  return out
}

/**
 * Найімовірніший текст (CTC): повтори злити, порожнє пропустити. at — крок, де літера найпевніша. Імовірність — усієї
 * родини («в» і «В» без сусідів не розрізнити: по 0,5 кожна, а разом літера певна); яка саме — за найпевнішою з дозволених.
 */
function decode(data: ArrayLike<number>, steps: number, classes: number, chars: readonly string[], allowed: Uint8Array | null): Letter[] {
  const family = familyOf(chars, classes, allowed)
  const out: Letter[] = []
  const sum = new Float32Array(classes)
  let prev = 0
  for (let t = 0; t < steps; t++) {
    sum.fill(0)
    for (let c = 0; c < classes; c++) if (family[c] >= 0) sum[family[c]] += data[t * classes + c]
    let best = 0
    for (let c = 1; c < classes; c++) if (sum[c] > sum[best]) best = c
    if (best) {
      const p = Math.min(1, sum[best])
      const last = out[out.length - 1]
      if (best !== prev || p > last.p) {
        let ch = 0
        for (let c = 1; c < classes; c++) if (family[c] === best && (!allowed || allowed[c]) && (!ch || data[t * classes + c] > data[t * classes + ch])) ch = c
        const letter = { ch: chars[ch - 1] ?? " ", p, at: t }
        if (best !== prev) out.push(letter)
        else out[out.length - 1] = letter
      }
    }
    prev = best
  }
  return out
}

const VOWEL = /[аеёиоуыэюяіїєaeiouyàâäéèêëîïôöùûüœæ]/i

const CYRILLIC = /[бвгджзийклмнптфцчшщъыьэюяїєґ]/gi
const LATIN = /[bdfghijklmnqrstuvwzäöüßàâçéèêëîïôûùœæ]/gi

/** Знаки, яких у цій мові бути не може, — геть: «ceb» у російському тексті — це «себ». null — обмежень немає. */
function alphabet(text: string, chars: readonly string[]): Uint8Array | null {
  const cyrillic = (text.match(CYRILLIC) ?? []).length
  const latin = (text.match(LATIN) ?? []).length
  if (cyrillic + latin < 12) return null
  const common = "0-9.,:;!?()«»„“”\"'’…–—-"
  let set: RegExp
  if (cyrillic > latin) {
    // «і» в українському тексті — кожна п'ятнадцята літера; поодинокі «і» в російському — порошинки між складами.
    const ru = (text.match(/[ыэъё]/gi) ?? []).length
    const uk = (text.match(/[іїєґ]/gi) ?? []).length
    set = uk > 2 * ru && uk > 0.02 * cyrillic ? new RegExp(`[а-щьюяіїєґ${common}]`, "iu") : ru > uk || (cyrillic > 80 && uk < 0.02 * cyrillic) ? new RegExp(`[а-яё${common}]`, "iu") : new RegExp(`[а-яёіїєґ${common}]`, "iu")
  } else set = new RegExp(`[a-zà-öø-ÿœæß${common}]`, "iu")
  const out = new Uint8Array(chars.length + 1)
  for (const [i, c] of chars.entries()) if (set.test(c)) out[i + 1] = 1
  return out
}

/** Літери — по складах, у порядку: кожна біля свого місця, порожніх складів і складів без голосної — якнайменше. */
function assign(letters: (Letter & { x: number })[], places: number[][], weight: number[], unit: number): number[] {
  const n = letters.length
  const m = places.length
  if (!m) return []
  const cost = (j: number, i: number) => {
    const [a, b] = places[i]
    const x = letters[j].x
    return (x < a ? a - x : x > b ? x - b : 0) / unit
  }
  // best[i][j] — перші i складів узяли перші j літер.
  const best = Array.from({ length: m + 1 }, () => new Float64Array(n + 1).fill(Infinity))
  const back = Array.from({ length: m + 1 }, () => new Int32Array(n + 1))
  best[0][0] = 0
  for (let i = 1; i <= m; i++)
    for (let j = 0; j <= n; j++) {
      // Склад i бере літери від k до j.
      let sum = 0
      let vowel = false
      for (let k = j; k >= 0; k--) {
        if (k < j) {
          sum += cost(k, i - 1)
          vowel ||= VOWEL.test(letters[k].ch)
        }
        if (sum > 60) break
        const extra = k === j ? 0.2 + 4 * weight[i - 1] : !vowel && j - k > 1 ? 0.35 : 0
        const c = best[i - 1][k] + sum + extra
        if (c < best[i][j]) {
          best[i][j] = c
          back[i][j] = k
        }
      }
    }
  const own = new Array<number>(n).fill(-1)
  let j = n
  for (let i = m; i > 0; i--) {
    const k = back[i][j]
    for (let q = k; q < j; q++) own[q] = i - 1
    j = k
  }
  return own
}

/** Чи є в підписі назва, а не лише номери («I.II.», «3.») чи уривки літер. */
const isName = (text: string) => text.split(/[^\p{L}]+/u).some((w) => w.length >= 3 && !/^[IVX]+$/.test(w))

/**
 * Підписи партій ліворуч від нотоносців системи («Fl. 1-2», «Violin I») — на кожен нотоносець чи пару; порожньо — немає.
 * Назва двох нотоносців може стояти поміж ними («Corni in F.», «Tromboni.» у старих партитурах) — тоді вона спільна.
 */
export async function readNames(page: Gray, staffs: readonly PageStaff[], model: TextModel, chars: readonly string[]): Promise<string[]> {
  if (!staffs.length) return []
  const ink = inkOf(page, median(staffs.map((s) => s.unit)))
  type Found = { strip: Strip; row: BlobRow; reads: Read[] }[]
  const look = async (u: number, x0: number, top: number, bottom: number): Promise<Found> => {
    const right = Math.floor(x0 - 0.3 * u)
    const left = Math.max(0, Math.round(right - 28 * u))
    const [width, height] = [right - left + 1, bottom - top]
    const out: Found = []
    if (width < 2 * u || height < u) return out
    const strip = new Strip(page, left, width, height, new Int32Array(width).fill(top), new Int32Array(width).fill(height), ink)
    strip.label8()
    // Дужки й риска початку системи — вищі за літери або торкаються краю смуги.
    const blobs = strip.blobs.filter((b) => b.area >= Math.max(3, (0.12 * u) ** 2) && h(b) < 3 * u && !((b.y0 === 0 || b.y1 === height - 1) && h(b) > 1.2 * u))
    for (const row of rowsOf(strip, blobs, u)) out.push({ strip, row, reads: await seeRow(strip, row, piecesOf(row, 0.5, () => false).pieces, model) })
    return out
  }
  const text = (rows: Found, allowed: Uint8Array | null) =>
    rows
      .map(({ strip, row, reads }) => spell(strip, row, reads, chars, allowed).reduce((t, x) => t + x.text + (x.hyphen ? "-" : " "), "").trim())
      .filter((t) => /\p{L}/u.test(t))
      .join(" ")
  const found: Found[] = []
  const edges = staffs.map((s) => {
    const lines = fiveLines([s])
    const x0 = lines[0].x0
    return { u: s.unit, x0, top: lines[0].top(x0), bottom: lines[lines.length - 1].bottom(x0) }
  })
  for (const e of edges) found.push(await look(e.u, e.x0, Math.max(0, Math.round(e.top - 1.8 * e.u)), Math.min(page.height, Math.round(e.bottom + 1.8 * e.u))))
  const shared = new Map<number, Found>()
  for (let i = 0; i + 1 < staffs.length; i++) {
    if (isName(text(found[i], null)) || isName(text(found[i + 1], null))) continue
    const [a, b] = [edges[i], edges[i + 1]]
    const between = await look(a.u, Math.min(a.x0, b.x0), Math.round(a.bottom - 0.5 * a.u), Math.round(b.top + 0.5 * b.u))
    if (!isName(text(between, null))) continue
    shared.set(i, between).set(i + 1, between)
    i++
  }
  const all = staffs.map((_, i) => shared.get(i) ?? found[i])
  const known = alphabet(all.map((rows) => text(rows, null)).join(" "), chars)
  return all.map((rows) => fixScoreName(text(rows, known)))
}

/** Усі рядки тексту сторінки — за смугами між нотоносцями. */
export async function readText(page: Gray, staffs: readonly PageStaff[], model: TextModel, chars: readonly string[]): Promise<Zone[]> {
  const five = fiveLines(staffs)
  if (!five.length) return []
  const u = median(five.map((s) => s.u))
  const ink = inkOf(page, u)
  // Шапка оркестрової партитури: нотоносці там дрібні, а назва й автори — звичайного розміру.
  const small = u < 0.006 * page.width
  const headU = small ? 0.008 * page.width : u
  const heads = staffs.flatMap((s) => s.heads)
  const over = (a: Staff5, b: Staff5) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.4 * Math.min(a.x1 - a.x0, b.x1 - b.x0)
  const zones: Zone[] = []
  const strips: { zone: number; strip: Strip; blobs: Blob[]; high: number }[] = []
  for (let i = -1; i < five.length; i++) {
    const upper = i < 0 ? null : five[i]
    const lower = i < 0 ? five[0] : (five.slice(i + 1).find((s) => over(five[i], s)) ?? null)
    const left = Math.max(0, Math.round(upper && lower ? Math.min(upper.x0, lower.x0) - 5 * u : 0))
    const right = Math.min(page.width - 1, Math.round(upper && lower ? Math.max(upper.x1, lower.x1) + 3 * u : page.width - 1))
    const width = right - left + 1
    const from = new Int32Array(width)
    const len = new Int32Array(width)
    // Над першим нотоносцем смуга рівняється за ним самим; під останнім — до кінця сторінки, але не далі 16 проміжків.
    const ref = upper ? upper.bottom : lower!.top
    const high = upper ? 0 : Math.floor(Math.min(...[left, (left + right) >> 1, right].map(ref)))
    for (let c = 0; c < width; c++) {
      const x = left + c
      const y = Math.round(ref(x))
      from[c] = upper ? y + Math.max(1, Math.round(0.12 * u)) : Math.max(0, y - high)
      const to = lower ? Math.round(lower.top(x)) - Math.max(1, Math.round(0.12 * u)) : y + Math.round(16 * u)
      len[c] = Math.max(0, Math.min(page.height, upper ? to : y - Math.max(1, Math.round(0.12 * u))) - from[c])
    }
    const height = Math.max(0, ...len)
    if (height < 0.8 * u) {
      zones.push({ upper, lower, rows: [], height })
      continue
    }
    const strip = new Strip(page, left, width, height, from, len, ink)
    if (upper && lower) strip.dropBars(u, upper.of.system === lower.of.system ? [...upper.of.bars, ...lower.of.bars] : [])
    strip.label8()
    const inStrip = heads.map(([x, y]) => [Math.round(x) - left, y] as const).filter(([c]) => c >= 0 && c < width).map(([c, y]) => [c, y - from[c]] as const).filter(([, v]) => v > -u && v < height + u)
    // Не літери: дотикаються до нотоносця, вищі за рядок (штилі, дужки), довгі й тонкі (ліги), з головкою ноти всередині.
    const U = upper ? u : headU
    const music = (b: Blob) =>
      (upper && b.y0 <= 0.12 * u) ||
      (lower && b.y1 >= len[(b.x0 + b.x1) >> 1] - 1 - 0.12 * u) ||
      (h(b) > 3.4 * U && w(b) < 6 * U) ||
      (w(b) > 2.6 * U && b.area / w(b) < 0.3 * u && h(b) > 0.35 * u) ||
      inStrip.some(([c, v]) => c >= b.x0 - 1 && c <= b.x1 + 1 && v >= b.y0 - 1 && v <= b.y1 + 1 && h(b) > 0.5 * u)
    const speck = Math.max(3, (0.12 * u) ** 2)
    const blobs = strip.blobs.filter((b) => b.area >= speck && !music(b))
    strips.push({ zone: zones.length, strip, blobs, high })
    zones.push({ upper, lower, rows: [], height })
  }
  // Розмір літер куплетів і межа між словами — для всієї сторінки: в одному рядку літер замало.
  const inner = strips.filter((s) => zones[s.zone].upper)
  const first = inner.flatMap((s) => rowsOf(s.strip, s.blobs, u)).filter((r) => r.blobs.length >= 5 && r.size >= 0.55 * u && r.size <= 2 * u)
  const size = median(first.flatMap((r) => r.blobs.map(() => r.size)))
  const verses = first.filter((r) => Math.abs(r.size - size) < 0.25 * size)
  const cut = wordGap(verses.flatMap(gapsOf))
  const isDash = dashRule(verses)
  const lines: { zone: Zone; strip: Strip; high: number; row: BlobRow; reads: Read[]; lead: boolean }[] = []
  for (const { zone, strip, blobs, high } of strips) {
    const z = zones[zone]
    for (const row of rowsOf(strip, blobs, z.upper ? u : headU, z.upper && size ? [0.72 * size, 1.45 * size] : undefined)) {
      const { pieces, lead } = piecesOf(row, small && !z.upper ? 0.32 : cut, isDash)
      lines.push({ zone: z, strip, high, row, reads: await seeRow(strip, row, pieces, model), lead })
    }
  }
  // Мова — за всім текстом під нотами; назва й автори бувають двома мовами в одному рядку — кожне слово своєю.
  const free = lines.map((l) => spell(l.strip, l.row, l.reads, chars, null))
  const known = alphabet(lines.flatMap((l, i) => (l.zone.upper ? free[i].map((x) => x.text) : [])).join(" "), chars)
  for (const [i, l] of lines.entries()) {
    const verse = l.zone.upper && Math.abs(l.row.size - size) <= 0.15 * size
    const syllables = tidy(l.zone.upper ? spell(l.strip, l.row, l.reads, chars, known, verse ? size : 0) : oneScript(free[i]), l.row.size)
    if (verse) sentence(syllables, l.lead)
    if (!syllables.length) continue
    const letters = syllables.reduce((n, x) => n + x.text.length, 0)
    const sure = syllables.reduce((n, x) => n + x.sure * x.text.length, 0) / letters
    if (sure < 0.6 || !syllables.some((x) => /\p{L}/u.test(x.text))) continue
    const mid = Math.round((syllables[0].x0 + syllables[syllables.length - 1].x1) / 2) - l.strip.left
    const y = l.strip.from[Math.min(l.strip.width - 1, Math.max(0, mid))] + l.row.base
    l.zone.rows.push({ base: l.zone.upper ? l.row.base : l.row.base - l.high, size: l.row.size, y, syllables, sure, lead: l.lead })
  }
  return zones
}
