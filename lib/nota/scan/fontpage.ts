/**
 * Сторінка PDF, набраного нотними шрифтами, → знаки в тих самих позначеннях, що й у векторного набору (page.G) —
 * перенос tools/scan/fontpage.py (і fontdict.norm).
 *
 * Спільна частина сканера (стани, такти, голоси, слова) нічого не знає про те, звідки знак: із контуру видавничого
 * набору чи зі шрифту. Тут шрифтовий файл зводиться до того самого вигляду:
 * - знак шрифту впізнається за контуром (словник dict/fonts.json), літера тексту — за кодом із PDF;
 * - п'ять довгих ліній із рівним кроком — стан; стояча лінія через увесь стан — тактова риска (жирна поруч із тонкою —
 *   кінець чи початок репризи), інші стоячі лінії біля голівок — штилі; короткі лежачі біля стану — додаткові лінійки;
 * - закрашені многокутники — ребра, серпи — ліги.
 */
import { toDict, type LabelItem } from "./dict"
import { Counter, isAlpha, isDigits, pyRound, pyRoundTo } from "./geom"
import { stableSort } from "./layout"
import { G, LINE_T, shapeRule, SPACE, type Extra, type ShapeLike } from "./page"
import { glyphBox, type FontDraw, type FontFile, type Sym } from "./pdf-shapes"
import { contours, ShapeDict } from "./shapes"

/** Контур знака множиться на 20, щоб допуск ShapeDict був той самий, що й у векторного набору. */
const K = 20.0
const SURE = new Set(["m:head.b", "m:head.h", "m:head.w", "m:clefG", "m:clefF", "m:rest4", "m:rest8", "m:rest16", "m:flag8u", "m:flag8d", "m:flag16u", "m:flag16d", "m:sharp", "m:flat", "m:natural"])

/** Контур знака в одиницях кегля → форма словника: ×20, y вниз (як на сторінці), від лівого верхнього кута. */
export function normSym(sym: Sym): { kind: string; rel: Float64Array; w: number; h: number } {
  const n = sym.pts.length
  const rel = new Float64Array(n)
  let lx = Infinity
  let ly = Infinity
  let hx = -Infinity
  let hy = -Infinity
  for (let i = 0; i < n; i += 2) {
    const x = sym.pts[i] * K
    const y = -sym.pts[i + 1] * K
    rel[i] = x
    rel[i + 1] = y
    if (x < lx) lx = x
    if (x > hx) hx = x
    if (y < ly) ly = y
    if (y > hy) hy = y
  }
  for (let i = 0; i < n; i += 2) {
    rel[i] -= lx
    rel[i + 1] -= ly
  }
  return { kind: sym.kind, rel, w: hx - lx, h: hy - ly }
}

/** Підписи контурів шрифтів (нотні знаки): словник fonts.json і класи контурів файлу. */
export class FontLabeler {
  private sd: ShapeDict
  constructor(fonts: LabelItem[]) {
    this.sd = toDict(fonts)
  }
  /** Класи контурів файлу: ключ знака → [номер класу, підпис]. Надто дрібні контури класу не мають. */
  classify(f: FontFile): Map<string, [number, string | null]> {
    const cached = (f as { _cls?: Map<string, [number, string | null]> })._cls
    if (cached) return cached
    const local = new ShapeDict()
    const out = new Map<string, [number, string | null]>()
    for (const [key, sym] of f.syms) {
      const c = normSym(sym)
      if (c.w < 0.02 && c.h < 0.02) continue
      const ci = local.classify("g", c.kind, c.rel, c.w, c.h)
      const i = this.sd.find("g", c.kind, c.rel, c.w, c.h)
      out.set(key, [ci, i !== null ? (this.sd.classes[i].label ?? null) : null])
    }
    ;(f as { _cls?: Map<string, [number, string | null]> })._cls = out
    return out
  }
}

/** Відрізок: x0, y0, x1, y1, товщина, номер малюнка. */
type Seg = [number, number, number, number, number, number]
type CurveShape = { type: "curve"; kind: string; pts: Float64Array; width: number; ink: number; ends: [number[], number[]] }
type AnyShape = FontDraw | CurveShape

function bboxOf(pts: ArrayLike<number>): [number, number, number, number] | null {
  if (!pts.length) return null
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
  return [lx, ly, hx, hy]
}

