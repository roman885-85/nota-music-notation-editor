/**
 * Сторінка векторного набору → знаки з підписами й первинна геометрія — перенос tools/scan/page.py.
 *
 * Знак отримує підпис у три кроки: (1) точна форма зі словника підписів (dict.ts); (2) та сама форма в іншому
 * масштабі стану (сторінки A4 набрано крупніше: звірка після ділення на масштаб); (3) правило за самою формою для
 * того, що малюється щоразу заново, — прямокутники (штилі, тактові риски, додаткові лінійки, ребра), дуги ліг,
 * «вилки». Що не підійшло нікуди, лишається без підпису й потрапляє у звіт: за ним твір не пропускається.
 */
import { fmt, minBy, pyRound, pyRoundTo } from "./geom"
import { toDict, type LabelItem } from "./dict"
import type { FileShapes } from "./pdf-shapes"
import { Picture, type PictureFix } from "./rare"
import { contours, maxAbsDiffOf, relItems, ShapeDict, shoelace, type ShapeClass } from "./shapes"

export const STAFF_H = 17.17 // висота шматка стану в словнику (pt) — до неї зводиться масштаб
export const SPACE = 4.2025 // проміжок між лініями стану при масштабі 1 (pt)
export const LINE_T = 0.36 // товщина лінії стану

export type Extra = Record<string, unknown>

/** Знак на сторінці. */
export class G {
  lab: string | null
  x0: number
  y0: number
  x1: number
  y1: number
  ci: number
  i: number
  used: string | null = null
  extra: Extra | null
  size = 1.0
  constructor(lab: string | null, box: ArrayLike<number>, ci: number, i: number, extra: Extra | null = null) {
    this.lab = lab
    this.x0 = +box[0]
    this.y0 = +box[1]
    this.x1 = +box[2]
    this.y1 = +box[3]
    this.ci = ci
    this.i = i
    this.extra = extra
  }
  get w(): number {
    return this.x1 - this.x0
  }
  get h(): number {
    return this.y1 - this.y0
  }
  get cx(): number {
    return (this.x0 + this.x1) / 2
  }
  get cy(): number {
    return (this.y0 + this.y1) / 2
  }
  /** Як repr знака в Python — потрапляє в тексти зауважень. */
  toString(): string {
    return `${this.lab ?? "None"}(${fmt(this.x0, 1)},${fmt(this.y0, 1)} ${fmt(this.w, 1)}×${fmt(this.h, 1)})`
  }
}

/** Клас форми (або шматок складеного контуру) для правил. */
export type ShapeLike = { type: string; kind: string; rel: ArrayLike<number>; w: number; h: number; width: number }

function argminX(rel: ArrayLike<number>): number {
  let best = 0
  for (let i = 2; i < rel.length; i += 2) if (rel[i] < rel[best]) best = i
  return best
}
function argmaxX(rel: ArrayLike<number>): number {
  let best = 0
  for (let i = 2; i < rel.length; i += 2) if (rel[i] > rel[best]) best = i
  return best
}

