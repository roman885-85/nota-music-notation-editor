/**
 * Довгі нотоносці. Модель бачить нотоносець картинкою 1280 × 256: рядок пісенника (сто проміжків між лінійками завдовжки)
 * входить туди великим, а рядок оркестрової партитури чи дрібного набору — удвічі-втричі меншим, і ноти зливаються. Такий
 * рядок читається частинами: система ріжеться по тактових рисках, однакових в усіх нотоносцях, і перед кожною частиною
 * стоїть початок рядка — ключ і знаки при ключі, — тож модель бачить звичайний рядок.
 */
import type { Point } from "../homr-web/homr/boundingBoxes.ts"
import type { Image } from "../homr-web/homr/image.ts"
import { BarLine, Staff, StaffPoint } from "../homr-web/homr/model.ts"
import { readNumbers } from "../homr-web/homr/numberRecognition.ts"
import { interp } from "../homr-web/homr/numpy.ts"
import type { PointMapping } from "../homr-web/homr/pointMapping.ts"
import { median } from "../homr-web/homr/python.ts"
import { type ParsingModels, parseStaffImage, prepareStaffImage, type Regions, symbolCenter, TR_OMR_MAX_HEIGHT, TR_OMR_MAX_WIDTH } from "../homr-web/homr/staffParsing.ts"
import { parseStaffTromr } from "../homr-web/homr/staffParsingTromr.ts"
import type { StaffRegions } from "../homr-web/homr/staffRegions.ts"
import { EncodedSymbol, nonote } from "../homr-web/homr/transformer/vocabulary.ts"

/** Скільки точок картинки моделі має припадати на проміжок між лінійками: менше за LEAST — ріжемо, щоб вийшло близько до GOOD. */
const LEAST = 8.5
const GOOD = 14.5
const MOST_PIECES = 4

const middle = (staff: Staff, x: number) =>
  interp(
    x,
    staff.grid.map((p) => p.x),
    staff.grid.map((p) => (p.y[0] + p.y[p.y.length - 1]) / 2),
  )

/** Тактові риски системи: x у кожному нотоносці (лінія через знайдені; скан буває нахилений) і скільки нотоносців її мають. */
function barsOf(staffs: Staff[], unit: number) {
  const all = staffs
    .flatMap((staff, i) => staff.symbols.filter((s) => s instanceof BarLine).map((s) => ({ i, x: s.center[0], y: s.center[1] })))
    .sort((a, b) => a.x - b.x)
  const groups: (typeof all)[] = []
  for (const bar of all) {
    const last = groups[groups.length - 1]
    if (last && bar.x - last[last.length - 1].x <= 1.2 * unit) last.push(bar)
    else groups.push([bar])
  }
  return groups.map((group) => {
    // Подвійна риска — береться права.
    const right = new Map<number, (typeof all)[number]>()
    for (const bar of group) right.set(bar.i, bar)
    const bars = [...right.values()]
    const [mx, my] = [bars.reduce((n, b) => n + b.x, 0) / bars.length, bars.reduce((n, b) => n + b.y, 0) / bars.length]
    const spread = bars.reduce((n, b) => n + (b.y - my) ** 2, 0)
    const slope = spread > 0 ? bars.reduce((n, b) => n + (b.y - my) * (b.x - mx), 0) / spread : 0
    return { x: mx, share: bars.length / staffs.length, at: (staff: Staff, i: number) => right.get(i)?.x ?? mx + slope * (middle(staff, mx) - my) }
  })
}

/** Де риски системи, які має більшість нотоносців (x — посередині системи, в точках того ж зображення). */
export function barsAcross(staffs: Staff[]): number[] {
  return barsOf(staffs, median(staffs.map((s) => s.averageUnitSize)))
    .filter((b) => b.share >= 0.5)
    .map((b) => b.x)
}

/**
 * Скільки тактів у системі, вирішує більшість: у нотоносці, де їх прочитано більше чи менше, риски стають там, де вони в
 * усієї системи, — інакше решта рядка в цього інструмента йшла б не в такт з іншими. bars — x рисок на сторінці.
 * Повертає риски між тактами системи (null — такти не зійшлись).
 */