/** Малюнки → відрізки й інші фігури. Тонкий закрашений прямокутник — теж відрізок. */
function segments(draw: FontDraw[]): [Seg[], [number, AnyShape][]] {
  const segs: Seg[] = []
  const shapes: [number, AnyShape][] = []
  for (let di = 0; di < draw.length; di++) {
    const d = draw[di]
    if (d.ink < 0.5) continue
    const pts = d.pts
    const k = d.kind
    if (d.type === "s" && (d.width || 0) < 0.3 && k.length >= 8 && pts.length) {
      // волосяне обведення закрашеної фігури (ліга: заливка й слідом той самий контур штрихом) — фігура вже є
      const b0 = bboxOf(pts)!
      let dup = false
      for (const j of [di - 1, di + 1]) {
        if (j < 0 || j >= draw.length) continue
        const o = draw[j]
        if (!(o.type === "f" || o.type === "fs") || o.ink < 0.5 || Math.abs(o.kind.length - k.length) > 2) continue
        const bj = bboxOf(o.pts)
        if (bj && Math.max(Math.abs(bj[0] - b0[0]), Math.abs(bj[1] - b0[1]), Math.abs(bj[2] - b0[2]), Math.abs(bj[3] - b0[3])) < 0.25) dup = true
      }
      if (dup) continue
    }
    if (d.type === "s" && /^l*$/.test(k)) {
      // ламана з багатьох коротких ланок, що йдуть підряд і не по прямій, — дуга (ліга), намальована відрізками
      if (k.length >= 6) {
        let joint = 0
        for (let s = 1; s < k.length; s++) joint = Math.max(joint, Math.abs(pts[s * 4] - pts[s * 4 - 2]), Math.abs(pts[s * 4 + 1] - pts[s * 4 - 1]))
        if (joint < 0.05) {
          const ax = pts[0]
          const ay = pts[1]
          const bx = pts[pts.length - 2]
          const by = pts[pts.length - 1]
          const cx = bx - ax
          const cy = by - ay
          const L = Math.hypot(cx, cy)
          if (L > 3.0) {
            let dev = 0
            for (let i = 0; i < pts.length; i += 2) dev = Math.max(dev, Math.abs((pts[i] - ax) * cy - (pts[i + 1] - ay) * cx) / L)
            if (dev > 0.35 && Math.abs(cx) > 2.0 * Math.abs(cy)) {
              shapes.push([di, { type: "curve", kind: k, pts, width: d.width, ink: d.ink, ends: ax <= bx ? [[ax, ay], [bx, by]] : [[bx, by], [ax, ay]] }])
              continue
            }
          }
        }
      }
      for (let j = 0; j < k.length; j++) segs.push([pts[j * 4], pts[j * 4 + 1], pts[j * 4 + 2], pts[j * 4 + 3], d.width || 0.3, di])
      continue
    }
    if ((d.type === "f" || d.type === "fs") && pts.length) {
      const [lx, ly, hx, hy] = bboxOf(pts)!
      const w = hx - lx
      const h = hy - ly
      let rect = k === "r"
      if (!rect && /^l*$/.test(k) && (k.length === 3 || k.length === 4 || k.length === 5)) {
        rect = true
        for (let i = 0; i < pts.length; i += 2) {
          if (!(Math.min(Math.abs(pts[i] - lx), Math.abs(pts[i] - hx)) < 0.06) || !(Math.min(Math.abs(pts[i + 1] - ly), Math.abs(pts[i + 1] - hy)) < 0.06)) {
            rect = false
            break
          }
        }
      }
      if (rect && Math.min(w, h) <= 1.0 && Math.max(w, h) >= 2.5 * Math.min(w, h)) {
        if (w >= h) segs.push([lx, ly + h / 2, hx, ly + h / 2, h, di])
        else segs.push([lx + w / 2, ly, lx + w / 2, hy, w, di])
        continue
      }
    }
    shapes.push([di, d])
  }
  return [segs, shapes]
}

/**
 * Лінія, набрана пачкою волосяних штрихів (у 0,06–0,12 pt, впритул один до одного), — одна лінія своєї товщини.
 * lines: (a0, pos, a1, товщина) — уздовж осі від a0 до a1 на позначці pos; повертає такі самі.
 */
function mergeHairlines(lines: [number, number, number, number][]): [number, number, number, number][] {
  const groups = new Map<string, [number, number, number, number][]>() // (pos, wd, a0, a1)
  for (const [a0, pos, a1, wd] of lines) {
    const key = `${pyRound(a0 * 4)}|${pyRound(a1 * 4)}`
    const l = groups.get(key)
    if (l) l.push([pos, wd, a0, a1])
    else groups.set(key, [[pos, wd, a0, a1]])
  }
  const runs: [number, number, number, number][][] = []
  for (const ls0 of groups.values()) {
    const ls = stableSort(ls0, (t) => t[0], (t) => t[1], (t) => t[2], (t) => t[3])
    let run = [ls[0]]
    for (const it of ls.slice(1)) {
      const last = run[run.length - 1]
      if (it[0] - last[0] <= 0.22 + (last[1] + it[1]) / 2) run.push(it)
      else {
        runs.push(run)
        run = [it]
      }
    }
    runs.push(run)
  }
  return runs.map((run) => {
    const lo = run[0][0] - run[0][1] / 2
    const hi = run[run.length - 1][0] + run[run.length - 1][1] / 2
    return [Math.min(...run.map((r) => r[2])), (lo + hi) / 2, Math.max(...run.map((r) => r[3])), hi - lo]
  })
}