/** Підпис за самою формою (без словника): ['r:v'|'r:h'|'r:box'|'r:para'|'arc'|'wedge'|'line', доп. відомості] або null. */
export function shapeRule(c: ShapeLike): [string, Extra | null] | null {
  const { kind, type: t, w, h } = c
  const rel = c.rel
  if (t === "f" && (kind === "lll" || kind === "llll" || kind === "r")) {
    let rect = true
    let xs: number[] = []
    let ys: number[] = []
    if (kind !== "r") {
      // початки відрізків — вершини; для трьох відрізків — ще й остання точка
      for (let s = 0; s < kind.length; s++) {
        xs.push(rel[s * 4])
        ys.push(rel[s * 4 + 1])
      }
      if (kind === "lll") {
        xs.push(rel[rel.length - 2])
        ys.push(rel[rel.length - 1])
      }
      rect = xs.every((x) => Math.min(Math.abs(x), Math.abs(x - w)) < 0.085) && ys.every((y) => Math.min(Math.abs(y), Math.abs(y - h)) < 0.085)
    }
    if (rect) {
      if (w <= 0.9 && h >= 2.2 * w) return ["r:v", null]
      if (h <= 0.9 && w >= 2.2 * h) return ["r:h", null]
      return ["r:box", null]
    }
    // паралелограм із вертикальними боками — ребро: нахил і товщина
    const left: number[][] = []
    const right: number[][] = []
    for (let k = 0; k < xs.length; k++) {
      if (Math.abs(xs[k]) < 0.02) left.push([xs[k], ys[k]])
      if (Math.abs(xs[k] - w) < 0.02) right.push([xs[k], ys[k]])
    }
    if (left.length === 2 && right.length === 2) {
      const tl = Math.abs(left[0][1] - left[1][1])
      const tr = Math.abs(right[0][1] - right[1][1])
      if (Math.abs(tl - tr) < 0.22 && Math.min(tl, tr) > 0.8) {
        const yl = Math.min(left[0][1], left[1][1])
        const yr = Math.min(right[0][1], right[1][1])
        return ["r:para", { t: tl, yl, yr }]
      }
    }
    return null
  }
  if (t === "s" && /^[cl]+$/.test(kind) && kind.includes("c") && kind.length <= 4) {
    return ["arc", { p0: [rel[0], rel[1]], p1: [rel[rel.length - 2], rel[rel.length - 1]], width: c.width }]
  }
  if (t === "s" && kind === "l") return ["line", { p0: [rel[0], rel[1]], p1: [rel[2], rel[3]], width: c.width }]
  if (t === "f" && kind === "cclllllcc") {
    // лінія зі скругленими кінцями: стояча, лежача або нахилена («вилка»)
    if (w <= 0.6 && h >= 2.2 * w) return ["r:v", { round: true }]
    if (h <= 0.6 && w >= 2.2 * h) return ["r:h", { round: true }]
    if (w > 3.5 * h || h > 6 * w) {
      const i0 = argminX(rel)
      const i1 = argmaxX(rel)
      return ["wedge", { slope: rel[i1 + 1] < rel[i0 + 1] ? -1 : 1 }] // −1: лінія піднімається зліва направо
    }
  }
  if (t === "f" && kind === "cclrcc" && h <= 0.9) return ["r:h", null]
  if (t === "f" && kind.includes("c") && h > 24 && w < 0.24 * h && kind.length >= 8) return ["x:brace", null] // половина акколади
  if (t === "f" && /^l+$/.test(kind) && kind.length >= 12 && ((w > 1.25 * h && h < 14) || (kind.length >= 30 && Math.max(w, h) > 8))) {
    // закрашена половина ліги: серп — тонкий многокутник; кінці — найлівіша й найправіша точки
    const area = shoelace(rel)
    if (area < 0.28 * w * h) {
      const i0 = argminX(rel)
      const i1 = argmaxX(rel)
      return ["arc", { filled: true, p0: [rel[i0], rel[i0 + 1]], p1: [rel[i1], rel[i1 + 1]] }]
    }
  }
  return null
}

export const NAV_SIGNS = new Set(["m:segno", "m:coda"]) // знаки з кількох шматків, які читаються цілком
/** З чого складається буквений акорд. */
export const CHORD_SIGNS = new Set([..."ABCDEFGHmajdisuo0123456789+-()".split("").map((ch) => "t:" + ch), "m:sharp", "m:flat"])

type Table = Map<string, ShapeClass[]>

/** Підписи класів файлу (кеш на файл): lab, extra, size (масштаб знака відносно набору), scale (масштаб набору). */
export type FileLabels = { lab: (string | null)[]; extra: (Extra | null)[]; size: number[]; scale: number }

/** Підписи класів файлу: словник + масштаб + правила. */
export class Labeler {
  readonly items: LabelItem[]
  readonly baseN: number
  readonly sd: ShapeDict
  readonly staff: ShapeClass[]
  readonly nsd: ShapeDict
  readonly music: Table
  readonly letters: Table
  readonly nmusic: Table
  readonly nletters: Table
  private pic: Picture | null = null
  private fixes: PictureFix[]

