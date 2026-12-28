// Одна сторінка: ті самі кроки, що readPage рушія (homr/processImage.ts), але з усім, що треба словам під нотами:
// де на сторінці нотоносці, головки нот, тактові риски і прочитані знаки кожного нотоносця.
import { autocropWithOffset } from "../homr-web/homr/autocrop.ts"
import { applyClahe } from "../homr-web/homr/colorAdjust.ts"
import type { Image } from "../homr-web/homr/image.ts"
import { BarLine, InputPredictions, type MultiStaff, Note, type Staff } from "../homr-web/homr/model.ts"
import type { NumberReader } from "../homr-web/homr/numberRecognition.ts"
import { generateXml, type TimeSignature } from "../homr-web/homr/musicXmlGenerator.ts"
import { filterPredictions } from "../homr-web/homr/noiseFiltering.ts"
import { chain, type PointMapping, undoCrop, undoResize } from "../homr-web/homr/pointMapping.ts"
import { resizeImage } from "../homr-web/homr/resize.ts"
import { extract, type TileReader } from "../homr-web/homr/segmentation/inferenceSegnet.ts"
import { detectSingleStaffs } from "../homr-web/homr/singleStaffs.ts"
import { makeLinesStronger } from "../homr-web/homr/staffDetection.ts"
import { assembleVoices, readingOrder } from "../homr-web/homr/staffParsing.ts"
import { StaffRegions } from "../homr-web/homr/staffRegions.ts"
import { groupStaffs, joinPiecesWithModel, pageInputs, type StaffRelationModel } from "../homr-web/homr/staffRelations.ts"
import { layoutOf, repairSystems } from "../homr-web/homr/systemRepair.ts"
import type { EncodedSymbol } from "../homr-web/homr/transformer/vocabulary.ts"
import type { Element } from "../homr-web/homr/xml.ts"
import { agree } from "./agree.ts"
import { barsAcross, cutsOf, evenBars, readStaff } from "./long-staffs.ts"
import { similes } from "./similes.ts"
import { LARGE, settleRelations } from "./systems.ts"
import { wholeStaffs } from "./whole-staffs.ts"
import { attachWords, type LargeSystem } from "./words-attach.ts"
import { type Gray, readNames, readText, type TextModel } from "./words.ts"

/** Нотоносець на сторінці (координати — сторінки, як її дали): лінії в точках x, головки нот і риски. */
export type PageStaff = {
  system: number
  /** Партія за порядком (нотоносець чи пара) і саме прочитане з неї. */
  voice: number
  unit: number
  /** [x, y першої лінії … y останньої]: 5 ліній, у пари нотоносців — 10. */
  grid: number[][]
  /** Головки: x, y, ширина, висота, місце на нотоносці, штиль (1 — вгору, −1 — вниз, 0 — без). */
  heads: number[][]
  bars: number[]
  symbols: EncodedSymbol[]
}

/** xml — одна партитура на сторінку, а у великої (від восьми нотоносців) — на кожну систему, з назвами партій. */
export type Page = { width: number; height: number; staffs: PageStaff[]; xml: Element[]; large: boolean; seconds: Record<string, number> }

const shapeOf = (i: Image) => [i.height, i.width, i.channels]

/** Картинка нотоносця → прочитані з неї знаки. */
export type StaffReader = (image: Image) => Promise<EncodedSymbol[]>

/** Чим читати сторінку. Важке (tile, staff) можна робити одночасно — кілька плиток чи нотоносців зразу. */
export type PageModels = {
  tile: TileReader
  staff: StaffReader
  staffRelations: StaffRelationModel
  staffPieces: StaffRelationModel
  numbers: NumberReader
  text: TextModel
  /** Літери моделі тексту. */
  chars: readonly string[]
  /** Лише для замірів: на скільки частин ділити нотоносці (типово — за довжиною). */
  pieces?: number
}

/** Яка частка часу сторінки йде на що — для ходу (пошук плиток, потім нотоносці). */
const TILES = 0.25

/** Хід читання: яку частку сторінки прочитано (0…1). */
export type Watch = (part: number) => void