type StaveRaw = [number, number, number[], number]

/** Лежачі лінії → стани: п'ять ліній однієї довжини з рівним кроком. Повертає [стани (x0, x1, [y…], товщина), решта]. */
/**
 * Лежачі лінії → стани: п'ять ліній однієї довжини з рівним кроком. Стан біля краю аркуша (сторінка обрізає нижню чи верхню лінію:
 * «Як пливуть хмари-p2», остання система сягає краю й далі) видно чотирма лініями — п'ята за краєм: чотири лінії з рівним кроком,
 * у яких бракуюча лежить на краї аркуша чи за ним (ближче 0,8 pt), — стан із добудованою п'ятою лінією.
 */
function findStavesRaw(hs: Seg[], pageH?: number): [StaveRaw[], Seg[]] {
  const groups = new Map<string, Seg[]>()
  for (const s of hs) {
    if (s[2] - s[0] < 70) continue
    const key = `${pyRound(s[0] / 2.0)}|${pyRound(s[2] / 2.0)}`
    const l = groups.get(key)
    if (l) l.push(s)
    else groups.set(key, [s])
  }
  const staves: StaveRaw[] = []
  const used = new Set<Seg>()
  for (const ls0 of groups.values()) {
    const ls = stableSort(ls0, (s) => s[1])
    let i = 0
    while (i + 4 < ls.length) {
      const five = ls.slice(i, i + 5)
      const ys = five.map((s) => s[1])
      const gaps = [ys[1] - ys[0], ys[2] - ys[1], ys[3] - ys[2], ys[4] - ys[3]]
      const g = (gaps[0] + gaps[1] + gaps[2] + gaps[3]) / 4.0
      if (2.5 <= g && g <= 14 && Math.max(...gaps) - Math.min(...gaps) < 0.06 * g + 0.05) {
        staves.push([Math.min(...five.map((s) => s[0])), Math.max(...five.map((s) => s[2])), ys, ls[i][4]])
        for (const s of five) used.add(s)
        i += 5
      } else i += 1
    }
    if (pageH) {
      const rem = ls.filter((s) => !used.has(s))
      let j = 0
      while (j + 3 < rem.length) {
        const four = rem.slice(j, j + 4)
        const ys = four.map((s) => s[1])
        const gaps = [ys[1] - ys[0], ys[2] - ys[1], ys[3] - ys[2]]
        const g = (gaps[0] + gaps[1] + gaps[2]) / 3.0
        if (2.5 <= g && g <= 14 && Math.max(...gaps) - Math.min(...gaps) < 0.06 * g + 0.05) {
          let ys5: number[]
          if (ys[3] + g >= pageH - 0.8) ys5 = [...ys, ys[3] + g]
          else if (ys[0] - g <= 0.8) ys5 = [ys[0] - g, ...ys]
          else {
            j += 1
            continue
          }
          staves.push([Math.min(...four.map((s) => s[0])), Math.max(...four.map((s) => s[2])), ys5, rem[j][4]])
          for (const s of four) used.add(s)
          j += 4
        } else j += 1
      }
    }
  }
  return [staves, hs.filter((s) => !used.has(s))]
}

let cp1251: TextDecoder | null = null

/** Кирилиця, записана кодами cp1251 без таблиці (у PDF видно як «Ãîñïîäü»): повернути функцію виправлення. */
function fixEncoding(chars: Counter<string>): (c: string) => string {
  let letters = 0
  let hi = 0
  for (const [c, n] of chars.entries()) {
    if ([...c].length === 1 && isAlpha(c)) {
      letters += n
      const code = c.codePointAt(0)!
      if (0xc0 <= code && code <= 0xff) hi += n
    }
  }
  if (!letters) return (c) => c
  if (hi >= 0.5 * letters) {
    return (c) => {
      const code = c.codePointAt(0)
      if ([...c].length === 1 && code !== undefined && 0x80 <= code && code <= 0xff) {
        try {
          cp1251 ??= new TextDecoder("windows-1251", { fatal: true })
          return cp1251.decode(Uint8Array.of(code))
        } catch {
          return c
        }
      }
      return c
    }
  }
  return (c) => c
}

