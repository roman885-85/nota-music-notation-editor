/**
 * Дрібна арифметика для сканера нот (lib/nota/scan) — перенос tools/scan (Python/numpy) у TypeScript.
 *
 * Сканер звіряє знаки з точністю до сотих пункту, тож поведінка чисел має збігатися з Python:
 * `round` у Python — «половина до парного», ділення націло й остача — з відкиданням до мінус нескінченності,
 * медіана й сортування — як у numpy/`sorted`. Усе це — тут, щоб кожен модуль не вигадував своє.
 */

/** Точка сторінки: [x, y] у пунктах (початок — лівий верхній кут, y вниз, як у MuPDF). */
export type Pt = [number, number]

/** round() Python: половина — до парного (2.5 → 2, 3.5 → 4, −2.5 → −2). */
export function pyRound(x: number): number {
  const r = Math.round(x)
  if (Math.abs(x - Math.trunc(x)) === 0.5) return 2 * Math.round(x / 2)
  return r
}

/**
 * round(x, nd) Python: округлення точного двійкового значення числа, рівно посередині — до парної цифри.
 * (Math.round(x · 10ⁿ) / 10ⁿ помиляється біля половинок через похибку множення: 1,325 → 1,33 замість 1,32.)
 */
export function pyRoundTo(x: number, nd: number): number {
  if (!Number.isFinite(x)) return x
  const neg = x < 0
  const s = Math.abs(x).toFixed(nd + 60 > 100 ? 100 : nd + 60) // точний десятковий запис числа
  const dot = s.indexOf(".")
  const head = s.slice(0, dot + 1 + nd) // до nd-ї цифри після коми
  const tail = s.slice(dot + 1 + nd)
  let up: boolean
  if (/^50*$/.test(tail)) {
    const last = Number(head[head.length - 1] === "." ? head[head.length - 2] : head[head.length - 1])
    up = last % 2 === 1
  } else up = tail[0] >= "5"
  let v = Number(head)
  if (up) v = Number((v + 10 ** -nd).toFixed(nd))
  return neg ? -v : v
}

/** Остача «як у Python»: завжди того ж знака, що й дільник. */
export function mod(a: number, b: number): number {
  const r = a % b
  return r !== 0 && (r < 0) !== (b < 0) ? r + b : r
}

/** Ділення націло «як у Python» (до мінус нескінченності). */
export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b)
}

/** Медіана «як у коді сканера»: hs[len // 2] для відсортованого списку (нижня середина, не середнє двох). */
export function midOf(sorted: number[]): number {
  return sorted[Math.floor(sorted.length / 2)]
}

/** numpy.median: середнє двох середин для парної кількості. */
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const n = s.length
  if (!n) return NaN
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

export function sum(values: Iterable<number>): number {
  let s = 0
  for (const v of values) s += v
  return s
}

export function minBy<T>(items: Iterable<T>, key: (t: T) => number): T | undefined {
  let best: T | undefined
  let bk = Infinity
  for (const t of items) {
    const k = key(t)
    if (best === undefined || k < bk) {
      best = t
      bk = k
    }
  }
  return best
}

export function maxBy<T>(items: Iterable<T>, key: (t: T) => number): T | undefined {
  let best: T | undefined
  let bk = -Infinity
  for (const t of items) {
    const k = key(t)
    if (best === undefined || k > bk) {
      best = t
      bk = k
    }
  }
  return best
}

/** Стійке сортування за ключем-кортежем (як `sorted(key=lambda …: (a, b, c))` у Python). */
export function sortBy<T>(items: readonly T[], key: (t: T) => (number | string | boolean)[] | number | string): T[] {
  const keyed = items.map((t, i) => ({ t, i, k: key(t) }))
  const cmp = (a: typeof keyed[number], b: typeof keyed[number]) => {
    const ka = Array.isArray(a.k) ? a.k : [a.k]
    const kb = Array.isArray(b.k) ? b.k : [b.k]
    for (let j = 0; j < Math.max(ka.length, kb.length); j++) {
      const x = ka[j]
      const y = kb[j]
      if (x === undefined) return -1
      if (y === undefined) return 1
      if (typeof x === "number" && typeof y === "number") {
        if (x !== y) return x < y ? -1 : 1
      } else if (typeof x === "boolean" || typeof y === "boolean") {
        const xa = Number(x)
        const ya = Number(y)
        if (xa !== ya) return xa < ya ? -1 : 1
      } else if (String(x) !== String(y)) return String(x) < String(y) ? -1 : 1
    }
    return a.i - b.i
  }
  return keyed.sort(cmp).map((e) => e.t)
}

