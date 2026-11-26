/**
 * Поведінка Python, на яку спирається перенесений сканер: істинність порожніх списків і словників, методи рядків
 * (strip із набором знаків, isalpha, capitalize…), межа слова в регулярних виразах (у JavaScript «\b» і «\w» лише
 * латинські), min/max за ключем (перший найменший), стійке сортування за кортежем.
 */

/** Істинність Python: порожні рядок, список, словник, множина, нуль, None — хибні. */
export function truthy(x: unknown): boolean {
  if (x === null || x === undefined || x === false) return false
  if (typeof x === "number") return x !== 0 && !Number.isNaN(x)
  if (typeof x === "string") return x.length > 0
  if (Array.isArray(x)) return x.length > 0
  if (x instanceof Map || x instanceof Set) return x.size > 0
  if (typeof x === "object") {
    const v = (x as { valueOf(): unknown }).valueOf()
    if (typeof v === "number") return v !== 0
    if (Object.getPrototypeOf(x) === Object.prototype) return Object.keys(x as object).length > 0
  }
  return true
}

const WS = " \t\n\r\x0b\x0c                 　\u0085\u001c\u001d\u001e\u001f"

/** str.strip(chars): без chars — пробільні знаки Python. */
export function strip(s: string, chars?: string): string {
  const set = chars ?? WS
  let a = 0
  let b = s.length
  while (a < b && set.includes(s[a])) a++
  while (b > a && set.includes(s[b - 1])) b--
  return s.slice(a, b)
}
export function lstrip(s: string, chars?: string): string {
  const set = chars ?? WS
  let a = 0
  while (a < s.length && set.includes(s[a])) a++
  return s.slice(a)
}
export function rstrip(s: string, chars?: string): string {
  const set = chars ?? WS
  let b = s.length
  while (b > 0 && set.includes(s[b - 1])) b--
  return s.slice(0, b)
}

/** str.split() без аргументів: за пробільними знаками, без порожніх шматків. */
export function splitWs(s: string): string[] {
  return s.split(/[\s\u0085\u001c-\u001f]+/u).filter((x) => x.length > 0)
}

export const isAlpha = (s: string) => s.length > 0 && /^\p{L}+$/u.test(s)
/** str.isdigit(): десяткові цифри (і верхні індекси ¹²³ — їх Python теж уважає цифрами). */
export const isDigit = (s: string) => s.length > 0 && /^[\p{Nd}²³¹⁰-⁹₀-₉]+$/u.test(s)
export const isAlnum = (s: string) => s.length > 0 && /^[\p{L}\p{N}]+$/u.test(s)
/** str.isupper(): є хоч одна літера з регістром, і всі такі — великі. */
export function isUpper(s: string): boolean {
  let cased = false
  for (const ch of s) {
    const lo = ch.toLowerCase()
    const up = ch.toUpperCase()
    if (lo !== up) {
      cased = true
      if (ch !== up) return false
    }
  }
  return cased
}
export function isLower(s: string): boolean {
  let cased = false
  for (const ch of s) {
    const lo = ch.toLowerCase()
    const up = ch.toUpperCase()
    if (lo !== up) {
      cased = true
      if (ch !== lo) return false
    }
  }
  return cased
}
/** str.capitalize(): перша літера велика, решта малі. */
export function capitalize(s: string): string {
  if (!s) return s
  const cps = [...s]
  return cps[0].toUpperCase() + cps.slice(1).join("").toLowerCase()
}

/** Регулярний вираз Python → JavaScript: «\w», «\W», «\b», «\B» з Юнікодом (як у Python 3). */
export function pyRe(src: string, flags = ""): RegExp {
  let out = ""
  let inClass = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === "\\" && i + 1 < src.length) {
      const n = src[i + 1]
      if (n === "w") out += inClass ? "\\p{L}\\p{N}_" : "[\\p{L}\\p{N}_]"
      else if (n === "W") {
        if (inClass) throw new Error(`pyRe: \\W усередині класу не перекладається: ${src}`)
        out += "[^\\p{L}\\p{N}_]"
      }
      else if (n === "b" && !inClass) out += "(?:(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_])|(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_]))"
      else if (n === "B" && !inClass) out += "(?:(?<=[\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<![\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))"
      else if (n === "d") out += inClass ? "\\p{Nd}" : "\\p{Nd}"
      else out += c + n
      i++
      continue
    }
    if (c === "[" && !inClass) inClass = true
    else if (c === "]" && inClass) inClass = false
    out += c
  }
  return new RegExp(out, flags.includes("u") ? flags : flags + "u")
}