/** times — розмір, яким закінчилась попередня сторінка. */
export async function readPage(image: Image, models: PageModels, times: (TimeSignature | null)[] | null = null, watch: Watch = () => {}): Promise<Page> {
  const seconds: Record<string, number> = {}
  let last = performance.now()
  const time = (k: string) => {
    seconds[k] = Math.round(performance.now() - last) / 1000
    last = performance.now()
  }
  const { image: cropped, topLeft } = autocropWithOffset(image)
  const resized = resizeImage(cropped)
  const preprocessed = applyClahe(resized)
  time("prepare")
  const seg = await extract(preprocessed, models.tile, { stepSize: 320, onTile: (done, total) => watch((TILES * done) / total) })
  time("segmentation")
  let predictions = new InputPredictions(resized, preprocessed, seg.notehead, seg.symbols, seg.staff, seg.clefsKeys, seg.stemsRests)
  const toPage: PointMapping = chain(undoResize(shapeOf(cropped), shapeOf(preprocessed)), undoCrop(...topLeft))
  predictions = filterPredictions(predictions)
  predictions.staff = makeLinesStronger(predictions.staff, [1, 2])
  let { staffs } = detectSingleStaffs(predictions, (found) => wholeStaffs(found, preprocessed))
  staffs = await joinPiecesWithModel(predictions, staffs, models.staffPieces)
  const [pairs, crops] = pageInputs(predictions, staffs)
  const relations = await models.staffRelations.predict(crops)
  settleRelations(staffs, pairs, relations, preprocessed)
  const systems = repairSystems(groupStaffs(staffs, pairs, relations))
  time("staffs")
  const staves = Math.max(...systems.map((row) => row.staffs.reduce((n, s) => n + (s.isGrandstaff ? 2 : 1), 0)))
  // Велика партитура: у системах буває різний склад (хто мовчить — того не друкують), тож кожна — окремо; в інструменти
  // їх зводять за назвами (lib/nota/omr-systems.ts).
  const large = staves >= LARGE
  const { staffs: rows, parts, order } = large ? eachAlone(systems) : readingOrder(systems)
  const voices = Math.max(...rows.map((s) => s.staffs.length))
  const layout = layoutOf(rows.find((row) => row.staffs.length === voices)!)
  const regions = new StaffRegions(rows)
  const [x0] = toPage([0, 0])
  const [x1] = toPage([1, 0])
  const scale = Math.abs(x1 - x0)
  const cuts = new Map(rows.flatMap((row) => cutsOf(row.staffs, predictions.clefsKeys, models.pieces).map((c, i) => [row.staffs[i], c] as const)))
  const parsing = { staff2score: { predict: models.staff }, numbers: models.numbers }
  let ready = 0
  // Усі нотоносці — разом: скільки з них читається одночасно, вирішують помічники.
  const read: PageStaff[] = await Promise.all(
    order.map(async ({ staffIndex, voice, staff }) => {
      const symbols = await readStaff(staff, preprocessed, regions, parsing, toPage, cuts.get(staff) ?? [])
      watch(TILES + ((1 - TILES) * ++ready) / order.length)
      return { system: staffIndex, voice, unit: staff.averageUnitSize * scale, ...placed(staff, toPage, scale), symbols }
    }),
  )
  time("parsing")
  const gray = grayOf(image)
  // Розмір на початку кожної системи великої партитури — один на всі нотоносці.
  const systemsOf: LargeSystem[] = []
  if (large) {
    let now = times?.find(Boolean) ?? null
    for (const [k, row] of rows.entries()) {
      const own = read.filter((s) => s.system === k)
      const inner = evenBars(own, barsAcross(row.staffs).map((x) => toPage([x, (row.staffs[0].minY + row.staffs[row.staffs.length - 1].maxY) / 2])[0]))
      if (inner) similes(gray, own, inner)
      const { start, end } = agree(own, now)
      systemsOf.push({ bars: inner, time: start })
      now = end
    }
  }
  const { extra, credits } = attachWords(await readText(gray, read, models.text, models.chars), image.width, large ? systemsOf : null)
  for (const [symbol, x] of extra) symbol.extra = { ...symbol.extra, ...x }
  if (large) {
    const xml: Element[] = []
    for (const k of rows.keys()) {
      const own = read.filter((s) => s.system === k && s.symbols.length).sort((a, b) => a.voice - b.voice)
      if (!own.length) continue
      const names = await readNames(gray, own, models.text, models.chars)
      const voices = own.map((s) => assembleVoices(new Map([["0,0", s.symbols]]), [[0]], [s.grid[0].length > 6], 1)[0])
      xml.push(generateXml({ credits: xml.length ? {} : credits, names }, voices, "", own.map(() => systemsOf[k].time)))
    }
    time("words")
    return { width: image.width, height: image.height, staffs: read, xml, large, seconds }
  }
  time("words")
  const results = new Map(read.filter((s) => s.symbols.length).map((s) => [`${s.system},${s.voice}`, s.symbols] as const))
  const xml = generateXml({ credits }, assembleVoices(results, parts, layout, voices), "", times)
  time("xml")
  return { width: image.width, height: image.height, staffs: read, xml: [xml], large, seconds }
}

/** Кожна система — сама: нотоносці за порядком. */
function eachAlone(systems: MultiStaff[]): ReturnType<typeof readingOrder> {
  return {
    staffs: systems,
    parts: systems.map((row) => row.staffs.map((_, i) => i)),
    order: systems.flatMap((row, staffIndex) => row.staffs.map((staff, voice) => ({ staffIndex, voice, staff }))),
  }
}

/** Сіра сторінка для слів (рушій дає кольори у порядку BGR). */
function grayOf({ width, height, channels, data }: Image): Gray {
  if (channels === 1) return { width, height, data }
  const out = new Uint8Array(width * height)
  for (let i = 0; i < out.length; i++) out[i] = (data[i * 3] * 114 + data[i * 3 + 1] * 587 + data[i * 3 + 2] * 299) / 1000
  return { width, height, data: out }
}

function placed(staff: Staff, toPage: PointMapping, scale: number): Pick<PageStaff, "grid" | "heads" | "bars"> {
  const grid = staff.grid.map((p) => {
    const at = p.y.map((y) => toPage([p.x, y]))
    return [at[0][0], ...at.map((q) => q[1])]
  })
  const heads = staff.symbols
    .filter((s): s is Note => s instanceof Note)
    .map((n) => {
      const [x, y] = toPage(n.center)
      const [w, h] = n.box.size
      return [x, y, w * scale, h * scale, n.position, n.stem === null ? 0 : n.stem.center[1] < n.center[1] ? 1 : -1]
    })
  const bars = staff.symbols.filter((s) => s instanceof BarLine).map((b) => toPage(b.center)[0])
  return { grid, heads, bars }
}
