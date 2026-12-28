/**
 * Написи біля нот, які не слова пісні: темп над системою («Moderate disco ♩ = 100»), прийом («pizz.», «arco»), зміна
 * інструмента («Piccolo»), «cresc.», «rit.». Без темпу програвач грав би звичайним, а «pizz.» і «cresc.» ставали б
 * складами пісні. Модель тексту самих знаків нот не знає: «♩ =» вона читає як «J –», — тож число темпу впізнаємо за
 * тим, що стоїть перед ним.
 */
import { instrumentChange, styleText } from "../../../lib/nota/directions.ts"
import { letterDistance } from "../../../lib/nota/score-names.ts"
import { fixTempoWords } from "../../../lib/nota/tempo-words.ts"
import type { Syllable, TextRow } from "./words.ts"

/** Напис темпу: де починається, слова й число ударів на хвилину. */
export type TempoMark = { x: number; text?: string; bpm?: number }
/** Вказівка словом: де починається; under — друкують під нотоносцем (гучність), а не над ним (прийом). */
export type Direction = { x: number; text: string; under: boolean }

const width = (r: TextRow) => r.size
const plain = (s: string) => s.replace(/[“”„"«»]/g, "").trim()

/**
 * Число ударів: «100», «.150», «66.» після «♩ =» (прочитаного як «J –», «d-», «=»). style — номер слова темпу в рядку
 * (−1 — немає), size — кегль: сам знак ноти модель часом не бачить зовсім, і від нього лишається тільки дірка між
 * словом темпу й числом — утричі-вчетверо ширша за пробіл («Bright shuffle      150»).
 */
function bpmIn(list: Syllable[], style: number, size: number): { at: number; bpm: number } | null {
  for (const [i, s] of list.entries()) {
    const m = /^([^\p{L}\d]*|[^\d]{0,5}[=~–-]+\s*)(\d{2,3})[.,)\]]*$/u.exec(s.text.trim())
    if (!m || (s.text.match(/\d+/g) ?? []).length !== 1) continue
    const bpm = Number(m[2])
    if (bpm < 30 || bpm > 300) continue
    // Перед числом — знак ноти, який модель читає як «J», «d», «o» з рискою чи крапкою; «p. 57» — номер сторінки.
    const before = m[1].trim() || (list[i - 1]?.text.trim() ?? "")
    if (/^[^\p{L}\d]*[=.~–-]+$/u.test(before) || /^[^\p{L}\d]*[JjdoOоО♩♪𝅗𝅥]{1,2}[\s.()]*[=~–-]*$/u.test(before)) return { at: m[1].trim() || !i ? i : i - 1, bpm }
    const hole = i ? s.x0 - list[i - 1].x1 : 0
    if (!m[1].trim() && style >= 0 && style < i && hole > 2 * size && hole < 6 * size && bpm >= 40 && bpm <= 240) return { at: i, bpm }
  }
  return null
}

/**
 * Темп у рядку: слово темпу чи манери з сусідніми словами й число після них. Решта рядка — номер у рамці ліворуч,
 * автор праворуч — лишається (rest). strict — нотний аркуш без оркестру: слово темпу має починати рядок.
 */
export function tempoIn(r: TextRow, strict: boolean): { mark: TempoMark; rest: Syllable[] } | null {
  const list = r.syllables
  const word = (s: Syllable) => fixTempoWords(plain(s.text).replace(/[-–]+$/, ""))
  const near = (a: Syllable, b: Syllable) => b.x0 - a.x1 < 3 * width(r)
  const first = list.findIndex((s) => /\p{L}{3,}/u.test(s.text) && styleText(word(s)))
  const beats = bpmIn(list, first, width(r))
  let [from, to] = [first, first]
  if (first >= 0) {
    while (from > 0 && near(list[from - 1], list[from]) && /\p{L}{2,}/u.test(list[from - 1].text)) from--
    while (to + 1 < list.length && near(list[to], list[to + 1]) && (!beats || to + 1 < beats.at)) to++
    if (strict && (from > 0 || to - from > 4)) return null
  } else if (!beats || (strict && beats.at > 1)) return null
  const mine = beats && (first < 0 || (beats.at > first && beats.at - to <= 2 && list[beats.at].x0 - list[to].x1 < 6 * width(r))) ? beats : null
  if (first < 0) [from, to] = [mine!.at, mine!.at]
  const words = first < 0 ? [] : list.slice(from, Math.min(to + 1, mine?.at ?? Infinity)).filter((s) => /[\p{L}]{2,}/u.test(s.text))
  const text = words.map(word).join(" ").replace(/\s+/g, " ").replace(/^pi[aàáuùúü]\s/i, "Più ").trim()
  const last = mine ? list.findIndex((s, i) => i >= mine.at && /\d{2,3}/.test(s.text)) : to
  // Далі в рядку — ще знаки нот («♫ = ♩³♪»): до великої дірки все це одна позначка.
  let end = last
  while (mine && end + 1 < list.length && list[end + 1].x0 - list[end].x1 < 6 * width(r) && !/\p{L}{4,}/u.test(list[end + 1].text)) end++
  return { mark: { x: list[from].x0, ...(text ? { text } : {}), ...(mine ? { bpm: mine.bpm } : {}) }, rest: [...list.slice(0, from), ...list.slice(end + 1)] }
}