  /** fixes — поправки «підпису за рисунком» (tools/scan/dict/picture-fix.json), див. rare.Picture.setFixes. */
  constructor(base: LabelItem[], picture: LabelItem[] = [], fixes: PictureFix[] = []) {
    this.fixes = fixes
    this.items = base.concat(picture)
    this.baseN = base.length
    this.sd = toDict(this.items)
    this.staff = this.sd.classes.filter((c) => c.label === "m:staff")
    // ті самі форми, але за замкненими шматками без замикальних відрізків — для звірки частин складеного контуру
    this.nsd = new ShapeDict()
    for (const c of this.sd.classes) {
      if (c.type !== "f" || c.rel.length === 0) continue
      const subs = contours(c.kind, c.rel)
      if (!subs.length) continue
      const pts: number[] = []
      for (const s of subs) pts.push(...s.pts)
      let lx = Infinity
      let ly = Infinity
      let hx = -Infinity
      let hy = -Infinity
      for (let i = 0; i < pts.length; i += 2) {
        if (pts[i] < lx) lx = pts[i]
        if (pts[i] > hx) hx = pts[i]
        if (pts[i + 1] < ly) ly = pts[i + 1]
        if (pts[i + 1] > hy) hy = pts[i + 1]
      }
      const rel = new Float64Array(pts.length)
      for (let i = 0; i < pts.length; i += 2) {
        rel[i] = pts[i] - lx
        rel[i + 1] = pts[i + 1] - ly
      }
      this.nsd.add("f", subs.map((s) => s.kind).join(""), rel, hx - lx, hy - ly, 0, 0, { label: c.label })
    }
    ;[this.music, this.letters] = Labeler.index(this.sd.classes)
    ;[this.nmusic, this.nletters] = Labeler.index(this.nsd.classes)
  }

  private static index(classes: ShapeClass[]): [Table, Table] {
    const music: Table = new Map()
    const letters: Table = new Map()
    for (const c of classes) {
      const key = `${c.type}|${c.kind}`
      if (c.label && c.label.startsWith("m:") && c.h >= 0.8 && c.w >= 0.8) {
        const l = music.get(key)
        if (l) l.push(c)
        else music.set(key, [c])
      }
      if (c.label && c.label.startsWith("t:") && c.h >= 2.0 && c.w >= 1.0 && c.kind.length >= 5) {
        const norm = new Float64Array(c.rel.length)
        for (let i = 0; i < c.rel.length; i += 2) {
          norm[i] = Math.fround(c.rel[i] / Math.fround(c.w))
          norm[i + 1] = Math.fround(c.rel[i + 1] / Math.fround(c.h))
        }
        c.norm = norm
        const l = letters.get(key)
        if (l) l.push(c)
        else letters.set(key, [c])
      }
    }
    return [music, letters]
  }

  /** Літера в іншому кеглі чи стиснута по ширині: та сама форма після зведення до рамки. [підпис, стиснення] або null. */
  letter(c: ShapeLike, table: Table | null = null): [string, number] | null {
    if (c.rel.length === 0 || c.h < 2.0 || c.w < 1.0) return null
    const nr = new Float64Array(c.rel.length)
    for (let i = 0; i < c.rel.length; i += 2) {
      nr[i] = c.rel[i] / c.w
      nr[i + 1] = c.rel[i + 1] / c.h
    }
    const asp = c.w / c.h
    let best: [string, number, number] | null = null
    for (const r of (table ?? this.letters).get(`${c.type}|${c.kind}`) ?? []) {
      const ra = r.w / r.h
      if (!(0.72 < asp / ra && asp / ra < 1.38)) continue
      const d = maxAbsDiffOf(nr, r.norm!)
      if (d <= 0.045 && (best === null || d < best[1])) best = [r.label!, d, c.h / r.h]
    }
    return best ? [best[0], best[2]] : null
  }

  /** Масштаб набору у файлі: висота шматка стану / 17,17 (1.0 в обох книгах; 1,08 і 1,14 на сторінках A4). */
  fileScale(f: FileShapes): number | null {
    let best: [number, number] | null = null
    const ref = this.staff[0]
    for (const c of f.classes) {
      if (c.type === "f" && c.kind === "l".repeat(19) && c.n >= 3 && 0.9 < c.w / c.h && c.w / c.h < 1.1) {
        // п'ять ліній: перевіряємо нормованою формою
        if (c.rel.length !== ref.rel.length) continue
        let d = 0
        for (let i = 0; i < c.rel.length; i++) d = Math.max(d, Math.abs(c.rel[i] / c.h - ref.rel[i] / ref.h))
        if (d < 0.02 && (best === null || c.n > best[1])) best = [c.h / STAFF_H, c.n]
      }
    }
    return best ? best[0] : null
  }

