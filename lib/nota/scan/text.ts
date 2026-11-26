/**
 * Текст сторінки: літери-контури → рядки → слова (склади) — перенос tools/scan/text.py.
 *
 * Літера у векторному наборі — теж контур; один і той самий контур — одна й та сама літера. Тут лише геометрія:
 * рядок — знаки зі спільною базовою лінією, слово — знаки без пробілу між ними. Самі літери підставляються зі
 * словника підписів («t:х»); знак без підпису лишається «?» і не пропускає твір крізь ворота.
 */
import { median } from "./geom"
import type { Staff } from "./layout"
import type { G } from "./page"
import { isUpper, sorted } from "./py"

/** Рядкові без виносних: їхній зріст — зріст рядкової літери рядка. */
export const PLAIN_LOW = new Set([..."авгежзиклмнопстхчшъыьэюяacemnorsuvwxz"])
/** Рядкові, в яких заголовна — той самий контур, лише більший. */
export const SAME_SHAPE = new Set([..."вгжзиклмнопстхчшыьэюя"])

const ch3 = (g: G) => (g.lab && [...g.lab].length === 3 ? [...g.lab][2] : null)

/** Слово чи склад: знаки підряд без пробілу. */
export class Token {
  glyphs: G[]
  x0: number
  x1: number
  [k: string]: unknown
  constructor(glyphs: G[]) {
    this.glyphs = glyphs
    this.x0 = glyphs[0].x0
    this.x1 = Math.max(...glyphs.map((g) => g.x1))
  }
  get cx(): number {
    return (this.x0 + this.x1) / 2
  }
  text(): string {
    return this.glyphs.map((g) => (g.lab && g.lab.startsWith("t:") ? g.lab.slice(2) : g.lab === "r:h" ? "–" : "\ufffd")).join("").replaceAll("\u2019\u2019", "\u201d")
  }
}

/** знаки, перед якими пробілу не буває */
export const CLOSERS = new Set([...".,!?:;)»”\""])

/** Перед літерою в тексті PDF стоїть пробіл (шрифтовий набір): межа слова, хоч який вузький просвіт. */
export function spaced(g: G): boolean {
  return !!g.extra && Object.keys(g.extra).length > 0 && !!g.extra.sp
}

const hasFs = (g: G) => !!g.extra && "fs" in g.extra

