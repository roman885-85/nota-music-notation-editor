/**
 * Словники підписаних форм сканера — перенос tools/scan/labels.py (read, to_dict) і fontdict/fontpage (підписи
 * знаків шрифтів).
 *
 * Запис словника зберігає саму форму (вид і точки в тисячних pt), а не номер класу: «m:…» — нотний знак (m:head.b,
 * m:stem, m:clefG…), «t:х» — літера чи знак тексту, «x:…» — службове (рамки, лінійки, сміття верстки). Основа —
 * tools/scan/dict/corel.json (у репозиторії), виведені за рисунком підписи літер — corel-picture.json (поряд із кешем
 * Python; у програму їдуть стиснутими), знаки нотних шрифтів — dict/fonts.json (контури в одиницях кегля ×20).
 */
import { ShapeDict, TOL, type ShapeType } from "./shapes"

/** Запис словника підписів (labels.entry). */
export type LabelItem = {
  label: string
  type: ShapeType
  kind: string
  w: number
  h: number
  width?: number
  /** Точки відносно рамки, підряд x, y, у тисячних pt. */
  rel: number[]
  /** Лише у fonts.json: шрифт, у якому знак зустрічався. */
  font?: unknown
}

/** Підписані форми → ShapeDict із полем label у класах (labels.to_dict). */
export function toDict(items: LabelItem[], tol = TOL): ShapeDict {
  const sd = new ShapeDict(tol)
  for (const e of items) {
    const rel = new Float64Array(e.rel.length)
    for (let i = 0; i < e.rel.length; i++) rel[i] = Math.fround(e.rel[i] / 1000)
    sd.add(e.type, e.kind, rel, e.w, e.h, e.width ?? 0, 0, { label: e.label })
  }
  return sd
}

/** Словники, які потрібні сканеру: основа й виведені підписи видавничого набору, знаки нотних шрифтів. */
export type Dictionaries = {
  corel: LabelItem[]
  corelPicture: LabelItem[]
  fonts: LabelItem[]
}