  /** Та сама форма нотного знака в іншому масштабі (сторінки A4, дрібні ноти): [підпис, масштаб] або null. */
  scaled(c: ShapeLike, table: Table | null = null): [string, number] | null {
    if (c.rel.length === 0 || c.h < 0.8 || c.w < 0.8) return null
    let best: [string, number, number] | null = null
    for (const r of (table ?? this.music).get(`${c.type}|${c.kind}`) ?? []) {
      const s = c.h / r.h
      if (!(0.45 < s && s < 1.6) || Math.abs(c.w / r.w - s) > 0.05 * s) continue
      if (c.rel.length !== r.rel.length) continue
      let d = 0
      for (let i = 0; i < c.rel.length; i++) d = Math.max(d, Math.abs(c.rel[i] / s - r.rel[i]))
      if (d <= 0.27 && (best === null || d < best[2])) best = [r.label!, s, d]
    }
    return best ? [best[0], best[1]] : null
  }

  /** Підпис за рисунком (рідкий кегль, знак усередині складеного контуру): [підпис, масштаб до зразка] або null. */
  picture(c: ShapeLike, allowed: Set<string> | null = null): [string, number] | null {
    if (!this.pic) {
      this.pic = new Picture(this.sd.classes.slice(0, this.baseN)) // зразки — лише основний словник
      this.pic.setFixes(this.fixes)
    }
    const r = this.pic.label(c, allowed)
    return r ? [r[0], c.h / r[1]] : null
  }

  /**
   * Складений контур (кілька знаків в одному, як дріб буквеного акорду) → частини з підписами:
   * [підпис, dx, dy, w, h, розмір, доп.] або null. Частини йдуть у контурі підряд — так само, як знаки в словнику.
   */
  explode(c: ShapeLike): [string | null, number, number, number, number, number, Extra | null][] | null {
    const { kind } = c
    if (c.type !== "f" || kind.length < 8 || (c.w < 7 && c.h < 9)) return null
    const subs = contours(kind, c.rel)
    if (subs.length < 3) return null
    const out: [string | null, number, number, number, number, number, Extra | null][] = []
    let p = 0
    let known = 0
    while (p < subs.length) {
      let hit: [string | null, number, number, number, number, number, Extra | null, number] | null = null
      for (const k of [4, 3, 2, 1]) {
        if (p + k > subs.length) continue
        const part = subs.slice(p, p + k)
        const kk = part.map((x) => x.kind).join("")
        const pts: number[] = []
        for (const x of part) pts.push(...x.pts)
        let lx = Infinity
        let ly = Infinity
        let hx = -Infinity
        let hy = -Infinity
        for (let i = 0; i < pts.length; i += 2) {
          if (pts[i] < lx) lx = pts[i]
          if (pts[i] > hx) hx = pts[i]
          if (pts[i + 1] < ly) ly = pts[i + 1]
          if (pts[i + 1] > hy) hy = pts[i + 1]
        }
        const w = hx - lx
        const h = hy - ly
        const rel = new Float64Array(pts.length)
        for (let i = 0; i < pts.length; i += 2) {
          rel[i] = pts[i] - lx
          rel[i + 1] = pts[i + 1] - ly
        }
        const cc: ShapeLike = { type: "f", kind: kk, rel, w, h, width: 0 }
        const j = this.nsd.find("f", kk, rel, w, h)
        let lab: string | null = j !== null ? (this.nsd.classes[j].label ?? null) : null
        let size = 1.0
        if (lab === null) {
          const m = this.scaled(cc, this.nmusic)
          if (m) [lab, size] = m
        }
        if (lab === null) {
          const m = this.letter(cc, this.nletters)
          if (m) lab = m[0]
        }
        if (lab === null && k === 1) {
          const r = shapeRule(cc)
          if (r) lab = r[0]
        }
        if (lab === null && k <= 3 && kk.length >= 4) {
          const m = this.picture(cc, CHORD_SIGNS)
          if (m) {
            lab = m[0]
            size = lab.startsWith("m:") ? m[1] : 1.0
          }
        }
        if (lab !== null || k === 1) {
          const r = lab && (lab.startsWith("r:") || lab.startsWith("arc") || lab.startsWith("wedge") || lab.startsWith("line")) ? shapeRule(cc) : null
          hit = [lab, lx, ly, w, h, size, r ? r[1] : null, k]
          break
        }
      }
      if (!hit) break
      out.push([hit[0], hit[1], hit[2], hit[3], hit[4], hit[5], hit[6]])
      if (hit[0]) known++
      p += hit[7]
    }
    return known >= Math.max(2, 0.6 * out.length) ? out : null
  }