export class Line {
  base: number
  glyphs: G[]
  tokens: Token[] = []
  xh: number
  x0: number
  x1: number
  top: number
  fs?: number
  not_credit?: boolean
  [k: string]: unknown
  constructor(base: number, glyphs: G[]) {
    this.base = base
    this.glyphs = sorted(glyphs, (g) => g.x0)
    const hs = glyphs.filter((g) => g.h > 2.0).map((g) => g.h).sort((a, b) => a - b)
    this.xh = hs.length ? hs[Math.floor(hs.length / 2)] : 4.5 // типова висота літери
    this.x0 = this.glyphs[0].x0
    this.x1 = Math.max(...glyphs.map((g) => g.x1))
    this.top = Math.min(...glyphs.map((g) => g.y0))
    // кома, піднята над рядком, — апостроф («пам’ять»): контур той самий, відрізняє лише висота
    if (this.glyphs.length >= 3) {
      for (const g of this.glyphs) if (g.lab === "t:," && g.y1 < base - 0.3 * this.xh) g.lab = "t:\u2019"
    }
    // Заголовна, у якої контур той самий, що в рядкової («Ш», «С», «М»): регістр вирішує зріст літери у своєму рядку.
    const low = this.glyphs.filter((g) => { const c = ch3(g); return c !== null && PLAIN_LOW.has(c) }).map((g) => g.h).sort((a, b) => a - b)
    const raised = new Set<G>()
    if (low.length >= 3) {
      const ref = low[Math.floor(low.length / 2)]
      for (const g of this.glyphs) {
        const c = ch3(g)
        if (c !== null && SAME_SHAPE.has(c) && g.h >= 1.3 * ref && g.extra && g.extra.bigger) {
          g.lab = "t:" + c.toUpperCase()
          raised.add(g)
        }
      }
    }
    // І навпаки: літеру підписано заголовною, а зростом вона з рядкові («а», «е» без шрифтових відомостей) — рядкова.
    const sure = this.glyphs.filter((g) => (g.lab === "t:а" || g.lab === "t:е" || g.lab === "t:a" || g.lab === "t:e") && !hasFs(g)).map((g) => g.h).sort((a, b) => a - b)
    if (sure.length >= 3) {
      const ref2 = sure[Math.floor(sure.length / 2)]
      for (const g of this.glyphs) {
        const c = ch3(g)
        if (c !== null && isUpper(c) && SAME_SHAPE.has(c.toLowerCase()) && g.h <= 1.15 * ref2 && !hasFs(g)) g.lab = "t:" + c.toLowerCase()
      }
    }
    // Регістр «таких самих» літер перевіряється словом (літери підряд без пробілу).
    const gap = 0.36 * this.xh
    const words: G[][] = [[this.glyphs[0]]]
    let right = this.glyphs[0].x1
    for (const g of this.glyphs.slice(1)) {
      if (g.x0 - right > gap || spaced(g)) words.push([g])
      else words[words.length - 1].push(g)
      right = Math.max(right, g.x1)
    }
    for (const w of words) {
      const let_ = w.filter((g) => { const c = ch3(g); return c !== null && /^\p{L}$/u.test(c) })
      if (let_.length < 2) continue
      let_.forEach((g, i) => {
        if (i && raised.has(g)) {
          const prevLow = isLowerCh(ch3(let_[i - 1])!)
          if (prevLow || let_.slice(i + 1).some((x) => isLowerCh(ch3(x)!))) g.lab = "t:" + ch3(g)!.toLowerCase()
        }
      })
      const up = let_.filter((g) => isUpper(ch3(g)!)).map((g) => g.h).sort((a, b) => a - b)
      if (up.length >= 2 && let_.every((g) => isUpper(ch3(g)!) || SAME_SHAPE.has(ch3(g)!))) {
        for (const g of let_) {
          const c = ch3(g)!
          if (SAME_SHAPE.has(c) && g.h >= 0.85 * up[Math.floor((up.length - 1) / 2)]) g.lab = "t:" + c.toUpperCase()
        }
      }
    }
  }

  /**
   * Слова рядка. words — звичайний текст (шапка, текст куплетів): слово починається й там, де його початок бачить
   * розбір тексту PDF (пробіл набрано зсувом).
   */
  split(gap: number | null = null, words = false): Token[] {
    const gp = gap !== null ? gap : 0.36 * this.xh
    let cur = [this.glyphs[0]]
    const out: Token[] = []
    let right = this.glyphs[0].x1
    for (const g of this.glyphs.slice(1)) {
      const d = g.x0 - right
      const p = cur[cur.length - 1]
      const gl = g.lab ? g.lab.slice(2) : ""
      const pl = p.lab ? p.lab.slice(2) : ""
      const tight =
        words && d > gp && !!g.lab && !!p.lab && hasFs(g) && hasFs(p) && !g.extra!.ws &&
        ((CLOSERS.has(gl) && d <= 0.5 * this.xh) || (/^\d+$/.test(gl) && /^\d+$/.test(pl) && d <= 0.8 * this.xh))
      if ((d > gp && !tight) || spaced(g) || (words && g.extra && g.extra.ws && d > 0.12 * this.xh)) {
        out.push(new Token(cur))
        cur = [g]
      } else cur.push(g)
      right = Math.max(right, g.x1)
    }
    out.push(new Token(cur))
    this.tokens = out
    return out
  }
  text(): string {
    return this.tokens.map((t) => t.text()).join(" ")
  }
}

function isLowerCh(c: string): boolean {
  return c !== c.toUpperCase() && c === c.toLowerCase()
}

export function isText(g: G): boolean {
  return (g.lab === null || g.lab.startsWith("t:")) && !g.used
}

