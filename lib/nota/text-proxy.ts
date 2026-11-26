/**
 * Ширина тексту для Verovio.
 *
 * Verovio розставляє склади під нотами за шириною літер шрифту Times, але
 * знає ширини лише латиниці (ASCII) — кожну кириличну літеру рахує як «o».
 * Широкі «М», «ж», «ш», «ю» від цього наїжджали на сусідні склади, а
 * вузькі «і», «г» лишали дірки. Тому в MEI іде латинський «замінник» тієї
 * самої ширини, а після малювання в SVG повертається справжній текст
 * (restoreTexts). На екрані текст малюється шрифтом Tinos — він вільний і
 * має ті самі ширини, що й Times (див. app/globals.css).
 */

import { esc } from "./xml"

// Ширини в тисячних кегля: справжні (Times New Roman / Tinos) для літер, яких Verovio не знає.
const CYR = "абвгґдеєжзиіїйклмнопрстуфхцчшщьюяёъыэАБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯЁЪЫЭ’ʼ«»„“”—–…´"
const CYR_W = [
  444, 509, 472, 410, 351, 509, 444, 429, 691, 395, 535, 278, 278, 535, 486, 499, 633, 535, 500, 535, 500, 444, 437, 500, 648, 500, 535, 503, 770, 770, 456, 747,
  460, 444, 517, 672, 429, 722, 574, 667, 578, 450, 682, 611, 660, 896, 501, 722, 333, 333, 722, 667, 678, 889, 722, 722, 722, 556, 667, 611, 708, 790, 722, 722,
  650, 1009, 1009, 574, 1028, 667, 611, 706, 872, 660, 333, 333, 500, 500, 444, 444, 444, 1000, 500, 1000, 333,
]
const REAL = new Map([...CYR].map((c, i) => [c, CYR_W[i]]))

// Латинські літери з ширинами, як їх рахує Verovio (виміряно на Verovio 6.3).
const LOWER: [string, number][] = [
  ["i", 279],
  ["r", 333],
  ["s", 390],
  ["e", 444],
  ["n", 501],
  ["w", 674],
  ["m", 780],
]
const UPPER: [string, number][] = [
  ["I", 333],
  ["J", 390],
  ["P", 558],
  ["E", 612],
  ["O", 657],
  ["B", 669],
  ["D", 672],
  ["H", 684],
  ["A", 691],
  ["N", 696],
  ["M", 891],
  ["W", 946],
]
const pairs = (a: [string, number][], b: [string, number][]) => a.flatMap(([x, wx]) => b.map(([y, wy]) => [x + y, wx + wy] as [string, number]))
const LOWER_ALL = [...LOWER, ...pairs(LOWER, LOWER)]
const UPPER_ALL = [...UPPER, ...pairs(UPPER, LOWER)]

/** Латинський текст тієї ж ширини (для Verovio). ASCII лишається як є. */
export function widthProxy(text: string): string {
  let out = ""
  let debt = 0 // на скільки замінник поки що вужчий за справжній текст
  for (const ch of text) {
    if (ch.charCodeAt(0) < 0x7f) {
      out += ch
      continue
    }
    const real = REAL.get(ch)
    if (real == null) {
      // Латиниця з наголосом (é, ü) — як її основна літера; решту Verovio рахує як «o».
      const base = ch.normalize("NFD")[0]
      out += base && base.charCodeAt(0) < 0x7f ? base : "n"
      continue
    }
    const target = real + debt
    const list = ch !== ch.toLowerCase() ? UPPER_ALL : LOWER_ALL
    let best = list[0]
    for (const c of list) if (Math.abs(c[1] - target) < Math.abs(best[1] - target)) best = c
    out += best[0]
    debt = target - best[1]
  }
  return out
}

/** Чи потрібен замінник (є літери, яких Verovio не знає). */
export function needsProxy(text: string): boolean {
  for (const ch of text) if (ch.charCodeAt(0) >= 0x7f) return true
  return false
}

/**
 * Замінник для назви партії. Verovio не переносить наш ідентифікатор назви в
 * SVG, тож справжній текст шукаємо за самим замінником — він має бути
 * однозначним: при збігу з іншою назвою літери переставляються (ширина та сама).
 */
export function labelProxy(text: string, texts: Map<string, string>): string {
  let proxy = widthProxy(text)
  for (let k = 0; k < proxy.length; k++) {
    const known = texts.get(`label:${proxy}`)
    if (known == null || known === text) break
    proxy = proxy.slice(1) + proxy[0]
  }
  texts.set(`label:${proxy}`, text)
  return proxy
}

/**
 * Повернути справжні тексти в SVG від Verovio. Склади знаходимо за нашим
 * ідентифікатором (з великої «Y» — Verovio свої пише малими літерами), назви
 * партій — за текстом замінника.
 */
export function restoreTexts(svg: string, texts: Map<string, string>): string {
  if (!texts.size) return svg
  // Починаємо лише з потрібних груп: інакше збіг почався б із зовнішньої групи (куплету) і поглинув би склад.
  return svg.replace(
    /(<g\b(?=[^>]*(?:\bdata-id="Y|\bid="Y|\bclass="label))([^>]*)>(?:(?!<\/g>)[\s\S])*?<tspan\b[^>]*\bfont-size="[^"]*"[^>]*>)([^<]*)(<\/tspan>)/g,
    (all, head: string, attrs: string, text: string, tail: string) => {
      const id = attrs.match(/\b(?:data-id|id)="(Y[^"]+)"/)?.[1]
      const real = id ? texts.get(id) : /\bclass="label(?:Abbr)?"/.test(attrs) ? texts.get(`label:${text}`) : undefined
      return real == null ? all : head + esc(real) + tail
    },
  )
}
