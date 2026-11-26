/**
 * PDF → знаки сторінки для сканера нот: контури малюнків і знаки шрифтів з їхніми очертаннями.
 *
 * Перенос tools/scan/vec.py (page.get_drawings) і fontvec.py (get_svg_image(text_as_path=True)) з PyMuPDF на pdf.js:
 * MuPDF — AGPL і Python, у програму й на сайт його не покласти; pdf.js (Apache-2.0) уже є і в програмі (lib/nota/pdf-text.ts),
 * і в браузері. Тут повторюється саме те, що віддавав MuPDF: координати сторінки (початок — лівий верхній кут, y вниз),
 * ланки контуру 'l'/'c'/'r'/'q' (fzpath.ts — модель шляху MuPDF і трасувальник PyMuPDF), колір → «чорнило», товщина
 * штриха в одиницях сторінки; знак шрифту — матриця (a, b, c, d, e, f) і очертання в одиницях кегля (y вгору, як у
 * гліфі); пробіли й початки слів — як їх бачить розбір тексту MuPDF (stext-device.c). Усе звірено з кешем Python
 * (tools/scan/tsdump.py → tools/scan-ts/check-shapes.ts).
 */
import { FzPath, geometry, glyphGeometry, trace } from "./fzpath"
import { ShapeDict, type ShapeType } from "./shapes"