  /** Для класів файлу: підписи, доп. відомості, масштаб знака відносно набору файлу; масштаб набору. */
  labelsFor(f: FileShapes): FileLabels {
    if (f._lab) return f._lab as FileLabels
    let scale = this.fileScale(f) ?? 1.0
    if (Math.abs(scale - 1) < 0.01) scale = 1.0
    const lab: (string | null)[] = []
    const extra: (Extra | null)[] = []
    const size: number[] = []
    for (const c of f.classes) {
      const i = this.sd.find(c.type, c.kind, c.rel, c.w, c.h)
      let l: string | null = i !== null ? (this.sd.classes[i].label ?? null) : null
      let e: Extra | null = null
      let z = 1.0 / scale
      if (l === null || (scale !== 1.0 && l.startsWith("m:"))) {
        const m = this.scaled(c)
        // знак словника у «своєму» масштабі файлу важливіший за точний збіг із чужим розміром
        if (m && (l === null || Math.abs(m[1] / scale - 1) < 0.03)) {
          l = m[0]
          z = m[1] / scale
        }
      }
      if (l === null) {
        const r = shapeRule(c)
        if (r) {
          ;[l, e] = r
          z = 1.0
        } else {
          const m = this.letter(c)
          if (m) {
            l = m[0]
            e = { scaled: m[1] }
          }
        }
        // тонкі прямокутники в одиницях набору: шматок штиля — один проміжок стану, риска — весь стан
        const sp = SPACE * scale
        if (l === "r:v") {
          const u = c.h / sp
          if (0.955 <= u && u <= 1.03) l = "m:stem"
          else if (0.66 <= u && u <= 0.73) {
            l = "m:stem"
            z = (0.7 / scale) * scale
          } else if (4.02 <= u && u <= 4.12) l = "m:bar"
        } else if (l === "r:h") {
          const u = c.w / sp
          if (1.93 <= u && u <= 2.07 && c.h <= 0.5 * scale + 0.05) l = "m:ledger"
          else if (1.33 <= u && u <= 1.47 && c.h <= 0.4 * scale + 0.05) {
            l = "m:ledger"
            z = 0.7
          }
        }
        if (l === "m:stem" && 0.66 <= c.h / sp && c.h / sp <= 0.73) z = 0.7
      }
      if (l === null && c.type === "f" && c.kind.length >= 30 && 4 < c.w && c.w < 16 && 5 < c.h && c.h < 16) {
        // знак навігації (сеньо, «ліхтар») складається з кількох шматків: якщо їхній порядок у контурі інший, ніж у
        // словнику, форма не збігається, а розбір на частини робить із сеньо «крапку, невідоме, крапку» — і знак
        // пропадав без сліду. Тому спершу — цілком за рисунком (строгі пороги, весь словник).
        const m = this.picture(c)
        if (m && NAV_SIGNS.has(m[0])) {
          l = m[0]
          e = { picture: true }
          z = m[1] / scale
        }
      }
      if (l === null) {
        const parts = this.explode(c)
        if (parts) {
          l = "x:compound"
          e = { parts }
        }
      }
      if (l === null && c.kind.length >= 5 && c.type === "f") {
        const m = this.picture(c)
        if (m) {
          l = m[0]
          e = { picture: true }
          if (l.startsWith("m:")) z = m[1] / scale
        }
      }
      lab.push(l)
      extra.push(e)
      size.push(l && l.startsWith("m:") ? (z === 0.7 ? 0.7 : z) : 1.0)
    }
    // Літера, в якої в цьому ж файлі є менша «така сама» з тим самим підписом — нижча в 1,3 раза й більше і при цьому
    // вужча (заглавна вища за рядкову в 1,4–1,5 раза, ширша — в 1,2–1,45): кандидат у заглавні, якщо підписана
    // рядковою (див. text.Line). Сам підпис словника цього не вирішує.
    const letters: [number, ShapeClass][] = []
    f.classes.forEach((c, i) => {
      const L = lab[i]
      if (L && L.length === 3 && L.startsWith("t:") && /\p{L}/u.test(L[2]) && c.w > 0 && c.h > 0) letters.push([i, c])
    })
    for (const [i, c] of letters) {
      for (const [j, c2] of letters) {
        if (lab[j] !== lab[i] || c2.h <= 0 || c.h / c2.h < 1.3) continue
        const kw = c.w / c2.w
        const kh = c.h / c2.h
        if (1.15 <= kw && kw <= 1.15 * kh && (c2.n ?? 1) >= (c.n ?? 1)) {
          extra[i] = { ...(extra[i] ?? {}), bigger: pyRoundTo(kh, 2) }
          break
        }
      }
    }
    const out: FileLabels = { lab, extra, size, scale }
    f._lab = out
    return out
  }
}