export function evenBars(staffs: { symbols: EncodedSymbol[] }[], bars: number[]): number[] | null {
  const count = (symbols: EncodedSymbol[]) => {
    let n = 0
    let open = false
    for (const s of symbols) {
      if (isTimed(s)) open = true
      else if (isBar(s) && open) {
        n++
        open = false
      }
    }
    return n + (open ? 1 : 0)
  }
  // Риска ще до першого знака — неправильно прочитаний «%» першого такту: вийшов би зайвий порожній такт.
  for (const staff of staffs) {
    const first = staff.symbols.findIndex(isTimed)
    if (staffs.length >= 4 && first > 0) staff.symbols = staff.symbols.filter((s, k) => k > first || !isBar(s) || s.rhythm === "repeatStart")
  }
  const counts = staffs.map((s) => count(s.symbols))
  const votes = new Map<number, number>()
  for (const n of counts) votes.set(n, (votes.get(n) ?? 0) + 1)
  const [usual, share] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
  if (staffs.length < 4 || share < 0.5 * staffs.length || !usual) return null
  // Риска на самому початку чи в кінці рядка тактів не ділить: рахуємо від першого знака — там, де він у більшості.
  const firsts = staffs.flatMap((staff) => {
    const xs = staff.symbols.flatMap((s) => (isTimed(s) && s.imageCoordinates ? [s.imageCoordinates[0]] : []))
    return xs.length ? [Math.min(...xs)] : []
  })
  if (!firsts.length) return null
  const inner = bars.filter((x) => x > median(firsts)).slice(0, usual - 1)
  if (inner.length !== usual - 1) return null
  staffs.forEach((staff, i) => {
    if (counts[i] === usual || !counts[i]) return
    const out: EncodedSymbol[] = []
    let bar = 0
    let started = false
    for (const s of staff.symbols) {
      if (isBar(s)) {
        if (!started && !out.some(isTimed)) out.push(s)
        continue
      }
      const x = isTimed(s) ? s.imageCoordinates?.[0] : undefined
      if (x !== undefined && out[out.length - 1]?.rhythm !== "chord")
        while (bar < inner.length && x > inner[bar]) {
          if (!started) out.push(new EncodedSymbol("measureRest", nonote, nonote, nonote, nonote, "upper"))
          out.push(new EncodedSymbol("barline"))
          started = false
          bar++
        }
      if (isTimed(s)) started = true
      out.push(s)
    }
    while (bar < inner.length) {
      if (!started) out.push(new EncodedSymbol("measureRest", nonote, nonote, nonote, nonote, "upper"))
      out.push(new EncodedSymbol("barline"))
      started = false
      bar++
    }
    if (!started) out.push(new EncodedSymbol("measureRest", nonote, nonote, nonote, nonote, "upper"))
    out.push(new EncodedSymbol("barline"))
    staff.symbols = out
  })
  return inner
}

/** Чи одразу за рискою в більшості нотоносців — ключ чи знаки (зміна тональності): там не ріжемо. */
function signsAfter(staffs: Staff[], bar: ReturnType<typeof barsOf>[number], unit: number, clefsKeys: Image): boolean {
  const with_ = staffs.filter((staff, i) => {
    const x = bar.at(staff, i)
    const y = middle(staff, x)
    let ink = 0
    for (let yy = Math.max(0, Math.round(y - 2 * unit)); yy < Math.min(clefsKeys.height, y + 2 * unit); yy++)
      for (let xx = Math.round(x + 0.5 * unit); xx < Math.min(clefsKeys.width, x + 3 * unit); xx++) if (clefsKeys.data[yy * clefsKeys.width + xx]) ink++
    return ink > 0.5 * unit * unit
  })
  return with_.length > 0.6 * staffs.length
}