/** Python str.strip(): пробільні знаки з обох кінців (разом із нерозривним пробілом). */
function pyStrip(s: string): string {
  return s.replace(/^[\s \u001c-\u001f\u0085]+|[\s \u001c-\u001f\u0085]+$/gu, "")
}

/** Знаки сторінки й масштаб набору (відношення кроку ліній стану до кроку векторного видання). */
export function loadFontPage(f: FontFile, pno: number, fl: FontLabeler): [G[], number] {
  const p = f.pages[pno]
  const fonts = p.fonts.map((x) => x[0])
  const local = fl.classify(f)
  const [segs, shapes0] = segments(p.draw)
  let shapes = shapes0
  const hsRaw = segs.filter((s) => Math.abs(s[3] - s[1]) < 0.08 && Math.abs(s[2] - s[0]) > 0.5)
  const hs: Seg[] = mergeHairlines(hsRaw.map((s) => [Math.min(s[0], s[2]), s[1], Math.max(s[0], s[2]), s[4]])).map(([a0, y, a1, wd]) => [a0, y, a1, y, wd, 0])
  const vsRaw = segs.filter((s) => Math.abs(s[2] - s[0]) < 0.08 && Math.abs(s[3] - s[1]) > 0.5)
  const vs: Seg[] = mergeHairlines(vsRaw.map((s) => [Math.min(s[1], s[3]), s[0], Math.max(s[1], s[3]), s[4]])).map(([a0, x, a1, wd]) => [x, a0, x, a1, wd, 0])
  const diagRaw = segs.filter((s) => Math.abs(s[3] - s[1]) >= 0.08 && Math.abs(s[2] - s[0]) >= 0.08)
  // нахилене ребро, набране пачкою волосяних штрихів: однакові нахилені відрізки впритул один під одним
  const dg = new Map<string, [number, number, number, number, number][]>() // (ya, yb, xa, xb, товщина)
  for (const s of diagRaw) {
    let a: [number, number] = [s[0], s[1]]
    let b: [number, number] = [s[2], s[3]]
    if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b] = [b, a]
    const key = `${pyRound(a[0] * 4)}|${pyRound(b[0] * 4)}|${pyRound((b[1] - a[1]) * 4)}`
    const l = dg.get(key)
    if (l) l.push([a[1], b[1], a[0], b[0], s[4]])
    else dg.set(key, [[a[1], b[1], a[0], b[0], s[4]]])
  }
  const diag: Seg[] = []
  const paras: [number, number, number, number, number][] = []
  for (const ls0 of dg.values()) {
    const ls = stableSort(ls0, (t) => t[0], (t) => t[1], (t) => t[2], (t) => t[3], (t) => t[4])
    let run = [ls[0]]
    const close = (run: [number, number, number, number, number][]) => {
      const t = run[run.length - 1][0] - run[0][0] + run[0][4]
      // Пачка волосяних штрихів, тонша за 0,9 pt, — не ребро, а лінія «вилки», проведена в кілька штрихів
      if (run.length >= 3 && t < 0.9) {
        const mid = run[Math.floor(run.length / 2)]
        diag.push([mid[2], mid[0], mid[3], mid[1], t, 0])
      } else if (run.length >= 3) paras.push([run[0][2], run[0][3], run[0][0] - run[0][4] / 2, run[0][1] - run[0][4] / 2, t])
      else for (const r of run) diag.push([r[2], r[0], r[3], r[1], r[4], 0])
    }
    for (const it of ls.slice(1)) {
      if (it[0] - run[run.length - 1][0] <= 0.22 + it[4]) run.push(it)
      else {
        close(run)
        run = [it]
      }
    }
    close(run)
  }
  const [staves, hrest] = findStavesRaw(hs, p.h)
  if (!staves.length) return [[], 1.0]
  const sps = staves.map((st) => (st[2][4] - st[2][0]) / 4.0).sort((a, b) => a - b)
  const sp = sps[Math.floor(sps.length / 2)]
  const scale = sp / SPACE
  let out: G[] = []
  let n = 0
  const add = (lab: string | null, box: ArrayLike<number>, ci = -1, extra: Extra | null = null, size = 1.0): G => {
    const g = new G(lab, box, ci, n, extra)
    g.size = size
    n += 1
    out.push(g)
    return g
  }
  // стан: x0, x1, верхня лінія, нижня лінія, свій проміжок
  const S: [number, number, number, number, number][] = []
  for (const [x0, x1, ys] of staves) {
    const sOwn = (ys[4] - ys[0]) / 4.0
    add("m:staff", [x0, ys[0] - (LINE_T * scale) / 2, x1, ys[4] + (LINE_T * scale) / 2], -1, null, sOwn / SPACE / scale)
    S.push([x0, x1, ys[0], ys[4], sOwn])
  }
  // знаки шрифтів
  // Нотний шрифт — за складом: у ньому помітна частка безсумнівних нотних знаків (голівки, ключі, паузи, прапорці).
  // Імені вірити не можна: нотний шрифт буває записаний як «Times-Italic», а крапка й кома є в будь-якому.
  const musicNum = new Set<number>()
  const perFont = new Map<number, Counter<string>>()
  const sure = new Counter<number>()
  const total = new Counter<number>()
  const spaced = new Set(p.spaced)
  const wstart = new Set(p.wstart)
  type Inst = { key: string; font: number; m: [number, number, number, number, number, number]; txt: string; ci: number | null; lab: string | null; sp: [boolean, boolean] }
  const inst: Inst[] = []
  p.glyphs.forEach((gl, gi) => {
    const cl = local.get(gl.key)
    const ci = cl ? cl[0] : null
    const lab = cl ? cl[1] : null
    total.add(gl.font)
    if (lab !== null && SURE.has(lab)) sure.add(gl.font)
    let pf = perFont.get(gl.font)
    if (!pf) {
      pf = new Counter<string>()
      perFont.set(gl.font, pf)
    }
    pf.add(gl.text)
    inst.push({ key: gl.key, font: gl.font, m: gl.m, txt: gl.text, ci, lab, sp: [spaced.has(gi), wstart.has(gi)] })
  })
  for (const [num, cnt] of total.entries()) if (sure.get(num) >= 3 && sure.get(num) >= 0.25 * cnt) musicNum.add(num)
  const fixers = new Map<number, (c: string) => string>()
  for (const [num, cnt] of perFont) fixers.set(num, fixEncoding(cnt))
  const seen = new Set<string>()
  const heads: G[] = []
  const fontName = (num: number) => (num >= 1 && num <= fonts.length ? fonts[num - 1] : "?")
  for (const it of inst) {
    const sym = f.syms.get(it.key)
    if (!sym) continue
    const box = glyphBox(sym, it.m)
    const k2 = `${it.ci}|${pyRound(box[0] * 10)}|${pyRound(box[1] * 10)}`
    if (seen.has(k2)) continue // знак, виведений двічі
    seen.add(k2)
    let lab = it.lab
    let size = 1.0
    const isMusic = musicNum.has(it.font)
    if (!isMusic && lab !== null && lab.startsWith("t:")) {
      // підпис тексту зі словника лишається
    } else if (!isMusic) lab = null
    if (isMusic) {
      size = Math.abs(it.m[0]) / (4.0 * sp) // кегль нотного шрифту = висота стану
      if (Math.abs(size - 1) < 0.06) size = 1.0
      let g: G
      if (lab === null) g = add(null, box, it.ci !== null ? it.ci : -1, { font: fontName(it.font), text: it.txt }, size)
      else g = add(lab, box, it.ci ?? -1, null, lab.startsWith("m:") ? size : 1.0)
      if (lab === "m:head.b" || lab === "m:head.h" || lab === "m:head.w") heads.push(g)
    } else {
      const ch = pyStrip(fixers.get(it.font)!(it.txt))
      if (!ch) continue
      // У літери PDF відомі шрифт, кегль і базова лінія: слова різних шрифтів, набрані впритул, — різні написи;
      // рядки шапки збираються за базовою лінією, а не за нижніми краями літер.
      const ex: Extra = { font: fontName(it.font), by: it.m[5], fs: pyRoundTo(Math.abs(it.m[3]) || Math.abs(it.m[0]), 2) }
      if (it.sp[0]) ex.sp = true // перед літерою в тексті PDF — пробіл: межа слова, хоч який вузький просвіт
      if (it.sp[1]) ex.ws = true // з літери починається слово за розбором тексту (пробіл зсувом, без знака пробілу)
      add("t:" + ch, box, it.ci !== null ? it.ci : -1, ex, 1.0)
    }
  }
  // номери тактів: дрібні цифри над початком системи — у ноти не йдуть
  const isT = (g: G) => !!g.lab && g.lab.startsWith("t:")
  for (const st of S) {
    const nums = stableSort(
      out.filter((g) => isT(g) && isDigits(g.lab!.slice(2)) && st[2] - 7 * st[4] < g.cy && g.cy < st[2] - 0.2 * st[4] && st[0] - 3 * st[4] <= g.x0 && g.x0 <= st[0] + 4.5 * st[4] && g.h < 1.7 * st[4]),
      (g) => g.x0,
    )
    // «1. Куплет…» — номер куплета: за цифрою крапка чи літера того самого кегля. Буквений акорд слідом («16 G7»)
    // набрано крупніше за цифри — це номер такту
    if (nums.length && !out.some((g2) => isT(g2) && !isDigits(g2.lab!.slice(2)) && Math.abs(g2.cy - nums[0].cy) < 0.6 * st[4] && 0 <= g2.x0 - nums[nums.length - 1].x1 && g2.x0 - nums[nums.length - 1].x1 < 1.2 * st[4] && !(isAlpha(g2.lab!.slice(2)) && nums[nums.length - 1].h < 0.85 * g2.h))) {
      for (const g of nums) g.used = "measure-number"
    }
  }
  // стоячі лінії: риски й штилі
  const thin = vs.map((v) => v[4]).sort((a, b) => a - b)
  const tw = thin.length ? thin[Math.floor(thin.length / 2)] : 0.5
  let bars: [number, number, number, number, boolean][] = []
  const restV: [number, number, number, number][] = []
  for (const [x, y0, , y1, wd] of vs) {
    // риска йде рівно від верхньої лінії стану до нижньої (свого чи нижнього стану системи); штиль акорду може
    // пройти весь стан наскрізь, але почнеться й скінчиться не на лініях, а біля голівок
    const tops = S.some((st) => st[0] - 1.5 <= x && x <= st[1] + 1.5 && Math.abs(y0 - st[2]) <= 0.35 * st[4])
    const bots = S.some((st) => st[0] - 1.5 <= x && x <= st[1] + 1.5 && Math.abs(y1 - st[3]) <= 0.35 * st[4])
    const atHead = heads.some((h) => h.x0 - 0.35 * sp <= x && x <= h.x1 + 0.35 * sp && (Math.abs(h.cy - y0) <= 0.3 * sp || Math.abs(h.cy - y1) <= 0.3 * sp))
    if (tops && bots && !atHead) bars.push([x, y0, y1, wd, wd >= 1.8 * tw])
    else restV.push([x, y0, y1, wd])
  }
  bars = stableSort(bars, (b) => b[0])
  const done = new Set<number>()
  bars.forEach((b, i) => {
    if (done.has(i)) return
    if (b[4]) {
      // жирна поруч із тонкою: тонка зліва — кінець (реприза чи кінець п'єси), справа — початок репризи
      let best: [number, (typeof bars)[number]] | null = null
      bars.forEach((t, j) => {
        if (j !== i && !done.has(j) && !t[4] && b[3] / 2 + 0.3 < Math.abs(t[0] - b[0]) && Math.abs(t[0] - b[0]) <= 1.6 * sp && Math.abs(t[1] - b[1]) < 1.0 && Math.abs(t[2] - b[2]) < 1.0) {
          if (best === null || Math.abs(t[0] - b[0]) < Math.abs(best[1][0] - b[0])) best = [j, t]
        }
      })
      if (best !== null) {
        const [j, t] = best as [number, (typeof bars)[number]]
        done.add(j)
        if (t[0] < b[0]) add("m:bar.lh", [t[0] - t[3] / 2, b[1], b[0] + b[3] / 2, b[2]])
        else add("m:bar.hl", [b[0] - b[3] / 2, b[1], t[0] + t[3] / 2, b[2]])
        return
      }
    }
    add("m:bar", [b[0] - b[3] / 2, b[1], b[0] + b[3] / 2, b[2]])
  })
  // знак репризи: дві крапки одна над одною в проміжках біля середньої лінії стану, поруч із рискою й не при ноті —
  // один знак (як у векторному наборі). Крапки біля нот терції стоять так само, але одразу за своїми голівками.
  const dots = out.filter((g) => g.lab === "m:dot")
  const gone = new Set<G>()
  const barx = out.filter((g) => g.lab === "m:bar" || g.lab === "m:bar.lh" || g.lab === "m:bar.hl")
  const atNote = (g: G) => heads.some((h) => Math.abs(h.cy - g.cy) < 0.6 * sp && -0.2 * sp < g.x0 - h.x1 && g.x0 - h.x1 < 1.7 * sp)
  for (const a of dots) {
    if (gone.has(a) || atNote(a)) continue
    for (const b of dots) {
      if (b === a || gone.has(b) || atNote(b) || Math.abs(a.cx - b.cx) > 0.12 * sp || !(0.8 * sp <= b.cy - a.cy && b.cy - a.cy <= 1.2 * sp)) continue
      let st = S[0]
      for (const s of S) if (Math.abs((s[2] + s[3]) / 2 - (a.cy + b.cy) / 2) < Math.abs((st[2] + st[3]) / 2 - (a.cy + b.cy) / 2)) st = s
      if (Math.abs((a.cy + b.cy) / 2 - (st[2] + st[3]) / 2) < 0.2 * st[4] && barx.some((v) => Math.min(Math.abs(a.x0 - v.x1), Math.abs(v.x0 - a.x1)) < 1.6 * sp && v.y0 <= a.cy && a.cy <= v.y1)) {
        gone.add(a)
        gone.add(b)
        add("m:repdots", [Math.min(a.x0, b.x0), a.y0, Math.max(a.x1, b.x1), b.y1])
        break
      }
    }
  }
  out = out.filter((g) => !gone.has(g))
  for (const [x, y0, y1, wd] of restV) {
    // штиль — біля голівки: один його кінець лежить на висоті голівки, сам він біля її краю
    const hit = heads.filter((h) => h.x0 - 0.35 * sp <= x && x <= h.x1 + 0.35 * sp && y0 - 0.6 * sp <= h.cy && h.cy <= y1 + 0.6 * sp)
    if (hit.length && y1 - y0 >= 1.2 * sp) add("m:stem", [x - wd / 2, y0, x + wd / 2, y1], -1, null, Math.min(...hit.map((h) => h.size)))
    else add("r:v", [x - wd / 2, y0, x + wd / 2, y1])
  }
  // дуга, набрана пачкою ламаних (кожна — волосяний штрих): штрихи зі спільними кінцями — одна ліга
  const arcBoxes: [number, number, number, number][] = []
  const curves = shapes.filter(([, d]) => d.type === "curve").map(([, d]) => d as CurveShape)
  shapes = shapes.filter(([, d]) => d.type !== "curve")
  const takenC = new Set<number>()
  curves.forEach((c, i) => {
    if (takenC.has(i)) return
    const grp = [c]
    takenC.add(i)
    for (let j = i + 1; j < curves.length; j++) {
      const o = curves[j]
      if (!takenC.has(j) && Math.abs(o.ends[0][0] - c.ends[0][0]) < 1.2 && Math.abs(o.ends[1][0] - c.ends[1][0]) < 1.2 && Math.abs(o.ends[0][1] - c.ends[0][1]) < 1.5 && Math.abs(o.ends[1][1] - c.ends[1][1]) < 1.5) {
        grp.push(o)
        takenC.add(j)
      }
    }
    let lx = Infinity
    let ly = Infinity
    let hx = -Infinity
    let hy = -Infinity
    for (const q of grp) {
      const b = bboxOf(q.pts)!
      lx = Math.min(lx, b[0])
      ly = Math.min(ly, b[1])
      hx = Math.max(hx, b[2])
      hy = Math.max(hy, b[3])
    }
    const mean = (k: 0 | 1, ax: 0 | 1) => grp.reduce((s, q) => s + q.ends[k][ax], 0) / grp.length
    add("arc", [lx, ly, hx, hy], -1, { filled: true, p0: [mean(0, 0) - lx, mean(0, 1) - ly], p1: [mean(1, 0) - lx, mean(1, 1) - ly] })
    arcBoxes.push([lx - 1.5, ly - 1.5, hx + 1.5, hy + 1.5])
  })
  // уривок волосяного штриха біля кінчика ліги: короткий, тонший за 0,2 pt, усередині рамки дуги
  const arcTip = (x0: number, y0: number, x1: number, y1: number, wd: number) =>
    wd < 0.2 && Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) < 1.2 * sp && arcBoxes.some((b) => b[0] <= (x0 + x1) / 2 && (x0 + x1) / 2 <= b[2] && b[1] <= (y0 + y1) / 2 && (y0 + y1) / 2 <= b[3])
  // лежачі: додаткові лінійки й інші лінії
  for (const [x0, y, x1, , wd] of hrest) {
    if (arcTip(x0, y, x1, y, wd)) continue
    let st = S[0]
    let bk = Infinity
    for (const s of S) {
      const k = Math.max(s[2] - y, y - s[3], 0)
      if (k < bk) {
        bk = k
        st = s
      }
    }
    const u = (y - st[2]) / st[4]
    const outside = y < st[2] - 0.5 * st[4] || y > st[3] + 0.5 * st[4]
    if (outside && 1.2 * st[4] <= x1 - x0 && x1 - x0 <= 3.6 * st[4] && Math.abs(u - pyRound(u)) < 0.16 && Math.max(st[2] - y, y - st[3]) < 6.5 * st[4]) add("m:ledger", [x0, y - wd / 2, x1, y + wd / 2], -1, null, 1.0)
    else if (wd >= 0.3 * sp) add("r:box", [x0, y - wd / 2, x1, y + wd / 2]) // товста лежача — ребро
    else add("r:h", [x0, y - wd / 2, x1, y + wd / 2])
  }
  for (const [xa, xb, ya, yb, t] of paras) {
    const top = Math.min(ya, yb)
    add("r:para", [xa, top, xb, Math.max(ya, yb) + t], -1, { t, yl: ya - top, yr: yb - top })
  }
  for (const [x0, y0, x1, y1, wd] of diag) {
    if (arcTip(x0, y0, x1, y1, wd)) continue
    const lox = Math.min(x0, x1)
    const loy = Math.min(y0, y1)
    const w = Math.abs(x1 - x0)
    const h = Math.abs(y1 - y0)
    if (w > 3.5 * h && w > 2 * sp) {
      // нахилена лінія: половина «вилки» (−1 — піднімається зліва направо)
      const leftY = x0 < x1 ? y0 : y1
      const rightY = x0 < x1 ? y1 : y0
      add("wedge", [lox, loy, lox + w, loy + h], -1, { slope: rightY < leftY ? -1 : 1 })
    } else add("line", [lox, loy, lox + w, loy + h], -1, { p0: [x0 - lox, y0 - loy], p1: [x1 - lox, y1 - loy], width: wd })
  }
  // фігури: ребра, ліги, інше
  const left = Math.min(...S.map((st) => st[0]))
  for (const [, d0] of shapes) {
    const d = d0 as FontDraw
    const pts = d.pts
    if (!pts.length) continue
    const [lx, ly, hx, hy] = bboxOf(pts)!
    const w = hx - lx
    const h = hy - ly
    if (w < 0.3 && h < 0.3) continue
    const rel = new Float64Array(pts.length)
    for (let i = 0; i < pts.length; i += 2) {
      rel[i] = pts[i] - lx
      rel[i + 1] = pts[i + 1] - ly
    }
    const c: ShapeLike = { type: d.type === "f" || d.type === "fs" ? "f" : "s", kind: d.kind, rel, w, h, width: d.width }
    const r = shapeRule(c)
    let lab: string | null = r ? r[0] : null
    let ex: Extra | null = r ? r[1] : null
    const onlyLines = /^l*$/.test(d.kind)
    if ((lab === null || lab === "arc") && c.type === "f" && onlyLines && d.kind.length >= 12 && w > 2 * sp) {
      // пунктирна ліга: ланцюжок дрібних штрихів уздовж дуги (ліга лише для частини куплетів)
      const subs = contours(d.kind, rel)
      if (subs.length >= 3 && subs.every((q) => {
        const b = bboxOf(q.pts)!
        return b[2] - b[0] < 2.2 * sp && b[3] - b[1] < 1.2 * sp
      })) {
        lab = "arc.dashed"
        ex = null
      }
    }
    // акколада рояля: висока вузька фігура з кривих (цілком чи двома половинами — їх правило дуг приймало за ліги)
    if ((lab === null || lab === "arc") && c.type === "f" && (d.kind.includes("c") || d.kind.length >= 20) && w < 3.2 * sp && (h > 8 * sp || (h > 5.5 * sp && h > 4 * w) || (h > 4.5 * sp && h > 2.8 * w && hx < left + 2 * sp))) {
      lab = "x:brace"
      ex = null
    }
    if (lab === null && c.type === "f" && d.kind.includes("c") && w > 0.8 * sp && (h < 0.45 * w || h < 2.2 * sp)) {
      // серп ліги: закрашена фігура з двох кривих; кінці — найлівіша й найправіша точки
      let i0 = 0
      let i1 = 0
      for (let i = 2; i < pts.length; i += 2) {
        if (pts[i] < pts[i0]) i0 = i
        if (pts[i] > pts[i1]) i1 = i
      }
      lab = "arc"
      ex = { filled: true, p0: [pts[i0] - lx, pts[i0 + 1] - ly], p1: [pts[i1] - lx, pts[i1 + 1] - ly] }
    }
    add(lab, [lx, ly, hx, hy], -1, ex)
  }
  // Крапка чи кома, надрукована поверх літери того самого рядка (забутий знак набірника під літерою): у друці її не
  // видно, знаком тексту вона не вважається.
  const letters = out.filter((g) => isT(g) && isAlpha(g.lab!.slice(2)) && g.extra && "by" in g.extra)
  for (const g of out) {
    if ((g.lab === "t:." || g.lab === "t:,") && g.extra && "by" in g.extra && !g.used) {
      if (letters.some((h) => Math.abs((h.extra!.by as number) - (g.extra!.by as number)) < 0.4 && Math.abs((h.extra!.fs as number) - (g.extra!.fs as number)) < 0.3 && h.x0 - 0.1 <= g.x0 && g.x1 <= h.x1 + 0.1)) g.used = "overprint"
    }
  }
  return [out, scale]
}