type Mask = [number, number, number, number, number]

/**
 * Знаки сторінки (без точних повторів) і масштаб набору. У знака size — його масштаб відносно набору
 * (1 — звичайний, ~0,7 — дрібна нота).
 */
/**
 * Зафарбована нота одним контуром (голівка + штиль, один контур: 4–6 кривих, 2–4 лінії, 4–6 кривих): {head_end: 'top'|'bottom'} — біля
 * якого кінця голівка; інакше null. Еліпс голівки займає майже всю ширину контуру, штиль біля іншого кінця — вузька смужка.
 */
function noteHeadEnd(c: ShapeClass): Extra | null {
  if (c.type !== "f" || !/^c{4,6}l{2,4}c{4,6}$/.test(c.kind) || !(c.w >= 4.0 && c.w <= 10.0 && c.h >= 12.5 && c.h <= 20.0)) return null
  const top: number[] = []
  const bot: number[] = []
  for (let i = 0; i + 1 < c.rel.length; i += 2) {
    if (c.rel[i + 1] < 0.25 * c.h) top.push(c.rel[i])
    if (c.rel[i + 1] > 0.75 * c.h) bot.push(c.rel[i])
  }
  const ptp = (a: number[]) => (a.length ? Math.max(...a) - Math.min(...a) : 0.0)
  const st = ptp(top)
  const sb = ptp(bot)
  if (st >= 0.7 * c.w && sb <= 0.35 * c.w) return { head_end: "top" }
  if (sb >= 0.7 * c.w && st <= 0.35 * c.w) return { head_end: "bottom" }
  return null
}