/** Матриця PDF [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number]

export function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/** m1 ∘ m2: спершу m2, потім m1 (як ctx.transform у canvas: new = old × T, де T застосовується до точки першим). */
export function mul(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

/** Розтяг матриці (fz_matrix_expansion): √|ad − bc|. */
export function expansion(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
}

/* MuPDF рахує координати у float (32 біти): щоб контури збігалися з кешем Python до останнього біта (а пороги
   сканера — до останнього випадку), малюнки рахуються так само — множення й додавання з округленням до float32. */
const f32 = Math.fround

/** fz_concat(m2, m1) у float32: спершу m2, потім m1. */
export function mul32(m1: Matrix, m2: Matrix): Matrix {
  return [
    f32(f32(m1[0] * m2[0]) + f32(m1[2] * m2[1])),
    f32(f32(m1[1] * m2[0]) + f32(m1[3] * m2[1])),
    f32(f32(m1[0] * m2[2]) + f32(m1[2] * m2[3])),
    f32(f32(m1[1] * m2[2]) + f32(m1[3] * m2[3])),
    f32(f32(f32(m1[0] * m2[4]) + f32(m1[2] * m2[5])) + m1[4]),
    f32(f32(f32(m1[1] * m2[4]) + f32(m1[3] * m2[5])) + m1[5]),
  ]
}

/** fz_transform_point у float32. */
export function apply32(m: Matrix, x: number, y: number): [number, number] {
  return [f32(f32(f32(x * m[0]) + f32(y * m[2])) + m[4]), f32(f32(f32(x * m[1]) + f32(y * m[3])) + m[5])]
}

/** Розтяг у float32 (pathfactor PyMuPDF): sqrtf(fabsf(a·d − b·c)). */
function expansion32(m: Matrix): number {
  return f32(Math.sqrt(Math.abs(f32(f32(m[0] * m[3]) - f32(m[1] * m[2])))))
}

function m32(m: ArrayLike<number>): Matrix {
  return [f32(m[0]), f32(m[1]), f32(m[2]), f32(m[3]), f32(m[4]), f32(m[5])]
}

/** Малюнок сторінки (один оператор заливки/обведення), як у PyMuPDF get_drawings. */
export type Drawing = {
  type: ShapeType
  /** Ланки: l — відрізок, c — крива, r — прямокутник, q — чотирикутник. */
  kind: string
  /** Точки ланок підряд (x, y) в координатах сторінки. */
  pts: Float64Array
  /** Рамка, як її рахує PyMuPDF (перша точка moveto й кінці ланок). */
  rect: [number, number, number, number]
  /** Товщина обведення в одиницях сторінки (0 для заливки). */
  width: number
  /** Темнота: 1 — чорне, 0 — біле. */
  ink: number
  /** Прозорість заливки (ca), якщо задана. */
  fillOpacity: number | null
  closed: boolean
}

/** Знак шрифту на сторінці: ключ очертання, матриця (кегль і місце), текст із PDF, ознаки пробілів. */
export type GlyphUse = {
  key: string
  m: Matrix
  text: string
  /** Номер шрифту сторінки (з 1, як у MuPDF). */
  font: number
  /** Перед знаком у тексті PDF — пробіл (fontvec.spaced 's'). */
  spaced: boolean
  /** Зі знака починається слово за розбором тексту (fontvec.spaced 'w'). */
  wstart: boolean
}

export type PdfPage = {
  w: number
  h: number
  drawings: Drawing[]
  glyphs: GlyphUse[]
  /** Шрифти сторінки за номерами: [назва (без тегу підмножини), ім'я pdf.js]. */
  fonts: [string, string][]
  images: number
}

/** Очертання знака шрифту: ланки й точки в одиницях кегля (y вгору). */
export type Sym = { kind: string; pts: Float64Array }

/**
 * Відбиток контуру знака (вид і точки з точністю до мільйонної кегля) — ключ таблиці поправок до знаків шрифту
 * (tools/scan/dict/glyph-fix.json, tools/scan-ts/glyph-fix.ts): той самий знак того самого шрифту pdf.js малює однаково
 * в будь-якому PDF.
 */
export function symKey(s: Sym): string {
  let h1 = 0xdeadbeef ^ s.pts.length
  let h2 = 0x41c6ce57 ^ s.pts.length
  const feed = (v: number) => {
    h1 = Math.imul(h1 ^ v, 2654435761)
    h2 = Math.imul(h2 ^ v, 1597334677)
  }
  for (let i = 0; i < s.kind.length; i++) feed(s.kind.charCodeAt(i))
  for (let i = 0; i < s.pts.length; i++) feed(Math.round(s.pts[i] * 1e6) | 0)
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}:${s.pts.length}`
}

/** Рядок таблиці поправок до знаків: відбиток контуру pdf.js → контур, який бачить MuPDF. */
export type GlyphFix = { key: string; kind: string; pts: number[] }

/** Таблиця поправок до знаків → словник для readPdf. */
export function glyphFixMap(rows: readonly GlyphFix[]): Map<string, Sym> {
  return new Map(rows.map((r) => [r.key, { kind: r.kind, pts: Float64Array.from(r.pts) }]))
}

export type PdfFile = {
  pages: PdfPage[]
  syms: Map<string, Sym>
  meta: { producer: string; creator: string }
}

/* Інтерфейс pdf.js — лише те, чим користуємось (без залежності від типів пакета: він підключається по-різному
   у програмі, на сайті й у перевірочних скриптах). */
type OpsTable = Record<string, number>
type Glyph = { fontChar: string; unicode: string; width: number; isSpace: boolean; originalCharCode?: number }
type OperatorList = { fnArray: number[]; argsArray: unknown[] }
type FontObj = { loadedName: string; name: string; fontMatrix?: number[]; vertical?: boolean; isType3Font?: boolean }
type CommonObjs = { has(id: string): boolean; get(id: string): unknown }
type PageProxy = {
  rotate: number
  view: number[]
  getViewport(o: { scale: number; rotation?: number }): { transform: number[]; width: number; height: number }
  getOperatorList(): Promise<OperatorList>
  commonObjs: CommonObjs
}
export type DocumentProxy = {
  numPages: number
  getPage(n: number): Promise<PageProxy>
  getMetadata(): Promise<{ info?: Record<string, unknown> }>
}
export type PdfJsLike = { OPS: OpsTable }

const NUM = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/y
const CMD = /[MLCZHVQmlczhvq]/y

/**
 * SVG-шлях очертання (pdf.js віддає компільований гліф рядком «M… L… Q… Z») → (вид, точки) у тих самих позначеннях,
 * що й контури сторінки, через модель шляху MuPDF (fontvec.parse_path читав SVG, який MuPDF записав зі свого fz_path).
 */
export function parsePath(d: string): Sym {
  const path = new FzPath()
  let cur: [number, number] | null = null
  let cmd: string | null = null
  let nums: number[] = []
  const flush = () => {
    if (cmd === null) return
    const c = cmd.toUpperCase()
    const rel = cmd !== c
    const n = ({ M: 2, L: 2, C: 6, H: 1, V: 1, Q: 4 } as Record<string, number>)[c] ?? 0
    if (c === "Z") {
      path.closepath()
      // поточна точка — початок підшляху (його пам'ятає сам шлях; тут — лише для відносних координат)
      if (start) cur = start
      return
    }
    let i = 0
    let first = true
    while (n && i + n <= nums.length) {
      const a = nums.slice(i, i + n)
      i += n
      const ox = rel && cur ? cur[0] : 0
      const oy = rel && cur ? cur[1] : 0
      if (c === "M") {
        const p: [number, number] = [a[0] + ox, a[1] + oy]
        if (first) {
          path.moveto(p[0], p[1])
          start = p
          first = false
        } else path.lineto(p[0], p[1])
        cur = p
      } else if (c === "L") {
        const p: [number, number] = [a[0] + ox, a[1] + oy]
        path.lineto(p[0], p[1])
        cur = p
      } else if (c === "H") {
        const p: [number, number] = [a[0] + ox, cur ? cur[1] : 0]
        path.lineto(p[0], p[1])
        cur = p
      } else if (c === "V") {
        const p: [number, number] = [cur ? cur[0] : 0, a[0] + oy]
        path.lineto(p[0], p[1])
        cur = p
      } else if (c === "C") {
        path.curveto(a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy, a[4] + ox, a[5] + oy)
        cur = [a[4] + ox, a[5] + oy]
      } else if (c === "Q") {
        path.quadto(a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy)
        cur = [a[2] + ox, a[3] + oy]
      }
    }
  }
  let start: [number, number] | null = null
  let i = 0
  while (i < d.length) {
    const ch = d[i]
    if (ch === " " || ch === "," || ch === "\n" || ch === "\t") {
      i++
      continue
    }
    CMD.lastIndex = i
    if (CMD.test(d)) {
      flush()
      cmd = ch
      nums = []
      i++
      continue
    }
    NUM.lastIndex = i
    const m = NUM.exec(d)
    if (!m || !m[0].length) {
      i++
      continue
    }
    nums.push(parseFloat(m[0]))
    i = NUM.lastIndex
  }
  flush()
  return glyphGeometry(path)
}

type GState = { ctm: Matrix; fill: number; stroke: number; lw: number; ca: number | null }

function meanInk(rgb: unknown): number {
  const a = rgb as ArrayLike<number> | null
  if (!a || !a.length) return 1
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i]
  return 1 - s / a.length / 255
}

/** Без тегу підмножини («VVBBVB+Maestro» → «Maestro»), як fontdict.family. */
export function fontFamily(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, "")
}

/** Розбір тексту MuPDF (stext-device.c): коли між знаками пробіл, а коли — новий рядок. */
const SPACE_DIST = 0.15
const SPACE_MAX_DIST = 0.8
const BASE_MAX_DIST = 0.8
const FAKE_BOLD_MAX_DIST = 0.1

/**
 * Прочитати документ: малюнки й знаки кожної сторінки. doc — відкритий pdf.js документ
 * (getDocument({ data, disableFontFace: true, fontExtraProperties: true, isEvalSupported: false })).
 * glyphFix — поправки до контурів знаків (glyphFixMap): MuPDF грузить знаки TrueType із хинтингом (FreeType, 1024 точки
 * на кегль), і зрідка інструкції шрифту помітно зсувають частину знака (крапки «ё» вкладеного Times New Roman — на
 * 0,035 кегля нижче); pdf.js інструкцій не виконує.
 */
export async function readPdf(pdfjs: PdfJsLike, doc: DocumentProxy, maxPages?: number, glyphFix?: ReadonlyMap<string, Sym>): Promise<PdfFile> {
  const fixed = (sym: Sym): Sym => (glyphFix?.size ? (glyphFix.get(symKey(sym)) ?? sym) : sym)
  const O = pdfjs.OPS
  const pages: PdfPage[] = []
  const syms = new Map<string, Sym>()
  let producer = ""
  let creator = ""
  try {
    const md = await doc.getMetadata()
    producer = String(md.info?.Producer ?? "")
    creator = String(md.info?.Creator ?? "")
  } catch {
    // без метаданих
  }
  const n = maxPages === undefined ? doc.numPages : Math.min(doc.numPages, maxPages)
  for (let pno = 1; pno <= n; pno++) {
    const page = await doc.getPage(pno)
    const vp = page.getViewport({ scale: 1 })
    const base = m32(vp.transform)
    const ol = await page.getOperatorList()
    const drawings: Drawing[] = []
    const glyphs: GlyphUse[] = []
    const fontNums = new Map<string, number>()
    const fonts: [string, string][] = []
    let images = 0
    let gs: GState = { ctm: base, fill: 1, stroke: 1, lw: 1, ca: null }
    const stack: GState[] = []
    // текст
    let tm: Matrix = [1, 0, 0, 1, 0, 0]
    let tlm: Matrix = [1, 0, 0, 1, 0, 0]
    let fontObj: FontObj | null = null
    let fontSize = 0
    let charSp = 0
    let wordSp = 0
    let hscale = 1
    let rise = 0
    let leading = 0
    let renderMode = 0
    // стан розбору тексту MuPDF: перо (кінець попереднього знака), напрям рядка, чи є рядок
    let pen: [number, number] | null = null
    let lagPen: [number, number] | null = null
    let lastChar = ""
    let lineDir: [number, number] | null = null
    let pendSpace = false
    let pendWord = true
    const fn = ol.fnArray
    const args = ol.argsArray as unknown[][]
    for (let i = 0; i < fn.length; i++) {
      const op = fn[i]
      const a = args[i]
      if (op === O.save) {
        stack.push({ ...gs })
      } else if (op === O.restore) {
        gs = stack.pop() ?? gs
      } else if (op === O.transform) {
        gs = { ...gs, ctm: mul32(gs.ctm, m32(a as number[])) }
      } else if (op === O.paintFormXObjectBegin) {
        stack.push({ ...gs })
        const m = a[0] as number[] | null
        if (m) gs = { ...gs, ctm: mul32(gs.ctm, m32(m)) }
      } else if (op === O.paintFormXObjectEnd) {
        gs = stack.pop() ?? gs
      } else if (op === O.setFillRGBColor) {
        gs = { ...gs, fill: meanInk(a) }
      } else if (op === O.setStrokeRGBColor) {
        gs = { ...gs, stroke: meanInk(a) }
      } else if (op === O.setFillColorN) {
        gs = { ...gs, fill: 0.5 }
      } else if (op === O.setStrokeColorN) {
        gs = { ...gs, stroke: 0.5 }
      } else if (op === O.setLineWidth) {
        gs = { ...gs, lw: a[0] as number }
      } else if (op === O.setGState) {
        for (const [k, v] of a as [string, unknown][]) {
          if (k === "LW") gs = { ...gs, lw: v as number }
          else if (k === "ca") gs = { ...gs, ca: v as number }
        }
      } else if (op === O.paintImageXObject || op === O.paintInlineImageXObject || op === O.paintImageMaskXObject || op === O.paintJpegXObject || op === O.paintImageXObjectRepeat || op === O.paintImageMaskXObjectRepeat || op === O.paintImageMaskXObjectGroup) {
        images++
      } else if (op === O.constructPath) {
        // pdf.js інколи ділить один шлях на кілька constructPath підряд (MuPDF збирає все до оператора малювання);
        // клип між шляхом і малюванням пропускаємо, як MuPDF без extended
        const parts: [number[], number[]][] = [a as [number[], number[]]]
        let j = i + 1
        while (j < fn.length && fn[j] === O.constructPath) parts.push(args[j++] as [number[], number[]])
        while (j < fn.length && (fn[j] === O.clip || fn[j] === O.eoClip)) j++
        const paint = j < fn.length ? fn[j] : O.endPath
        const d = buildDrawing(O, parts, gs, paint)
        if (d) appendOrMerge(drawings, d)
        i = j
      } else if (op === O.beginText) {
        tm = [1, 0, 0, 1, 0, 0]
        tlm = tm
      } else if (op === O.setFont) {
        const name = a[0] as string
        fontSize = a[1] as number
        fontObj = (page.commonObjs.has(name) ? (page.commonObjs.get(name) as FontObj) : null) ?? { loadedName: name, name }
        if (!fontNums.has(name)) {
          fontNums.set(name, fonts.length + 1)
          fonts.push([fontFamily(fontObj.name ?? name), name])
        }
      } else if (op === O.setTextMatrix) {
        tm = a as Matrix
        tlm = tm
      } else if (op === O.moveText) {
        tlm = mul(tlm, [1, 0, 0, 1, a[0] as number, a[1] as number])
        tm = tlm
      } else if (op === O.setLeadingMoveText) {
        leading = -(a[1] as number)
        tlm = mul(tlm, [1, 0, 0, 1, a[0] as number, a[1] as number])
        tm = tlm
      } else if (op === O.nextLine) {
        tlm = mul(tlm, [1, 0, 0, 1, 0, -leading])
        tm = tlm
      } else if (op === O.setLeading) {
        leading = a[0] as number
      } else if (op === O.setCharSpacing) {
        charSp = a[0] as number
      } else if (op === O.setWordSpacing) {
        wordSp = a[0] as number
      } else if (op === O.setHScale) {
        hscale = (a[0] as number) / 100
      } else if (op === O.setTextRise) {
        rise = a[0] as number
      } else if (op === O.setTextRenderingMode) {
        renderMode = a[0] as number
      } else if (op === O.showText || op === O.showSpacedText || op === O.nextLineShowText || op === O.nextLineSetSpacingShowText) {
        if (op === O.nextLineShowText || op === O.nextLineSetSpacingShowText) {
          if (op === O.nextLineSetSpacingShowText) {
            wordSp = a[0] as number
            charSp = a[1] as number
          }
          tlm = mul(tlm, [1, 0, 0, 1, 0, -leading])
          tm = tlm
        }
        const items = (op === O.nextLineSetSpacingShowText ? a[2] : a[0]) as (Glyph | number | null)[]
        if (!fontObj) continue
        const fm0 = fontObj.fontMatrix?.[0] ?? 0.001
        const fnum = fontNums.get(fontObj.loadedName) ?? 0
        const invisible = renderMode === 3 || renderMode === 7 || !!fontObj.isType3Font
        for (const it of items) {
          if (typeof it === "number") {
            tm = mul(tm, [1, 0, 0, 1, (-it / 1000) * fontSize * hscale, 0])
            continue
          }
          if (!it) continue
          const trm = mul(mul(gs.ctm, tm), [fontSize * hscale, 0, 0, fontSize, 0, rise])
          // Пробіл — знак без очертання з порожнім текстом. Код 32 ще не пробіл: у шрифтах із Word на ньому буває
          // літера («ё» у TTE…-шрифтах), і pdf.js позначає її isSpace — вона малюється, як і в MuPDF.
          const blank = (it.unicode ?? "").replace(/^[ \u00a0\t]+|[ \u00a0\t]+$/g, "") === ""
          const w0 = (it.width ?? 0) * fm0
          // розбір тексту MuPDF: новий рядок чи пробіл — за зсувом від пера в одиницях кегля
          const size = expansion(trm)
          const dl = Math.hypot(trm[0], trm[1]) || 1
          const ndir: [number, number] = [trm[0] / dl, trm[1] / dl]
          const p: [number, number] = [trm[4], trm[5]]
          let newLine = false
          let addSpace = false
          // «несправжня жирність»: той самий знак надруковано вдруге майже там само — розбір тексту його не бачить
          const fakeBold = !!lagPen && !!pen && lineDir !== null && Math.hypot(p[0] - lagPen[0], p[1] - lagPen[1]) / size < FAKE_BOLD_MAX_DIST && (it.unicode ?? "") === lastChar && !blank
          if (fakeBold) {
            const keyB = `${fontObj.loadedName}_path_${it.fontChar}`
            let symB = syms.get(keyB)
            if (!symB && page.commonObjs.has(keyB)) {
              const raw = page.commonObjs.get(keyB)
              if (typeof raw === "string") symB = parsePath(raw)
              if (symB && symB.pts.length) syms.set(keyB, (symB = fixed(symB)))
              else symB = undefined
            }
            if (symB && !invisible) {
              glyphs.push({ key: keyB, m: trm, text: it.unicode ?? "", font: fnum, spaced: pendSpace, wstart: false })
              pendSpace = false
            }
            tm = mul(tm, [1, 0, 0, 1, (w0 * fontSize + charSp) * hscale, 0])
            continue
          }
          if (!pen || !lineDir || ndir[0] * lineDir[0] + ndir[1] * lineDir[1] < 0.999) newLine = true
          else {
            const dx = p[0] - pen[0]
            const dy = p[1] - pen[1]
            const spacing = (ndir[0] * dx + ndir[1] * dy) / size
            const baseOff = (-ndir[1] * dx + ndir[0] * dy) / size
            if (Math.abs(baseOff) < BASE_MAX_DIST) {
              if (Math.abs(spacing) < SPACE_DIST) newLine = false
              else if (spacing < 0 && spacing > -SPACE_MAX_DIST) newLine = false
              else if (spacing > 0 && spacing < SPACE_MAX_DIST) addSpace = true
              else newLine = true
            } else newLine = true
          }
          if (newLine) lineDir = ndir
          const wstart = newLine || addSpace || pendSpace || pendWord
          const key = `${fontObj.loadedName}_path_${it.fontChar}`
          let sym = syms.get(key)
          if (!sym && page.commonObjs.has(key)) {
            const raw = page.commonObjs.get(key)
            if (typeof raw === "string") sym = parsePath(raw)
            else if (Array.isArray(raw)) sym = parseCmds(raw as { cmd: string; args?: number[] }[])
            if (sym && sym.pts.length) syms.set(key, (sym = fixed(sym)))
            else sym = undefined
          }
          // знак із порожнім текстом — пробіл, навіть якщо pdf.js підставив йому рамку .notdef (пробіл вкладеного
          // підмножинного шрифту без очертання), — у MuPDF такого контуру немає
          if (sym && !invisible && !blank) {
            glyphs.push({ key, m: trm, text: it.unicode ?? "", font: fnum, spaced: pendSpace, wstart })
            pendSpace = false
            pendWord = false
          } else if (blank) pendSpace = true
          // перо — кінець знака за його шириною зі шрифту (без Tc/Tw: їх MuPDF бачить як зсув наступного знака)
          lagPen = p
          lastChar = it.unicode ?? ""
          pen = [p[0] + trm[0] * w0, p[1] + trm[1] * w0]
          // Tw діє на однобайтовий код 32 (pdf.js позначає його isSpace), хоч би яка літера на ньому стояла
          const tx = (w0 * fontSize + charSp + (it.isSpace ? wordSp : 0)) * hscale
          tm = mul(tm, [1, 0, 0, 1, tx, 0])
        }
      }
    }
    pages.push({ w: vp.width, h: vp.height, drawings, glyphs, fonts, images })
  }
  return { pages, syms, meta: { producer, creator } }
}

/** Компільований гліф старішого pdf.js — список команд canvas. */
function parseCmds(cmds: { cmd: string; args?: number[] }[]): Sym {
  const parts: string[] = []
  for (const c of cmds) {
    const a = c.args ?? []
    if (c.cmd === "moveTo") parts.push(`M${a[0]} ${a[1]}`)
    else if (c.cmd === "lineTo") parts.push(`L${a[0]} ${a[1]}`)
    else if (c.cmd === "quadraticCurveTo") parts.push(`Q${a[0]} ${a[1]} ${a[2]} ${a[3]}`)
    else if (c.cmd === "bezierCurveTo") parts.push(`C${a.join(" ")}`)
    else if (c.cmd === "closePath") parts.push("Z")
  }
  return parsePath(parts.join(""))
}

/**
 * Шлях pdf.js (ops + координати) → малюнок у координатах сторінки через модель fz_path і трасувальник PyMuPDF.
 * Точки переводяться в координати сторінки до нормалізації: вона порівнює їх на рівність, а зсув і дзеркало
 * рівність зберігають.
 */
function buildDrawing(O: OpsTable, parts: [number[], number[]][], gs: GState, paint: number): Drawing | null {
  if (paint === O.endPath) return null
  const fill = paint === O.fill || paint === O.eoFill || paint === O.fillStroke || paint === O.eoFillStroke || paint === O.closeFillStroke || paint === O.closeEOFillStroke
  const stroke = paint === O.stroke || paint === O.closeStroke || paint === O.fillStroke || paint === O.eoFillStroke || paint === O.closeFillStroke || paint === O.closeEOFillStroke
  if (!fill && !stroke) return null
  const closeAtEnd = paint === O.closeStroke || paint === O.closeFillStroke || paint === O.closeEOFillStroke
  const m = gs.ctm
  const path = new FzPath()
  // шлях — у координатах користувача (float32, як їх зберігає MuPDF); на сторінку їх переводить трасувальник
  const P = (x: number, y: number): [number, number] => [f32(x), f32(y)]
  for (const [ops, co] of parts) {
    let k = 0
    for (const op of ops) {
      if (op === O.moveTo) {
        const p = P(co[k], co[k + 1])
        k += 2
        path.moveto(p[0], p[1])
      } else if (op === O.lineTo) {
        const p = P(co[k], co[k + 1])
        k += 2
        path.lineto(p[0], p[1])
      } else if (op === O.curveTo) {
        const c1 = P(co[k], co[k + 1])
        const c2 = P(co[k + 2], co[k + 3])
        const p = P(co[k + 4], co[k + 5])
        k += 6
        path.curveto(c1[0], c1[1], c2[0], c2[1], p[0], p[1])
      } else if (op === O.curveTo2) {
        const c2 = P(co[k], co[k + 1])
        const p = P(co[k + 2], co[k + 3])
        k += 4
        path.curvetov(c2[0], c2[1], p[0], p[1])
      } else if (op === O.curveTo3) {
        const c1 = P(co[k], co[k + 1])
        const p = P(co[k + 2], co[k + 3])
        k += 4
        path.curvetoy(c1[0], c1[1], p[0], p[1])
      } else if (op === O.closePath) {
        path.closepath()
      } else if (op === O.rectangle) {
        const x = co[k]
        const y = co[k + 1]
        const w = co[k + 2]
        const h = co[k + 3]
        k += 4
        path.rectto(f32(x), f32(y), f32(f32(x) + f32(w)), f32(f32(y) + f32(h)))
      }
    }
  }
  if (closeAtEnd) path.closepath()
  if (path.isEmpty) return null
  // Заливка й обведення в одному операторі (B): MuPDF малює двічі — спершу заливку, потім обведення, — і PyMuPDF зливає
  // їх у 'fs' за однаковими ланками (appendOrMerge). Тут одразу один малюнок: ланки ті самі.
  const t = trace(path, fill, (x, y) => apply32(m, x, y))
  if (!t.items.length || !t.rect) return null
  const g = geometry(t.items)
  const type: ShapeType = fill && stroke ? "fs" : fill ? "f" : "s"
  return {
    type,
    kind: g.kind,
    pts: g.pts,
    rect: t.rect,
    width: stroke ? f32(expansion32(m) * f32(gs.lw)) : 0,
    ink: fill ? gs.fill : gs.stroke,
    fillOpacity: fill ? gs.ca : null,
    closed: t.closePath,
  }
}

/** Обведення слідом за заливкою з тими самими ланками — один малюнок 'fs' (jm_append_merge PyMuPDF). */
function appendOrMerge(out: Drawing[], d: Drawing) {
  const prev = out.length ? out[out.length - 1] : null
  if (prev && d.type === "s" && prev.type === "f" && prev.kind === d.kind && samePts(prev.pts, d.pts)) {
    prev.type = "fs"
    prev.width = d.width
    return
  }
  out.push(d)
}

function samePts(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/* ───────────── те, що далі читає сканер: кеш контурів (vec.extract) і знаки шрифтів (fontvec.extract) ───────────── */

/** Сторінка кешу контурів: клас файлу, рамка й чорнило кожного малюнка (vec.extract). */
export type ShapesPage = { w: number; h: number; cls: Int32Array; box: Float32Array; ink: Float32Array; images: number; fonts: number }
export type FileShapes = {
  pages: ShapesPage[]
  classes: import("./shapes").ShapeClass[]
  meta: { producer: string; creator: string }
  /** Підписи класів файлу (page.Labeler.labels_for) — кеш на файл. */
  _lab?: unknown
  _hidden?: Record<number, number>
}

/** Малюнки сторінок → класи форм у межах файлу (vec.extract: тип, вид, точки відносно рамки, розміри). */
export function toFileShapes(file: PdfFile): FileShapes {
  const sd = new ShapeDict()
  const pages: ShapesPage[] = []
  for (const p of file.pages) {
    const n = p.drawings.length
    const cls = new Int32Array(n)
    const box = new Float32Array(n * 4)
    const ink = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const d = p.drawings[i]
      const r = d.rect
      const rel = new Float64Array(d.pts.length)
      for (let j = 0; j + 1 < d.pts.length; j += 2) {
        rel[j] = d.pts[j] - r[0]
        rel[j + 1] = d.pts[j + 1] - r[1]
      }
      cls[i] = sd.classify(d.type, d.kind, rel, r[2] - r[0], r[3] - r[1], d.width || 0)
      box[i * 4] = r[0]
      box[i * 4 + 1] = r[1]
      box[i * 4 + 2] = r[2]
      box[i * 4 + 3] = r[3]
      let k = d.ink
      if ((d.type === "f" || d.type === "fs") && d.fillOpacity !== null && d.fillOpacity < 0.05) k = 0.5
      ink[i] = k
    }
    pages.push({ w: p.w, h: p.h, cls, box, ink, images: p.images, fonts: p.fonts.length })
  }
  return { pages, classes: sd.classes, meta: file.meta }
}

/** Знак шрифтового PDF (fontvec.extract): ключ очертання, матриця, текст. */
export type FontGlyph = { key: string; m: Matrix; text: string; font: number }
/** Малюнок сторінки у шрифтовому PDF (fontvec.extract draw). */
export type FontDraw = { type: ShapeType; kind: string; pts: Float64Array; width: number; ink: number; closed: boolean }
export type FontPage = { w: number; h: number; glyphs: FontGlyph[]; draw: FontDraw[]; fonts: [string, string][]; spaced: number[]; wstart: number[] }
export type FontFile = { pages: FontPage[]; syms: Map<string, Sym>; meta: { producer: string; creator: string }; slug?: string }

/** Сторінки з текстом нотних шрифтів → вигляд fontvec.extract/load (разом з ознаками пробілів). */
export function toFontFile(file: PdfFile): FontFile {
  const pages: FontPage[] = file.pages.map((p) => ({
    w: p.w,
    h: p.h,
    glyphs: p.glyphs.map((g) => ({ key: g.key, m: g.m, text: g.text, font: g.font })),
    draw: p.drawings.map((d) => ({ type: d.type, kind: d.kind, pts: d.pts, width: d.width, ink: d.ink, closed: d.closed })),
    fonts: p.fonts,
    spaced: p.glyphs.map((g, i) => (g.spaced ? i : -1)).filter((i) => i >= 0),
    wstart: p.glyphs.map((g, i) => (g.wstart ? i : -1)).filter((i) => i >= 0),
  }))
  return { pages, syms: file.syms, meta: file.meta }
}

/** Рамка знака шрифту на сторінці: очертання в одиницях кегля, прикладене матрицею (fontvec.glyph_box). */
export function glyphBox(sym: Sym, m: Matrix): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const p = sym.pts
  for (let i = 0; i + 1 < p.length; i += 2) {
    const x = m[0] * p[i] + m[2] * p[i + 1] + m[4]
    const y = m[1] * p[i] + m[3] * p[i + 1] + m[5]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return [x0, y0, x1, y1]
}