/** де стоїть дрібний знак відносно базової лінії свого рядка (угору, у pt при зрості рядкової 4,6) */
export const SMALL_AT: Record<string, number[]> = { ",": [0.0], ".": [0.6], "…": [0.6], ";": [1.2], ":": [1.6], _: [0.3], "–": [1.9, 0.3], "-": [1.9, 0.3], "—": [1.9], "”": [5.0], "“": [5.0], '"': [5.0], "’": [5.0], "‘": [5.0], "*": [5.0] }

/** Рядки тексту сторінки. Знаки на самих станах не беруться (там ноти). */
export function textLines(gs: G[], staves: Staff[], minGlyphs = 1): Line[] {
  const cand: G[] = []
  for (const g of gs) {
    if (!isText(g) && !(g.lab === "r:h" && !g.used && g.w < 9 && g.h < 1.0)) continue
    if ((g.h > 16 || g.w > 22) && !((g.lab ?? "").startsWith("t:") && g.h <= 42 && g.w <= 42)) continue // велике — не текст; крім підписаних літер заголовка
    if (staves.some((s) => s.x0 - 1 <= g.cx && g.cx <= s.x1 + 1 && s.top - 0.2 * s.sp <= g.cy && g.cy <= s.bot + 0.2 * s.sp)) continue
    cand.push(g)
  }
  let lines = linesOf(cand, minGlyphs)
  // Знак, що не потрапив у жоден рядок (його лінію «забрав» сусідній рядок ближче 3,6 pt) — збирається в рядки сам.
  const got = new Set<G>()
  for (const ln of lines) for (const g of ln.glyphs) got.add(g)
  const rest = cand.filter((g) => !got.has(g))
  // Літера, що випала зі слова (хвіст «р», «у» в короткому слові біля чужої базової лінії), — частина цього слова.
  let again = rest.length > 0
  while (again) {
    again = false
    for (const g of [...rest]) {
      if (g.h < 3.4 || !(g.lab ?? "").startsWith("t:") || !/^\p{L}+$/u.test(g.lab!.slice(2))) continue
      for (const ln of lines) {
        if (!(ln.x0 - 0.5 * ln.xh <= g.cx && g.cx <= ln.x1 + 0.5 * ln.xh)) continue
        const nb = ln.glyphs.filter((t) => t.h >= 3.4 && Math.min(Math.abs(t.x0 - g.x1), Math.abs(g.x0 - t.x1)) < 0.3 * ln.xh)
        if (nb.length && nb.some((t) => Math.abs(t.y0 - g.y0) < 0.8) && 0 < g.y1 - ln.base && g.y1 - ln.base < 0.5 * g.h && ln.glyphs.every((t) => g.x0 >= t.x1 - 0.5 || g.x1 <= t.x0 + 0.5)) {
          ln.glyphs.push(g)
          ln.glyphs = sorted(ln.glyphs, (t) => t.x0)
          ln.x0 = ln.glyphs[0].x0
          ln.x1 = Math.max(...ln.glyphs.map((t) => t.x1))
          rest.splice(rest.indexOf(g), 1)
          again = true
          break
        }
      }
    }
  }
  if (rest.length && rest.length < cand.length) {
    const fresh = linesOf(rest, minGlyphs)
    // Дрібні знаки рядка, зібраного другим заходом (перенос, крапка, кома), у першому заході дісталися сусідньому
    // рядку — знак повертається новому рядку, якщо стоїть на ньому так, як годиться такому знаку, а на старому — ніяк.
    const misfit = (ln: Line, g: G): number | null => {
      const ch = g.lab && g.lab.startsWith("t:") ? g.lab.slice(2) : g.lab === "r:h" ? "–" : ""
      const sz = Math.max(ln.xh, 2.0) / 4.6
      const hyps = SMALL_AT[ch]
      if (hyps === undefined) return null
      return Math.min(...hyps.map((e) => Math.abs(ln.base - g.cy - e * sz))) / sz
    }
    for (const nl of fresh) {
      for (const ol of lines) {
        if (Math.abs(ol.base - nl.base) < 2.0) continue
        for (const g of ol.glyphs.filter((t) => t.h < 3.4 && nl.x0 - nl.xh <= t.cx && t.cx <= nl.x1 + nl.xh)) {
          const a = misfit(nl, g)
          const b = misfit(ol, g)
          if (a !== null && a <= 0.6 && b !== null && b > 2.5) {
            ol.glyphs.splice(ol.glyphs.indexOf(g), 1)
            nl.glyphs.push(g)
          }
        }
      }
    }
    lines = lines.concat(fresh).filter((ln) => ln.glyphs.length).map((ln) => new Line(ln.base, ln.glyphs))
  }
  for (const ln of lines) ln.split()
  return sorted(lines, (l) => [l.base, l.x0])
}