/** Де різати нотоносці системи: для кожного — свої x (одразу за рискою); порожньо — рядок нормальний. */
export function cutsOf(staffs: Staff[], clefsKeys: Image, pieces?: number): number[][] {
  const unit = median(staffs.map((s) => s.averageUnitSize))
  const [from, to] = [Math.min(...staffs.map((s) => s.minX)), Math.max(...staffs.map((s) => s.maxX))]
  const scale = TR_OMR_MAX_WIDTH / ((to - from) / unit + 4)
  const n = pieces ?? (scale < LEAST ? Math.min(MOST_PIECES, Math.max(2, Math.round(GOOD / scale))) : 1)
  if (n < 2) return staffs.map(() => [])
  const width = (to - from) / n
  const bars = barsOf(staffs, unit).filter((b) => b.share >= 0.4 && b.x > from + 0.4 * width && b.x < to - 0.4 * width && !signsAfter(staffs, b, unit, clefsKeys))
  const chosen: typeof bars = []
  for (let k = 1; k < n; k++) {
    const ideal = from + k * width
    const near = bars.filter((b) => Math.abs(b.x - ideal) < 0.45 * width && !chosen.includes(b)).sort((a, b) => Math.abs(a.x - ideal) - Math.abs(b.x - ideal))[0]
    if (near) chosen.push(near)
  }
  chosen.sort((a, b) => a.x - b.x)
  // Нотоносець, знайдений не на всю ширину, — лише по рисках, від яких до його країв є що читати.
  return staffs.map((staff, i) => chosen.map((b) => b.at(staff, i) + 0.45 * unit).filter((x) => x > staff.minX + 16 * unit && x < staff.maxX - 8 * unit))
}

export const isBar = (s: EncodedSymbol) => s.rhythm.includes("barline") || s.rhythm.startsWith("repeat")
export const isTimed = (s: EncodedSymbol) => ["note", "rest", "measureRest"].some((p) => s.rhythm.startsWith(p))
const isSign = (s: EncodedSymbol) => ["clef", "keySignature", "timeSignature"].some((p) => s.rhythm.startsWith(p))

/** Скільки проміжків займає початок рядка: ключ, знаки при ключі — з прочитаного в першій частині. */
function signsWidth(first: EncodedSymbol[]): number {
  let key = 0
  for (const s of first) {
    if (isTimed(s) || isBar(s)) break
    const m = /^keySignature_(-?\d+)/.exec(s.rhythm)
    if (m) key = Math.abs(Number(m[1]))
  }
  return key ? 5.2 + 1.05 * key : 4.6
}

/** Частина рядка від from до to; signs — скільки проміжків початку рядка поставити перед нею. */
function pieceOf(staff: Staff, page: Image, from: number | null, to: number | null, signs: number) {
  const unit = staff.averageUnitSize
  const top = Math.max(0, Math.floor(staff.minY - 7 * unit - 60))
  const height = Math.min(page.height, Math.ceil(staff.maxY + 7 * unit + 60)) - top
  const { width } = page
  const data = page.data.slice(top * width, (top + height) * width)
  if (to !== null) for (let y = 0, x = Math.min(width, Math.round(to + 0.15 * unit)); y < height; y++) data.fill(255, y * width + x, (y + 1) * width)
  let grid = staff.grid
  if (from !== null) {
    const cut = Math.round(from)
    const source = Math.round(staff.minX - 2 * unit)
    const end = Math.round(staff.minX + signs * unit)
    const dx = cut - end
    const dy = Math.round(middle(staff, cut) - middle(staff, end))
    for (let y = 0; y < height; y++) {
      const row = y * width
      data.fill(255, row, row + cut)
      const from = y - dy + top
      if (from < 0 || from >= page.height) continue
      for (let x = Math.max(0, source); x < end; x++) data[row + x + dx] = page.data[from * width + x]
    }
    grid = [...staff.grid.filter((p) => p.x <= end).map((p) => new StaffPoint(p.x + dx, p.y.map((v) => v + dy), p.angle)), ...staff.grid.filter((p) => p.x > cut)]
  }
  if (to !== null) grid = grid.filter((p) => p.x <= to)
  const piece = new Staff(grid.map((p) => new StaffPoint(p.x, p.y.map((v) => v - top), p.angle)))
  piece.isGrandstaff = staff.isGrandstaff
  piece.symbols = staff.symbols.filter((s) => (from === null || s.center[0] > from) && (to === null || s.center[0] < to)).map((s) => s.transformCoordinates(([x, y]) => [x, y - top]))
  return { piece, band: { width, height, channels: 1, data } as Image, top }
}