export function loadPage(f: FileShapes, pno: number, labeler: Labeler): [G[], number] {
  const { lab, extra, size, scale } = labeler.labelsFor(f)
  const p = f.pages[pno]
  const out: G[] = []
  const seen = new Set<string>()
  const ink = p.ink
  const masks: Mask[] = []
  // біла заливка — латка: закриває все, що намальовано раніше за неї й лежить під нею
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] < 0.08) {
      const b0 = p.box[i * 4]
      const b1 = p.box[i * 4 + 1]
      const b2 = p.box[i * 4 + 2]
      const b3 = p.box[i * 4 + 3]
      if (b2 - b0 > 1.0 && b3 - b1 > 1.0) masks.push([i, b0, b1, b2, b3])
    }
  }
  let hidden = 0
  const dashParts: [number, number, number, number][] = []
  const n = p.cls.length
  for (let i = 0; i < n; i++) {
    const ci = p.cls[i]
    const b: [number, number, number, number] = [p.box[i * 4], p.box[i * 4 + 1], p.box[i * 4 + 2], p.box[i * 4 + 3]]
    if (ink[i] < 0.5) continue // сам білий чи прозорий знак не видно
    if (b[2] - b[0] < 0.3 && b[3] - b[1] < 0.3) continue // крапка менша за 0,3 pt: на папері її немає
    if (masks.length) {
      const cx = (b[0] + b[2]) / 2.0
      const cy = (b[1] + b[3]) / 2.0
      const over = masks.filter((m) => m[0] > i && m[1] - 0.2 <= cx && cx <= m[3] + 0.2 && m[2] - 0.2 <= cy && cy <= m[4] + 0.2)
      // Дуга під дрібними латками — пунктирна ліга: у векторному наборі пунктир намальовано суцільною дугою (двома
      // половинами) і білими квадратиками поверх. Довга суцільна ліга, що зачепила одну чужу латку, пунктиром не є.
      if (lab[ci] === "arc") {
        const small = masks.filter((m) => m[0] > i && Math.min(b[2], m[3]) - Math.max(b[0], m[1]) > 0.3 && Math.min(b[3], m[4]) - Math.max(b[1], m[2]) > 0.3 && m[3] - m[1] <= 6.5 && m[4] - m[2] <= 6.5)
        // середина під дрібною латкою — пунктир завжди; інакше — за частотою латок
        if (small.length && over.every((m) => m[3] - m[1] <= 6.5) && (over.length || (b[2] - b[0]) / small.length <= 10.0)) {
          dashParts.push([b[0], b[1], b[2], b[3]])
          continue
        }
      }
      // Лінія, що стирчить з-під латки, видна — вона лишається (вилка, продовжена з минулої системи)
      if (over.length && !(lab[ci] === "wedge" && over.every((m) => b[2] > m[3] + 1.5 || b[0] < m[1] - 1.5))) {
        hidden++
        continue
      }
    }
    const key = `${ci}|${pyRound(b[0] * 20)}|${pyRound(b[1] * 20)}`
    if (seen.has(key)) continue // один і той самий знак, виведений двічі
    seen.add(key)
    if (lab[ci] === "x:compound") {
      const parts = (extra[ci] as { parts: [string | null, number, number, number, number, number, Extra | null][] }).parts
      for (const [l2, dx, dy, w2, h2, z2, e2] of parts) {
        if (w2 < 0.3 && h2 < 0.3) continue
        // рамка в Python — float32 (numpy 2: рамка-рядок float32 + число Python лишається float32)
        const f = Math.fround
        const gx0 = f(b[0] + f(dx))
        const gy0 = f(b[1] + f(dy))
        const g = new G(l2, [gx0, gy0, f(gx0 + f(w2)), f(gy0 + f(h2))], ci, i, e2)
        g.size = l2 && l2.startsWith("m:") ? z2 : 1.0
        out.push(g)
      }
      continue
    }
    const g = new G(lab[ci], b, ci, i, extra[ci])
    g.size = size[ci]
    // Четвертна, намальована ОДНИМ контуром («голівка + штиль», 5×17 pt), яку словник знає як нотку метронома: біля якого кінця
    // голівка (найширша там: еліпс, біля іншого кінця — самий штиль) — за самим контуром (score.splitNoteGlyphs)
    if (g.extra === null && (g.lab ?? "").startsWith("x:metro.")) g.extra = noteHeadEnd(f.classes[ci])
    out.push(g)
  }
  // половини пунктирної дуги (і її повторні обведення) — одна дуга від краю до краю
  const groups: number[][] = []
  for (const bx of [...dashParts].sort((a, b2) => a[0] - b2[0] || a[1] - b2[1] || a[2] - b2[2] || a[3] - b2[3])) {
    let hit = false
    for (const gr of groups) {
      if (bx[0] - gr[2] <= 1.0 && bx[1] <= gr[3] + 1.0 && bx[3] >= gr[1] - 1.0) {
        gr[0] = Math.min(gr[0], bx[0])
        gr[1] = Math.min(gr[1], bx[1])
        gr[2] = Math.max(gr[2], bx[2])
        gr[3] = Math.max(gr[3], bx[3])
        hit = true
        break
      }
    }
    if (!hit) groups.push([...bx])
  }
  for (const gr of groups) {
    const g = new G("arc.dashed", gr, -1, -1, null)
    g.size = 1.0
    out.push(g)
  }
  ;(f._hidden ??= {})[pno] = hidden
  return [out, scale]
}

export { relItems, minBy }