type Cluster = { b: number; n: number; mem: G[] }
type Merged = [number, number, number, G[], [number, G[]][]] // база, знаків усього, знаків головного згущення, головне, підзгущення

function linesOf(cand: G[], minGlyphs = 1): Line[] {
  if (!cand.length) return []
  // базові лінії: згущення нижніх країв літер (у більшості літер низ лежить на рядку)
  let tall = cand.filter((g) => g.h >= 3.4) // лапки й коми (до 3,2 pt) свого рядка не утворюють
  if (!tall.length) tall = cand.filter((g) => g.h >= 2.6)
  tall = sorted(tall, (g) => g.y1)
  const ys = tall.map((g) => g.y1)
  const bases0: Cluster[] = []
  let i = 0
  while (i < ys.length) {
    let j = i
    while (j + 1 < ys.length && ys[j + 1] - ys[i] <= 0.45) j++
    bases0.push({ b: median(ys.slice(i, j + 1)), n: j - i + 1, mem: tall.slice(i, j + 1) })
    i = j + 1
  }
  const aside = (main: G[], mem: G[]) => {
    const x0 = Math.min(...main.map((g) => g.x0))
    const x1 = Math.max(...main.map((g) => g.x1))
    return mem.filter((g) => x0 - 3 <= g.cx && g.cx <= x1 + 3).length <= 0.25 * mem.length
  }
  const colSubs = (m: Merged) => m[4].filter(([b, mem]) => mem.length >= 8 && m[3].length >= 8 && 0.6 <= Math.abs(b - m[0]) && Math.abs(b - m[0]) < 2.0 && aside(m[3], mem))
  const merged: Merged[] = []
  const latG = (g: G) => !!g.lab && g.lab.startsWith("t:") && [...g.lab.slice(2)].every((c) => c.charCodeAt(0) < 128)
  const cyrG = (g: G) => !!g.lab && g.lab.startsWith("t:") && [...g.lab.slice(2)].some((c) => { const l = c.toLowerCase(); return ("а" <= l && l <= "я") || "ёЁіІїЇєЄ".includes(c) })
  for (const { b, n, mem } of bases0) {
    const m = merged.length ? merged[merged.length - 1] : null
    let other = m !== null && mem.length >= 8 && m[3].length >= 8 && b - m[0] >= 2.0 && aside(m[3], mem)
    // Ряд буквених акордів і рядок слів поруч із ним — різний текст.
    if (m !== null && !other && b - m[0] >= 1.5 && (mem.length < 8 || m[3].length < 8)) {
      const up = m[4].flatMap(([, mm]) => mm)
      if (up.length >= 3 && up.every(latG) && mem.filter(cyrG).length >= 2) {
        const hx0 = Math.min(...up.map((g) => g.x0))
        const hx1 = Math.max(...up.map((g) => g.x1))
        if (Math.min(...mem.map((g) => g.x0)) > hx1 + 20 || Math.max(...mem.map((g) => g.x1)) < hx0 - 20) other = true
      }
    }
    const hs = mem.map((g) => g.h).sort((a, b2) => a - b2)
    const lim = Math.max(3.6, 0.36 * hs[Math.floor(hs.length / 2)])
    // хвости літер нижньої колонки лежать далі за 3,6 pt від головної лінії, але в межах своєї
    if (m !== null && !other && (b - m[0] < lim || colSubs(m).some(([cb, cmem]) => 0 <= b - cb && b - cb < 3.6 && !aside(cmem, mem)))) {
      if (n > m[2]) {
        m[0] = b
        m[2] = n
        m[3] = mem
      }
      m[1] += n
      m[4].push([b, mem])
    } else merged.push([b, n, n, mem, [[b, mem]]])
  }
  const bases = merged.map((m) => m[0])
  if (!bases.length) return []
  const groups = new Map<number, G[]>()
  const addTo = (k: number, g: G) => {
    const l = groups.get(k)
    if (l) l.push(g)
    else groups.set(k, [g])
  }
  const small: [G, number[], number[]][] = []
  const cols = merged.map(colSubs)
  let close = false
  for (let k = 0; k + 1 < bases.length; k++) if (bases[k + 1] - bases[k] < 3.6) close = true
  const support = (mem: G[], g: G) => mem.filter((t) => t !== g && t.x1 > g.x0 - 25 && t.x0 < g.x1 + 25).length
  /** Базова лінія рядка k там, де стоїть знак. */
  const own = (k: number, g: G): number => {
    if (!cols[k].length) return bases[k]
    const s0 = support(merged[k][3], g)
    let best: [number, number] = [0, bases[k]]
    for (const [b, mem] of cols[k]) {
      const s = support(mem, g)
      if (s >= 2 && s >= 2 * s0 && s > best[0]) best = [s, b]
    }
    return best[1]
  }
  const wide = bases.map((_, k) => k).filter((k) => cols[k].length > 0)
  for (const g of cand) {
    let Bg = bases
    if (wide.length) {
      Bg = [...bases]
      for (const k of wide) if (Math.abs(bases[k] - g.y1) < 20) Bg[k] = own(k, g)
    }
    const tail = Math.max(3.2, 0.34 * g.h, g.lab === "t:," || g.lab === "t:;" ? 0.65 * g.h : 0)
    const d = Bg.map((b) => b - g.y1)
    let ok: number[] = []
    for (let k = 0; k < Bg.length; k++) if (d[k] > -tail && Bg[k] - g.y0 < Math.max(13.0, 1.25 * g.h) && Bg[k] - g.cy > -1.0) ok.push(k)
    if (close && ok.length > 1) {
      // два рядки поруч (ближче 3,6 pt): знак — того, чиї літери стоять довкола нього
      const keep = [...ok]
      for (const a of [...keep]) {
        for (const b of [...keep]) {
          if (a < b && Math.abs(bases[a] - bases[b]) < 3.6 && keep.includes(a) && keep.includes(b)) {
            const sa = support(merged[a][3], g)
            const sb = support(merged[b][3], g)
            if (sa >= 2 && sa >= 2 * sb) keep.splice(keep.indexOf(b), 1)
            else if (sb >= 2 && sb >= 2 * sa) keep.splice(keep.indexOf(a), 1)
          }
        }
      }
      ok = keep
    }
    if (!ok.length) continue
    if (g.h >= 3.4) {
      let bi = ok[0]
      for (const k of ok) if (Math.abs(d[k]) < Math.abs(d[bi])) bi = k
      addTo(bi, g)
    } else small.push([g, ok, Bg])
  }
  // Дрібний знак (кома, крапка, рисочка, лапка) — тому рядку, на якому він стоїть так, як годиться такому знаку.
  const letters = new Map<number, G[]>()
  for (const [k, v] of groups) letters.set(k, sorted(v, (t) => t.x0))
  const size = (k: number) => {
    const hs = (letters.get(k) ?? []).filter((t) => t.h > 2.0).map((t) => t.h).sort((a, b) => a - b)
    return (hs.length ? hs[Math.floor(hs.length / 2)] : 4.6) / 4.6
  }
  const sides = (k: number, g: G): [number, number] => {
    const tl = letters.get(k) ?? []
    const left = tl.filter((t) => t.x1 <= g.x0 + 0.6).map((t) => g.x0 - t.x1)
    const right = tl.filter((t) => t.x0 >= g.x1 - 0.6).map((t) => t.x0 - g.x1)
    return [left.length ? Math.min(...left) : 1e9, right.length ? Math.min(...right) : 1e9]
  }
  for (const [g, ok, B] of small) {
    if (ok.length === 1) {
      addTo(ok[0], g)
      continue
    }
    const ch = g.lab && g.lab.startsWith("t:") ? g.lab.slice(2) : g.lab === "r:h" ? "–" : ""
    const hyps = SMALL_AT[ch]
    let k: number
    if (hyps === undefined) {
      k = ok[0]
      for (const q of ok) if (Math.abs(B[q] - 2.2 - g.cy) < Math.abs(B[k] - 2.2 - g.cy)) k = q
    } else {
      const res = sorted(ok.flatMap((q) => hyps.map((e) => [Math.abs(B[q] - g.cy - e * size(q)) / size(q), q] as [number, number])), (r) => [r[0], r[1]])
      k = res[0][1]
      if (ch === ",") {
        const com = sorted(ok.map((q) => [Math.abs(B[q] - g.cy) / size(q), q] as [number, number]), (r) => [r[0], r[1]]).filter((r) => r[0] <= 1.4)
        const apo = ok.filter((q) => 3.6 <= (B[q] - g.cy) / size(q) && (B[q] - g.cy) / size(q) <= 7.2 && Math.max(...sides(q, g)) <= 1.5)
        if (com.length && (sides(com[0][1], g)[0] <= 2.2 || !apo.length)) k = com[0][1]
        else if (apo.length) k = apo[0]
      }
    }
    addTo(k, g)
  }
  const out: Line[] = []
  for (const [k, glyphs0] of groups) {
    // в одній базовій лінії бувають далекі по x шматки (ліва й права колонки) — ріжемо за великими розривами
    const glyphs = sorted(glyphs0, (g) => g.x0)
    let run = [glyphs[0]]
    let right = glyphs[0].x1
    for (const g of glyphs.slice(1)) {
      if (g.x0 - right > 60) {
        if (run.length >= minGlyphs) out.push(new Line(bases[k], run))
        run = [g]
      } else run.push(g)
      right = Math.max(right, g.x1)
    }
    if (run.length >= minGlyphs) out.push(new Line(bases[k], run))
  }
  return out
}