/** re.match: збіг від початку рядка (не обов'язково до кінця). */
export function reMatch(re: RegExp, s: string): RegExpExecArray | null {
  const r = new RegExp(re.source.startsWith("^") ? re.source : `^(?:${re.source})`, re.flags.replace("g", "").replace("y", ""))
  return r.exec(s)
}
/** re.search. */
export function reSearch(re: RegExp, s: string): RegExpExecArray | null {
  const r = new RegExp(re.source, re.flags.replace("g", "").replace("y", ""))
  return r.exec(s)
}

/** min(seq, key=…): перший із найменшим ключем. Ключ — число чи масив чисел (кортеж). */
export function minKey<T>(items: Iterable<T>, key: (t: T) => number | (number | string | boolean)[]): T {
  let best: T | undefined
  let bk: number | (number | string | boolean)[] | undefined
  for (const t of items) {
    const k = key(t)
    if (best === undefined || cmpKey(k, bk!) < 0) {
      best = t
      bk = k
    }
  }
  if (best === undefined) throw new Error("min() arg is an empty sequence")
  return best
}
/** max(seq, key=…): перший із найбільшим ключем. */
export function maxKey<T>(items: Iterable<T>, key: (t: T) => number | (number | string | boolean)[]): T {
  let best: T | undefined
  let bk: number | (number | string | boolean)[] | undefined
  for (const t of items) {
    const k = key(t)
    if (best === undefined || cmpKey(k, bk!) > 0) {
      best = t
      bk = k
    }
  }
  if (best === undefined) throw new Error("max() arg is an empty sequence")
  return best
}

export function cmpKey(a: number | string | boolean | (number | string | boolean)[], b: number | string | boolean | (number | string | boolean)[]): number {
  const ka = Array.isArray(a) ? a : [a]
  const kb = Array.isArray(b) ? b : [b]
  for (let j = 0; j < Math.max(ka.length, kb.length); j++) {
    if (j >= ka.length) return -1
    if (j >= kb.length) return 1
    let x: number | string | boolean = ka[j]
    let y: number | string | boolean = kb[j]
    if (typeof x === "boolean") x = Number(x)
    if (typeof y === "boolean") y = Number(y)
    if (typeof x === "number" && typeof y === "number") {
      if (x !== y) return x < y ? -1 : 1
    } else if (x !== y) return String(x) < String(y) ? -1 : 1
  }
  return 0
}

/** sorted(seq, key=…): стійко, ключ — число чи кортеж. */
export function sorted<T>(items: Iterable<T>, key: (t: T) => number | string | boolean | (number | string | boolean)[] = (t) => t as unknown as number, reverse = false): T[] {
  const arr = [...items].map((t, i) => ({ t, i, k: key(t) }))
  arr.sort((p, q) => {
    const c = cmpKey(p.k, q.k)
    return (reverse ? -c : c) || p.i - q.i
  })
  return arr.map((e) => e.t)
}

export function sumOf<T>(items: Iterable<T>, f: (t: T) => number): number {
  let s = 0
  for (const t of items) s += f(t)
  return s
}
export const anyOf = <T>(items: Iterable<T>, f: (t: T) => unknown) => {
  for (const t of items) if (f(t)) return true
  return false
}
export const allOf = <T>(items: Iterable<T>, f: (t: T) => unknown) => {
  for (const t of items) if (!f(t)) return false
  return true
}

/** zip(a, b): до коротшого. */
export function zip<A, B>(a: readonly A[], b: readonly B[]): [A, B][] {
  const n = Math.min(a.length, b.length)
  const out: [A, B][] = []
  for (let i = 0; i < n; i++) out.push([a[i], b[i]])
  return out
}

/** Словник із типовим значенням (collections.defaultdict) — порядок ключів як у Python (порядок вставлення). */
export class DefaultMap<K, V> extends Map<K, V> {
  constructor(private make: () => V) {
    super()
  }
  at(k: K): V {
    let v = this.get(k)
    if (v === undefined) {
      v = this.make()
      this.set(k, v)
    }
    return v
  }
}

/** Python «%d» для цілого. */
export const pd = (n: number) => String(Math.trunc(n))