/** Лічильник (collections.Counter) із most_common у порядку появи при рівності. */
export class Counter<K> {
  private m = new Map<K, number>()
  add(k: K, n = 1) {
    this.m.set(k, (this.m.get(k) ?? 0) + n)
  }
  get(k: K): number {
    return this.m.get(k) ?? 0
  }
  has(k: K): boolean {
    return this.m.has(k)
  }
  get size(): number {
    return this.m.size
  }
  keys(): IterableIterator<K> {
    return this.m.keys()
  }
  entries(): IterableIterator<[K, number]> {
    return this.m.entries()
  }
  total(): number {
    let s = 0
    for (const v of this.m.values()) s += v
    return s
  }
  mostCommon(n?: number): [K, number][] {
    const arr = [...this.m.entries()]
    const stable = arr.map((e, i) => ({ e, i })).sort((a, b) => b.e[1] - a.e[1] || a.i - b.i).map((x) => x.e)
    return n === undefined ? stable : stable.slice(0, n)
  }
}

/** Рамка [x0, y0, x1, y1]. */
export type Box = [number, number, number, number]

export function boxOf(pts: ArrayLike<number>): Box {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i]
    const y = pts[i + 1]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return [x0, y0, x1, y1]
}

/** Найбільша покоординатна різниця двох однакових за довжиною масивів точок (np.abs(a − b).max()). */
export function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const v = Math.abs(a[i] - b[i])
    if (v > d) d = v
  }
  return d
}

/** Дріб — для тривалостей тріолей (fractions.Fraction у Python): точно, без десяткових хвостів. */
export class Frac {
  readonly n: number
  readonly d: number
  constructor(n: number, d = 1) {
    if (d === 0) throw new Error("ділення на нуль")
    if (d < 0) {
      n = -n
      d = -d
    }
    const g = gcd(Math.abs(n), d)
    this.n = n / g
    this.d = d / g
  }
  static of(x: number | Frac): Frac {
    return x instanceof Frac ? x : new Frac(x, 1)
  }
  get isInt(): boolean {
    return this.d === 1
  }
  add(o: number | Frac): Frac {
    const b = Frac.of(o)
    return new Frac(this.n * b.d + b.n * this.d, this.d * b.d)
  }
  sub(o: number | Frac): Frac {
    const b = Frac.of(o)
    return new Frac(this.n * b.d - b.n * this.d, this.d * b.d)
  }
  mul(o: number | Frac): Frac {
    const b = Frac.of(o)
    return new Frac(this.n * b.n, this.d * b.d)
  }
  div(o: number | Frac): Frac {
    const b = Frac.of(o)
    return new Frac(this.n * b.d, this.d * b.n)
  }
  cmp(o: number | Frac): number {
    const b = Frac.of(o)
    const l = this.n * b.d
    const r = b.n * this.d
    return l < r ? -1 : l > r ? 1 : 0
  }
  eq(o: number | Frac): boolean {
    return this.cmp(o) === 0
  }
  lt(o: number | Frac): boolean {
    return this.cmp(o) < 0
  }
  le(o: number | Frac): boolean {
    return this.cmp(o) <= 0
  }
  gt(o: number | Frac): boolean {
    return this.cmp(o) > 0
  }
  ge(o: number | Frac): boolean {
    return this.cmp(o) >= 0
  }
  valueOf(): number {
    return this.n / this.d
  }
  /** Як друкує Python: ціле — числом, інакше «a/b». */
  toString(): string {
    return this.d === 1 ? String(this.n) : `${this.n}/${this.d}`
  }
}