/** Вказівки: як читається без розділових знаків → як пишеться; у другому списку — ті, що друкують під нотами. */
const ABOVE: Record<string, string> = {
  pizz: "pizz.",
  pizzicato: "pizz.",
  arco: "arco",
  div: "div.",
  divisi: "divisi",
  unis: "unis.",
  a2: "a2",
  solo: "solo",
  soli: "soli",
  tutti: "tutti",
  sord: "con sord.",
  consord: "con sord.",
  consordino: "con sord.",
  senzasord: "senza sord.",
  senzasordino: "senza sord.",
  rit: "rit.",
  ritard: "ritard.",
  ritardando: "ritard.",
  ritenuto: "ritenuto",
  rall: "rall.",
  rallentando: "rall.",
  accel: "accel.",
  accelerando: "accel.",
  atempo: "a tempo",
  menomosso: "meno mosso",
  piumosso: "più mosso",
  piccolo: "Piccolo",
  flute: "Flute",
  oboe: "Oboe",
  englishhorn: "English Horn",
  tamb: "Tamb.",
  tambourine: "Tambourine",
  shaker: "Shaker",
  shkr: "Shkr.",
  snaredrum: "Snare drum",
  bassdrum: "Bass drum",
  piatti: "Piatti",
  cymbals: "Cymbals",
  triangle: "Triangle",
}
const UNDER: Record<string, string> = {
  cresc: "cresc.",
  crescendo: "cresc.",
  dim: "dim.",
  diminuendo: "dim.",
  decresc: "decresc.",
  decrescendo: "decresc.",
}
const ALL = [...Object.keys(ABOVE), ...Object.keys(UNDER)]
/** Ці міняють темп на багато тактів уперед, тож вгадувати їх обережніше: «ALL» над голосами (співають усі) — не «rall.». */
const TEMPO = /^(rit|rall|accel|atempo|menomosso|piumosso)/

const bare = (s: string) => s.toLowerCase().replace(/(?<=[iz])2/g, "z").replace(/[^\p{L}\d]/gu, "")

/** Чи це вказівка: exact — лише точно так (серед слів пісні), інакше — з помилками розпізнавання («ctysc.», «izz.»). */
function directionOf(text: string, exact: boolean): string | null {
  const t = bare(text)
  if (t.length < 2) return null
  if (ALL.includes(t)) return t
  if (instrumentChange(text) !== undefined && t.length > 3) return t
  if (exact || /\d/.test(t)) return null
  if (/^d[il1]m[l1i]?$/.test(t)) return "dim"
  let best: string | null = null
  let least = Infinity
  for (const word of ALL) {
    if (TEMPO.test(word) && t[0] !== word[0]) continue
    const limit = word.length <= 3 ? 0 : word.length === 4 || (TEMPO.test(word) && word.length < 8) ? 1 : 2
    const d = letterDistance(t, word)
    if (d <= limit && d < least) {
      least = d
      best = word
    }
  }
  return best
}

const DYNAMIC = /^[(]?(p{1,4}|f{1,4}|m[pf]|s?fz?p?|fp)[-–.,)]*$/i

/** Вказівки й знаки гучності рядка — окремо, решта складів — окремо. */
export function directionsIn(list: readonly Syllable[], size: number, exact: boolean): { found: Direction[]; rest: Syllable[] } {
  const found: Direction[] = []
  const rest: Syllable[] = []
  for (let i = 0; i < list.length; ) {
    let taken = 0
    for (let n = Math.min(3, list.length - i); n && !taken; n--) {
      const part = list.slice(i, i + n)
      if (part.some((s, k) => k && s.x0 - part[k - 1].x1 > 2 * size)) continue
      const key = directionOf(part.map((s) => s.text).join(" "), exact)
      if (!key) continue
      found.push({ x: part[0].x0, text: ABOVE[key] ?? UNDER[key] ?? plain(part.map((s) => s.text).join(" ")), under: key in UNDER })
      taken = n
    }
    if (!taken) {
      const text = list[i].text.trim()
      if (!DYNAMIC.test(text) || (exact && !/^(p{1,4}|f{1,4}|m[pf])$/.test(text))) rest.push(list[i])
      taken = 1
    }
    i += taken
  }
  return { found, rest }
}