/** Початок частини, доданий до картинки, — геть; зміна тональності просто за рискою лишається. */
function withoutSigns(symbols: EncodedSymbol[]): EncodedSymbol[] {
  let n = 0
  while (n < symbols.length && !isTimed(symbols[n]) && !isBar(symbols[n])) n++
  const keys = symbols.slice(0, n).filter((s) => s.rhythm.startsWith("keySignature"))
  const lead = symbols.slice(0, n).filter((s) => !isSign(s) && s.rhythm !== "chord")
  if (keys.length > 1 && keys[keys.length - 1].rhythm !== keys[0].rhythm) lead.push(keys[keys.length - 1])
  // Риска, по якій різали, — у попередній частині.
  if (n < symbols.length && isBar(symbols[n]) && !symbols[n].rhythm.startsWith("repeatStart")) n++
  return [...lead, ...symbols.slice(n)]
}

/**
 * У наступній частині пунктир «8va» видно без самого знака: модель плутається й підіймає ще й нижній нотоносець пари
 * (знак виходить із висотою ноти, чого в знака не буває). Лінія — лише над тим, над яким надрукована.
 */
function oneShift(symbols: EncodedSymbol[]): EncodedSymbol[] {
  const out: EncodedSymbol[] = []
  for (const s of symbols) {
    if (s.rhythm === "octaveShift_8va" && s.position === "lower" && /^[A-G]/.test(s.pitch)) {
      if (out[out.length - 1]?.rhythm === "chord") out.pop()
      continue
    }
    out.push(s)
  }
  return out
}

/** Прочитати нотоносець: звичайний — як є, довгий (cuts) — частинами. */
export async function readStaff(staff: Staff, page: Image, regions: StaffRegions, models: ParsingModels, toPage: PointMapping, cuts: number[]): Promise<EncodedSymbol[]> {
  if (!cuts.length) return parseStaffImage(staff, page, regions, models, toPage)
  const above = regions.getStartOfClosestStaffAbove(staff)
  const below = regions.getStartOfClosestStaffBelow(staff)
  const read = async (from: number | null, to: number | null, signs: number) => {
    const { piece, band, top } = pieceOf(staff, page, from, to, signs)
    const around: Regions = { getStartOfClosestStaffAbove: () => above - top, getStartOfClosestStaffBelow: () => below - top }
    const prepared = prepareStaffImage(piece, band, around)
    const symbols = await readNumbers(prepared.image, await parseStaffTromr(models.staff2score, prepared.staff, prepared.image), prepared.staff, models.numbers)
    for (const symbol of symbols) {
      const center = symbolCenter(symbol)
      if (center === null) continue
      const [x, y]: Point = prepared.toPage(center)
      symbol.imageCoordinates = toPage([x, y + top])
    }
    return symbols
  }
  const first = await read(null, cuts[0], 0)
  const signs = signsWidth(first)
  const rest = await Promise.all(cuts.map((cut, k) => read(cut, cuts[k + 1] ?? null, signs)))
  const pieces = [first, ...rest.map((piece) => withoutSigns(oneShift(piece)))]
  const result: EncodedSymbol[] = []
  pieces.forEach((symbols, k) => {
    if (k && !(result.length && isBar(result[result.length - 1]))) result.push(new EncodedSymbol("barline"))
    // «8va» триває до знака кінця: у наступній частині його немає — отже, скінчилось до риски.
    const shift = symbols.map((s) => s.rhythm).filter((r) => r.startsWith("octaveShift"))
    result.push(...symbols)
    if (k < pieces.length - 1 && shift.length && shift[shift.length - 1] !== "octaveShiftStop") {
      const next = pieces[k + 1].map((s) => s.rhythm).find((r) => r.startsWith("octaveShift"))
      if (next !== "octaveShiftStop") {
        const bar = result.length && isBar(result[result.length - 1]) ? [result.pop()!] : []
        result.push(new EncodedSymbol("octaveShiftStop"), ...bar)
      }
    }
  })
  return result
}

/** Для перевірок: скільки точок картинки моделі припадає на проміжок. */
export const scaleOf = (staff: Staff) =>
  Math.min(TR_OMR_MAX_WIDTH / ((staff.maxX - staff.minX) / staff.averageUnitSize + 4), TR_OMR_MAX_HEIGHT / ((staff.maxY - staff.minY) / staff.averageUnitSize + 8))