/** Тривалість: ціле число 64-х або дріб. Усі дії — через ці помічники, щоб ціле лишалось цілим (як у Python). */
export type Dur = number | Frac

/** Число з дробовою частиною (float у Python: розмір на кшталт 7/12) — з ним дріб стає звичайним числом. */
function isFloat(x: Dur): boolean {
  return typeof x === "number" && !Number.isInteger(x)
}
export function dAdd(a: Dur, b: Dur): Dur {
  if (typeof a === "number" && typeof b === "number") return a + b
  if (isFloat(a) || isFloat(b)) return dNum(a) + dNum(b)
  const r = Frac.of(a).add(b)
  return r.isInt ? r.n : r
}
export function dSub(a: Dur, b: Dur): Dur {
  if (typeof a === "number" && typeof b === "number") return a - b
  if (isFloat(a) || isFloat(b)) return dNum(a) - dNum(b)
  const r = Frac.of(a).sub(b)
  return r.isInt ? r.n : r
}
export function dCmp(a: Dur, b: Dur): number {
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0
  if (isFloat(a) || isFloat(b)) {
    const x = dNum(a)
    const y = dNum(b)
    return x < y ? -1 : x > y ? 1 : 0
  }
  return Frac.of(a).cmp(b)
}
export const dLt = (a: Dur, b: Dur) => dCmp(a, b) < 0
export const dLe = (a: Dur, b: Dur) => dCmp(a, b) <= 0
export const dGt = (a: Dur, b: Dur) => dCmp(a, b) > 0
export const dGe = (a: Dur, b: Dur) => dCmp(a, b) >= 0
export function dMax(items: Iterable<Dur>): Dur {
  let best: Dur | null = null
  for (const x of items) if (best === null || dCmp(x, best) > 0) best = x
  if (best === null) throw new Error("max() порожнього")
  return best
}

/** Формат «%.Nf» Python: округлення точного двійкового значення, половина — до парного. */
export function fmt(x: number, nd: number): string {
  const v = pyRoundTo(x, nd)
  const neg = v < 0 || (v === 0 && (x < 0 || Object.is(x, -0)))
  return (neg ? "-" : "") + Math.abs(v).toFixed(nd)
}

/** repr списку цілих у Python: «[1, 3, 5]». */
export function reprInts(a: Iterable<number>): string {
  return `[${[...a].join(", ")}]`
}
export function dEq(a: Dur | null | undefined, b: Dur | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null
  return dCmp(a, b) === 0
}
export function dNum(a: Dur): number {
  return typeof a === "number" ? a : a.valueOf()
}
export function dStr(a: Dur): string {
  return typeof a === "number" ? String(a) : a.toString()
}
export function dSum(items: Iterable<Dur>): Dur {
  let s: Dur = 0
  for (const x of items) s = dAdd(s, x)
  return s
}
/** Python: `x % n == 0` для цілого чи дробу. */
export function dDivisible(a: Dur, n: number): boolean {
  if (typeof a === "number") return mod(a, n) === 0
  return a.isInt && mod(a.n, n) === 0
}

function gcd(a: number, b: number): number {
  while (b) {
    const t = a % b
    a = b
    b = t
  }
  return a || 1
}

/** Python `str.isdigit()` для наших рядків (лише ASCII-цифри). */
export function isDigits(s: string): boolean {
  return s.length > 0 && /^[0-9]+$/.test(s)
}

/** Python `str.isalpha()` (літери будь-якого письма). */
export function isAlpha(s: string): boolean {
  return s.length > 0 && /^\p{L}+$/u.test(s)
}

export function isUpper(s: string): boolean {
  return s !== s.toLowerCase() && s === s.toUpperCase()
}
export function isLower(s: string): boolean {
  return s !== s.toUpperCase() && s === s.toLowerCase()
}

/** zip(a, a[1:]) — пари сусідів. */
export function pairs<T>(a: readonly T[]): [T, T][] {
  const out: [T, T][] = []
  for (let i = 0; i + 1 < a.length; i++) out.push([a[i], a[i + 1]])
  return out
}

export function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i)
}