// однакові за накресленням літери двох абеток: у слові іншого письма читаються «своєю» літерою
export const L2C: Record<string, string> = Object.fromEntries([..."ABCEHKMOPTXYaceopxyk"].map((c, i) => [c, "АВСЕНКМОРТХУасеорхук"[i]]))
export const C2L: Record<string, string> = Object.fromEntries([..."АВСЕНКМОРТХУасеорхупти"].map((c, i) => [c, "ABCEHKMOPTXYaceopxynmu"[i]]))
export const CYR_ONLY = new Set([..."бгджзйлфцчшщъыьэюяБГДЖЗИЙЛФЦЧШЩЪЫЬЭЮЯёЁіїєґІЇЄҐ"])
export const LAT_ONLY = new Set([..."dfghijlqrstvwzDFGIJLNQRSUVWZb"])

/** 'cyr' | 'lat' | null — за літерами, які ні з чим не сплутати. */
export function scriptOf(s: string): "cyr" | "lat" | null {
  let c = 0
  let l = 0
  for (const ch of s) {
    if (CYR_ONLY.has(ch)) c++
    if (LAT_ONLY.has(ch)) l++
  }
  return c > l ? "cyr" : l > c ? "lat" : null
}

export function fixScript(s: string, script: string | null): string {
  if (script === "cyr") return [...s].map((ch) => L2C[ch] ?? ch).join("")
  if (script === "lat") return [...s].map((ch) => C2L[ch] ?? ch).join("")
  return s
}
