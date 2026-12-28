/**
 * Слова — до нот: який склад під якою нотою, котрий це куплет, де приспів, хто автори.
 *
 * Рядок під нотоносцем — куплет цього нотоносця (номер — з «2.» на початку, інакше — за порядком рядків). Де інших слів
 * поруч немає — приспів одразу за кінцями куплетів (його друкують середнім рядком) чи спільний початок «1–5.» — співають
 * усі: ці слова продовжують перший куплет. Рядок над нотоносцем — свій текст верхнього голосу; під ним тоді — нижнього.
 * Склади ставимо на ноти зліва направо, жодного не міняючи місцями: відстань до ноти, розспів і зв'язані ноти — без
 * складу, зайвий склад — на ту саму ноту.
 */

import { syllabify } from "../../../lib/nota/syllables.ts"
import type { TimeSignature } from "../homr-web/homr/musicXmlGenerator.ts"
import type { EncodedSymbol, NoteExtra } from "../homr-web/homr/transformer/vocabulary.ts"
import { isBar, isTimed } from "./long-staffs.ts"
import { type Direction, directionsIn, tempoIn, type TempoMark } from "./marks.ts"
import type { Staff5, Syllable, TextRow, Zone } from "./words.ts"

/** above — надруковано над нотоносцем; under — другим рядком того самого куплета (свій текст нижнього голосу). */
export type Lyric = { verse: number; text: string; syllabic: "single" | "begin" | "middle" | "end"; extend: boolean; above?: boolean; under?: boolean }
/** Те, чого рушій нот не читає: слова під нотою, напис над нею, темп, акорд, місце на сторінці. */
export type Extra = { lyrics?: Lyric[]; words?: string; tempo?: NoteExtra["tempo"]; harmony?: string; x?: number }
/** Система великої партитури: x рисок між тактами (null — не зійшлись) і розмір, з якого вона починається. */
export type LargeSystem = { bars: number[] | null; time: TimeSignature | null }
export type Credits = { title?: string; lyricist?: string; composer?: string }

const VOWEL = /[аеёиоуыэюяіїєaeiouyàâäéèêëîïôöùûüœæ]/i
/** «б», «ж», «ль» — частки до слова перед ними; решта слів без голосної («в», «к», «с», «з», «й») — до слова за ними. */
const ENCLITIC = /^(б|ж|ль|бы|же|ли)$/i

/** Нота (чи акорд) нотоносця: де стоїть і чи тягнеться з попередньої. note — та, під якою слова; low — нота нижнього голосу. */
type Column = { x: number; note: EncodedSymbol; all: EncodedSymbol[]; held: boolean; sure: boolean; main: boolean; low: EncodedSymbol | null; lowHeld: boolean }

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

/** Ноти нотоносця по черзі; для пари нотоносців — лише свого. */
function columnsOf(s: Staff5): Column[] {
  const groups: EncodedSymbol[][] = []
  let chord = false
  for (const e of s.of.symbols) {
    if (e.rhythm === "chord") chord = true
    else {
      if (chord && groups.length) groups[groups.length - 1].push(e)
      else groups.push([e])
      chord = false
    }
  }
  const own = (e: EncodedSymbol) => e.rhythm.startsWith("note") && !e.rhythm.includes("G") && e.position.startsWith("lower") === (s.part === 1)
  const out: Column[] = []
  const open = [false, false]
  for (const g of groups) {
    const notes = g.filter(own)
    if (!notes.length) continue
    const voices = [notes.filter((e) => !e.position.endsWith("2")), notes.filter((e) => e.position.endsWith("2"))]
    const xs = notes.flatMap((e) => (e.imageCoordinates ? [e.imageCoordinates[0]] : []))
    out.push({ x: xs.length ? median(xs) : NaN, note: voices[0][0] ?? notes[0], all: notes, held: open[0], sure: false, main: voices[0].length > 0, low: voices[1][0] ?? null, lowHeld: open[1] })
    for (const [k, v] of voices.entries()) {
      const slurs = v.map((e) => e.slur).join(" ")
      if (slurs.includes("slurStop")) open[k] = false
      if (slurs.includes("slurStart")) open[k] = true
    }
  }
  return out
}

/** Ноти лише верхнього голосу (рядок над нотоносцем). */
const topOnly = (cols: Column[]) => cols.filter((c) => c.main)
/** Де над нотоносцем є свої слова верхнього голосу, рядок під ним — нижнього: його ноти там, а в решті місць — як завжди. */
const belowTop = (cols: Column[], [from, to]: [number, number]) =>
  cols.flatMap((c) => (c.x < from || c.x > to || !cols.some((k) => k.low && k.x >= from && k.x <= to) ? [c] : c.low ? [{ ...c, note: c.low, held: c.lowHeld }] : []))

/** Рушій пам'ятає місце ноти лише приблизно — точне дають знайдені головки: ноти й стовпчики головок — одне до одного по порядку. */
function settle(cols: Column[], s: Staff5) {
  const u = s.u
  const mid = (x: number, part: 0 | 1) => {
    const g = s.of.grid.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a))
    return (g[1 + part * 5] + g[5 + part * 5]) / 2
  }
  const pair = s.of.grid[0].length > 6
  const heads = s.of.heads.filter(([x, y]) => !pair || Math.abs(y - mid(x, s.part)) <= Math.abs(y - mid(x, s.part ? 0 : 1))).sort((a, b) => a[0] - b[0])
  const places: number[] = []
  let group: number[] = []
  for (const [i, [x]] of heads.entries()) {
    if (group.length && x - heads[i - 1][0] > 0.9 * u) {
      places.push(median(group))
      group = []
    }
    group.push(x)
  }
  if (group.length) places.push(median(group))
  const n = cols.length
  const m = places.length
  const SKIP_NOTE = 1.4
  const SKIP_PLACE = 1
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      if (!i && !j) best[i][j] = 0
      if (i) best[i][j] = Math.min(best[i][j], best[i - 1][j] + SKIP_NOTE)
      if (j) best[i][j] = Math.min(best[i][j], best[i][j - 1] + SKIP_PLACE)
      if (i && j) best[i][j] = Math.min(best[i][j], best[i - 1][j - 1] + (0.5 * Math.abs(cols[i - 1].x - places[j - 1])) / u)
    }
  const at = new Array<number>(n).fill(-1)
  for (let i = n, j = m; i && j; ) {
    if (best[i][j] === best[i - 1][j - 1] + (0.5 * Math.abs(cols[i - 1].x - places[j - 1])) / u) at[--i] = --j
    else if (best[i][j] === best[i - 1][j] + SKIP_NOTE) i--
    else j--
  }
  // Кілька нот без головки між двома певними: якщо вільних місць стільки ж — вони й є; інакше — порівну між сусідами.
  for (let i = 0; i < n; i++) {
    if (at[i] >= 0) {
      cols[i].x = places[at[i]]
      cols[i].sure = true
      continue
    }
    let k = i
    while (k < n && at[k] < 0) k++
    const a = i ? at[i - 1] : -1
    const b = k < n ? at[k] : m
    if (b - a - 1 === k - i) for (let q = i; q < k; q++) cols[q].x = places[a + 1 + q - i]
    else {
      const left = a >= 0 ? places[a] : Math.min(cols[i].x, (b < m ? places[b] : s.x1) - 2 * u * (k - i))
      const right = b < m ? places[b] : Math.max(cols[k - 1].x, left + 2 * u * (k - i))
      for (let q = i; q < k; q++) {
        const guess = cols[q].x
        const even = left + ((right - left) * (q - i + 1)) / (k - i + (b < m ? 1 : 0))
        cols[q].x = guess > left + 0.8 * u && guess < right - 0.8 * u && (q === i || guess > cols[q - 1].x + 0.8 * u) ? guess : even
      }
    }
    i = k - 1
  }
}

/** Склад, готовий стати під ноту: core — без приліпленого прийменника. */
type Item = Syllable & { core: number }

const glued = (a: Syllable | null, b: Syllable): Syllable => (a ? { ...a, text: `${a.text} ${b.text}`, x1: b.x1 } : b)

/** Слова без голосної — до сусіднього; надруковане без дефісів слово над кількома нотами — на склади. */
function itemsOf(list: Syllable[], cols: Column[], u: number): Item[] {
  const out: Item[] = []
  let wait: Syllable | null = null
  for (const [i, s] of list.entries()) {
    const word = s.text.replace(/[^\p{L}\p{N}]/gu, "")
    if (!VOWEL.test(word) && !/\d/.test(word) && !s.hyphen && word.length <= 2 && !(i && list[i - 1].hyphen)) {
      if (ENCLITIC.test(word) && out.length && !wait) {
        const last = out[out.length - 1]
        last.text += ` ${s.text}`
        last.x1 = s.x1
      } else if (i + 1 < list.length) wait = glued(wait, s)
      else if (out.length) out[out.length - 1].text += ` ${s.text}`
      else out.push({ ...s, core: s.x0 })
      continue
    }
    const pre = wait
    wait = null
    const parts = split(s, cols, u)
    for (const [k, p] of parts.entries()) out.push(pre && !k ? { ...p, text: `${pre.text} ${p.text}`, core: p.x0, x0: pre.x0 } : { ...p, core: p.x0 })
  }
  return out
}

function split(s: Syllable, cols: Column[], u: number): Syllable[] {
  const vowels = [...s.text].filter((c) => VOWEL.test(c)).length
  if (vowels < 2) return [s]
  const under = cols.filter((c) => !c.held && c.x > s.x0 - 0.4 * u && c.x < s.x1 + 0.6 * u).length
  if (under < 2) return [s]
  const parts = syllabify(s.text)
  while (parts.length > Math.max(under, 1)) parts.splice(-2, 2, parts.slice(-2).join(""))
  if (parts.length < 2) return [s]
  const out: Syllable[] = []
  let from = 0
  for (const [k, p] of parts.entries()) {
    const to = from + [...p].length
    const end = k === parts.length - 1
    out.push({ ...s, text: p, at: s.at.slice(from, to), x0: from ? (s.at[from - 1] + s.at[from]) / 2 : s.x0, x1: end ? s.x1 : (s.at[to - 1] + s.at[to]) / 2, hyphen: end ? s.hyphen : true, line: end && s.line })
    from = to
  }
  return out
}

/** Склади рядка → номери нот (той самий номер двічі — два склади на одній ноті); cost — у середньому на склад, у проміжках. */
function place(items: Item[], cols: Column[], u: number): { at: number[]; cost: number } {
  const n = items.length
  const m = cols.length
  if (!n || !m) return { at: [], cost: Infinity }
  const skip = cols.map((c, j) => (c.held ? 0.05 : 0.75) * (j ? 1 : 1))
  const sum = new Float64Array(m + 1)
  for (let j = 0; j < m; j++) sum[j + 1] = sum[j] + skip[j]
  const near = (i: number, j: number) => {
    const s = items[i]
    const x = cols[j].x
    const d = Math.min(Math.abs((s.x0 + s.x1) / 2 - x), Math.abs((s.core + s.x1) / 2 - x), Math.abs(s.core + 0.5 * u - x) + 0.35 * u) / u
    return d + Math.max(0, d - 2.5) * 2 + (cols[j].held ? 0.9 : 0)
  }
  const SAME = 3.2
  let prev = new Float64Array(m)
  const back: Int32Array[] = []
  for (let j = 0; j < m; j++) prev[j] = near(0, j) + 0.5 * sum[j]
  for (let i = 1; i < n; i++) {
    const cur = new Float64Array(m).fill(Infinity)
    const from = new Int32Array(m).fill(-1)
    // Найдешевше місце попереднього складу з урахуванням пропущених між ними нот.
    let best = Infinity
    let who = -1
    for (let j = 0; j < m; j++) {
      const same = prev[j] + SAME
      const step = best + sum[j]
      const c = near(i, j)
      if (step <= same) {
        cur[j] = c + step
        from[j] = who
      } else {
        cur[j] = c + same
        from[j] = j
      }
      if (prev[j] - sum[j + 1] < best) {
        best = prev[j] - sum[j + 1]
        who = j
      }
    }
    prev = cur
    back.push(from)
  }
  let end = 0
  let cost = Infinity
  for (let j = 0; j < m; j++) {
    const c = prev[j] + 0.5 * (sum[m] - sum[j + 1])
    if (c < cost) {
      cost = c
      end = j
    }
  }
  const at = new Array<number>(n)
  at[n - 1] = end
  for (let i = n - 1; i > 0; i--) at[i - 1] = back[i - 1][at[i]]
  // Наскільки склади справді під своїми нотами: пропущені ноти не рахуються (кінець куплету — один склад на всю систему).
  return { at, cost: at.reduce((sum, j, i) => sum + near(i, j) + (i && at[i - 1] === j ? 1 : 0), 0) / n }
}

const CHORUS = /^(при?пев|приспів|chorus|refrain|refr\.?|reff|cho\.)[\s:.]*$/i
const LABEL = /^(при?пев|приспів|куплет|запев|заспів|вступ|вступление|кода|интерлюдия|конец|solo|соло|хор|все|усі|chorus|refrain|verse|intro|outro|coda|fine|bridge|мост|міст)[\s:.\d]*$/i
const DYNAMICS = /^(p{1,4}|f{1,4}|m[pf]|s?fz?|fp|cresc\.?|dim\.?|rit\.?|a tempo|poco|molto|tr)$/i
const CHORD = /^[A-HСВАЕН](#|b|♭|♯|is|es)?(m|min|maj|dim|aug|sus|add|M|\+|-|°)?\d{0,2}(sus\d?|add\d+|maj\d?|\+|-|°)?(\/[A-H](#|b|♭|♯)?)?$/

const joined = (r: TextRow) => r.syllables.map((s) => s.text).join("")

/** «1» посеред англійських слів — це «I». */
const latin = (r: TextRow): TextRow => {
  const near = (s?: Syllable) => !!s && /[a-z]{2}/i.test(s.text)
  return !r.syllables.some((s, i) => i && /^[1l|]$/.test(s.text)) ? r : { ...r, syllables: r.syllables.map((s, i, all) => (i && /^[1l|]$/.test(s.text) && (near(all[i - 1]) || near(all[i + 1])) ? { ...s, text: "I" } : s)) }
}

/** Рядок починається з номера куплету: «1.», «2.- зи»; «1–5.» — спільний для кількох (номера не має). */
function verseOf(r: TextRow): { verse: number | null; list: Syllable[]; lead: boolean } {
  const [first, ...rest] = r.syllables
  const m = /^(\d{1,2})(\s*[–—-]\s*\d{1,2})?[.,:)]*(?:\s*[–—-])?$/.exec(first?.text.trim() ?? "")
  if (!m || !rest.length || Number(m[1]) < 1 || Number(m[1]) > 20) return { verse: null, list: r.syllables, lead: r.lead }
  // «1 – 5.» — два числа окремо.
  const range = /^\d{1,2}[.,:)]*$/.test(rest[0].text) && /[–—-]$/.test(first.text) && rest.length > 1
  return { verse: range || m[2] ? null : Number(m[1]), list: range ? rest.slice(1) : rest, lead: r.lead || (first.hyphen && !range) }
}

/** Рядок слів на своїх нотах. */
type Row = { verse: number | null; lead: boolean; base: number; items: Item[]; cols: Column[]; at: number[] }
/** Частина рядка (склади від from до to): спільна для всіх куплетів чи одного з них. */
type Part = { row: Row; from: number; to: number; common: boolean; verse: number }

/** Де рядок має слова: вузькі проміжки й проміжки всередині слова — закрито. */
function spansOf(items: Item[], u: number): [number, number][] {
  const out: [number, number][] = []
  for (const [i, s] of items.entries()) {
    const last = out[out.length - 1]
    if (last && (items[i - 1].hyphen || s.x0 - items[i - 1].x1 < 3.5 * u)) last[1] = s.x1
    else out.push([s.x0, s.x1])
  }
  return out
}

/** Рядки під одним нотоносцем → частини зі своїми куплетами. */
function partsOf(rows: Row[], u: number): Part[] {
  const spans = rows.map((r) => spansOf(r.items, u))
  const out: Part[] = []
  for (const [k, row] of rows.entries()) {
    const { items } = row
    const n = items.length
    const solo = items.map((s) => spans.every((list, q) => q === k || list.every(([a, b]) => (s.core + s.x1) / 2 < a - 0.8 * u || (s.core + s.x1) / 2 > b + 0.8 * u)))
    // Межа — лише між словами.
    const start = (i: number) => i === n || !i || !items[i - 1].hyphen
    let done = 0
    for (let i = 0; i < n; ) {
      if (!solo[i]) {
        i++
        continue
      }
      let a = i
      let b = i
      while (b < n && solo[b]) b++
      i = b
      while (a < b && !start(a)) a++
      while (b > a && !start(b)) b--
      // Рядок зі своїм номером, що просто починається раніше за інші, — свого куплету; один-два зайві склади — теж.
      if (b - a < (b === n || !a ? 2 : 3) && !(!a && b === n)) continue
      if (!a && row.verse !== null) continue
      if (a > done) out.push({ row, from: done, to: a, common: false, verse: 0 })
      out.push({ row, from: a, to: b, common: true, verse: 1 })
      done = b
    }
    if (done < n) out.push({ row, from: done, to: n, common: false, verse: 0 })
  }
  // Свої частини: за номером рядка, а без нього — наступний за рядком, що над ним у цьому ж місці.
  const over = (a: Part, b: Part) => {
    const at = (p: Part) => [p.row.items[p.from].x0, p.row.items[p.to - 1].x1]
    const [a0, a1] = at(a)
    const [b0, b1] = at(b)
    return Math.min(a1, b1) - Math.max(a0, b0) > 0
  }
  const own = out.filter((p) => !p.common).sort((a, b) => a.row.base - b.row.base)
  for (const [i, p] of own.entries()) {
    const above = own.slice(0, i).filter((q) => q.row !== p.row && over(p, q))
    p.verse = p.row.verse ?? Math.max(0, ...above.map((q) => q.verse)) + 1
  }
  return out
}

/** Під скількома з нот мають стояти склади, щоб це були слова пісні, а не вказівки (у партитурі оркестру). */
const SUNG = 0.5

/** Доля метронома: у 6/8 рахують чверть з крапкою (чи вісімку), у 2/2 — половинну. */
function beatOf(time: TimeSignature | null, bpm: number): NonNullable<NoteExtra["tempo"]>["beat"] {
  const [beats, unit] = (time ?? ["4", "4"]).map(Number)
  if (unit === 8 && beats > 3 && beats % 3 === 0) return bpm <= 130 ? "quarter." : "eighth"
  return unit === 2 && bpm <= 110 ? "half" : "quarter"
}

/** Слова всіх смуг — на ноти (symbol → слова) та назва й автори. large — системи великої партитури. */
export function attachWords(all: readonly Zone[], pageWidth: number, large: readonly LargeSystem[] | null = null): { extra: Map<EncodedSymbol, Extra>; credits: Credits } {
  const extra = new Map<EncodedSymbol, Extra>()
  const of = (e: EncodedSymbol) => {
    let x = extra.get(e)
    if (!x) extra.set(e, (x = {}))
    return x
  }
  const columns = new Map<Staff5, Column[]>()
  const cols = (s: Staff5) => {
    let c = columns.get(s)
    if (!c) {
      c = columnsOf(s)
      settle(c, s)
      columns.set(s, c)
      for (const k of c) if (k.sure) for (const e of k.all) of(e).x = (k.x * 10) / s.u
    }
    return c
  }
  // Останній склад кожного куплету партії: рядок наступної системи його продовжує.
  const open = new Map<string, Lyric>()
  // Де над нотоносцем стоять слова верхнього голосу.
  const top = new Map<Staff5, [number, number]>()
  /** Рядок слів → на ноти нотоносця; null — не слова цих нот (ремарка, номер сторінки). */
  const rowOf = (r: TextRow, list: Column[], u: number, limit: number): Row | null => {
    let { verse, list: syllables, lead } = verseOf(latin(r))
    // «Припев: Сла-ва…» — підпис у самому рядку.
    let word = ""
    for (let k = 0; k < Math.min(3, syllables.length - 1); k++) {
      word += syllables[k].text
      if (!CHORUS.test(word)) continue
      const x = syllables[k + 1].x0
      const note = list.find((c) => c.x > x - 1.5 * u)
      if (note) of(note.note).words = word.replace(/[\s:.]+$/, "")
      syllables = syllables.slice(k + 1)
      break
    }
    // Дефіс на початку, прочитаний літерою: «7. -бой?!».
    if (/^[-–—]\s*\p{L}/u.test(syllables[0].text)) {
      lead = true
      syllables = [{ ...syllables[0], text: syllables[0].text.replace(/^[-–—]\s*/, ""), at: syllables[0].at.slice(1) }, ...syllables.slice(1)]
    }
    // Довгий рядок, якому сама модель не вірить, — не слова: перевернутий відбиток зі звороту, обрізаний край.
    if (r.sure < 0.86 && syllables.reduce((n, s) => n + s.text.length, 0) >= 8) return null
    const items = itemsOf(syllables, list, u)
    // Поодинокі літери без голосної («Д») — прочитаний знак нот, а не слова.
    if (!items.some((s) => VOWEL.test(s.text)) && items.every((s) => s.text.replace(/\P{L}/gu, "").length < 2)) return null
    const { at, cost } = place(items, list, u)
    return at.length && cost <= limit ? { verse, lead, base: r.base, items, cols: list, at } : null
  }
  /** Частини рядків — складами на ноти; lane — який це рядок (над нотоносцем чи під ним). */
  const write = (staff: Staff5, rows: Row[], lane: "above" | "below") => {
    const parts = partsOf(rows, staff.u)
    for (const verse of new Set(parts.map((p) => p.verse))) {
      const key = `${staff.of.voice}.${staff.part}.${lane}.${verse}`
      let last = open.get(key) ?? null
      const list = parts.filter((p) => p.verse === verse).sort((a, b) => a.row.items[a.from].x0 - b.row.items[b.from].x0)
      for (const [k, p] of list.entries()) {
        // Слово з попередньої системи: дефіс там чи на початку цього рядка. Далі в системі частини починають нові слова.
        const lead = !p.from && p.row.lead
        let go = !k && (lead || last?.syllabic === "begin" || last?.syllabic === "middle")
        if (last && go && lead) last.syllabic = last.syllabic === "end" ? "middle" : last.syllabic === "single" ? "begin" : last.syllabic
        if (last && !go) last.syllabic = last.syllabic === "middle" ? "end" : last.syllabic === "begin" ? "single" : last.syllabic
        for (let i = p.from; i < p.to; i++) {
          const s = p.row.items[i]
          const cur: Lyric = { verse, text: s.text, syllabic: go ? (s.hyphen ? "middle" : "end") : s.hyphen ? "begin" : "single", extend: s.line }
          if (lane === "above") cur.above = true
          const e = of(p.row.cols[p.row.at[i]].note)
          ;(e.lyrics ??= []).push(cur)
          go = s.hyphen
          last = cur
        }
      }
      if (last) open.set(key, last)
    }
  }
  /** Вказівка — на ноту, біля якої стоїть. */
  const say = (staff: Staff5, d: Direction) => {
    const list = cols(staff)
    const note = list.find((c) => c.x > d.x - 1.5 * staff.u) ?? (d.under ? list[list.length - 1] : undefined)
    if (!note) return
    const e = of(note.note)
    e.words = e.words ? `${e.words} ${d.text}` : d.text
  }
  /** Темп — на знак першого нотоносця системи, з якого діє; напис над початком такту — на його перший знак, хоч би й пауза. */
  const beat = (staff: Staff5, m: TempoMark, u = staff.u) => {
    const system = large?.[staff.of.system]
    let time = system?.time ?? null
    const bars: { symbols: EncodedSymbol[]; time: TimeSignature | null }[] = [{ symbols: [], time }]
    let chord = false
    for (const s of staff.of.symbols) {
      const bar = bars[bars.length - 1]
      const t = /^timeSignature(\d+)\/(\d+)$/.exec(s.rhythm)
      if (t) bar.time = time = [t[1], t[2]]
      if (isTimed(s) && !chord) bar.symbols.push(s)
      chord = s.rhythm === "chord"
      if (isBar(s) && bar.symbols.length) bars.push({ symbols: [], time })
    }
    const filled = bars.filter((b) => b.symbols.length)
    if (!filled.length) return
    const x = m.x - 1.5 * staff.u
    const known = system?.bars && system.bars.length === filled.length - 1 ? system.bars : null
    const k = known ? known.filter((b) => b < m.x + staff.u).length : filled.findIndex((b) => b.symbols.some((s) => (s.imageCoordinates?.[0] ?? -Infinity) >= x))
    const bar = filled[k < 0 ? filled.length - 1 : k]
    const start = bar.symbols[0].imageCoordinates?.[0]
    const [left, right] = known ? [known[k - 1] ?? staff.x0, known[k] ?? staff.x1] : [start ?? 0, 0]
    const early = start === undefined || m.x < Math.max(start + 3 * u, left + 0.4 * (right - left))
    const at = early ? bar.symbols[0] : (bar.symbols.find((s) => (s.imageCoordinates?.[0] ?? -Infinity) >= x) ?? bar.symbols[0])
    const e = of(at)
    // «Più lento» — від темпу, що був: це вказівка, а не новий темп.
    if (m.text && !m.bpm && /^(più|meno)\s/i.test(m.text)) {
      e.words = e.words ? `${e.words} ${m.text}` : m.text
      return
    }
    const text = [e.tempo?.text, m.text].filter(Boolean).join(" ")
    const bpm = m.bpm ?? e.tempo?.bpm
    e.tempo = { ...(text ? { text } : {}), ...(bpm ? { bpm, beat: beatOf(bar.time, bpm) } : {}) }
  }
  // Темп і вказівки — окремо від слів пісні.
  const zones = all.map((z) => {
    const first = z.lower && z.upper?.of.system !== z.lower.of.system ? z.lower : null
    const biggest = z.rows.reduce((n, r) => Math.max(n, r.size), 0)
    let rows = z.rows.flatMap((r) => {
      // У пісеннику найбільший рядок угорі — назва; між системами ж слово темпу — радше слово пісні.
      if (!first || (!large && (r.size === biggest || r.sure < 0.75))) return [r]
      const t = tempoIn(r, !large)
      if (!t || (!large && z.upper && !t.mark.bpm && (t.rest.length || z.height - r.base > r.base - r.size || r.syllables.some((s) => s.hyphen)))) return [r]
      beat(first, t.mark)
      return t.rest.length ? [{ ...r, syllables: t.rest }] : []
    })
    const same = z.upper && z.lower && z.upper.of.system === z.lower.of.system
    const below = z.lower ?? null
    if (!large) {
      rows = rows.flatMap((r) => {
        const { found, rest } = directionsIn(r.syllables, r.size, true)
        if (!found.length || rest.length) return [r]
        for (const d of found) {
          const staff = same ? (d.under ? z.upper : z.lower) : z.upper && (d.under || !below || z.height - r.base > r.base - r.size) ? z.upper : below
          if (staff) say(staff, d)
        }
        return []
      })
      return { ...z, rows }
    }
    // Чи співає цей нотоносець: складів — під більшістю його нот.
    const strict = rows.map((r) => ({ r, ...directionsIn(r.syllables, r.size, true) }))
    const list = z.upper ? cols(z.upper) : []
    const under = new Set<number>()
    let count = 0
    for (const { r, rest } of strict) {
      const row = rest.length && list.length ? rowOf({ ...r, syllables: rest }, list, z.upper!.u, 3.2) : null
      if (!row) continue
      count += row.items.filter((s) => VOWEL.test(s.text) && !/\d/.test(s.text)).length
      for (const j of row.at) under.add(j)
    }
    const free = list.filter((c) => !c.held).length
    const sung = count >= 2 && under.size >= (count > 2 ? SUNG : 0.6) * free
    const parts = sung ? strict : rows.map((r) => ({ r, ...directionsIn(r.syllables, r.size, false) }))
    for (const { r, found } of parts)
      for (const d of found) {
        const under = d.under && z.upper && (!sung || !z.lower)
        const staff = under ? z.upper : z.lower
        // Далеко від нотоносця — напис не його (між ними нотоносець з однієї лінії, якого не знайдено).
        const away = under ? r.base - r.size : z.upper ? z.height - r.base : -r.base
        if (staff && away < 7 * staff.u && (same || !under || !z.lower)) say(staff, d)
      }
    // Над першою системою — назва й автори, а між нотоносцями інструментів слів немає.
    return { ...z, rows: !z.upper || sung ? parts.flatMap(({ r, rest }) => (rest.length ? [{ ...r, syllables: rest }] : [])) : [] }
  })
  const taken = new Set<TextRow>()
  for (const z of zones) {
    const rows = z.rows.filter((r) => {
      const text = joined(r)
      if (LABEL.test(text) && z.lower) label(z, r, text)
      return !LABEL.test(text) && !r.syllables.every((s) => DYNAMICS.test(s.text))
    })
    // Над нотоносцем (між системами): ближче до нижнього, ніж до верхнього, і справді складами під його ноти.
    if (z.lower && z.upper?.of.system !== z.lower.of.system) {
      const staff = z.lower
      const list = topOnly(cols(staff))
      const words = rows.flatMap((r) => {
        const gap = z.upper ? z.height - r.base : -r.base
        if (z.upper ? gap > r.base - r.size : gap > 7 * staff.u) return []
        if (r.syllables.filter((s) => s.hyphen).length + Number(r.lead) < (z.upper ? 1 : 2)) return []
        const row = list.length ? rowOf(r, list, staff.u, 2) : null
        if (!row) return []
        taken.add(r)
        return [row]
      })
      if (words.length) {
        write(staff, words, "above")
        const xs = words.flatMap((w) => [w.cols[w.at[0]].x, w.cols[w.at[w.at.length - 1]].x])
        const end = Math.max(...xs)
        // Верхній голос тягне останню ноту, нижній ще співає: до наступної верхньої без слів.
        const next = list.find((c) => c.x > end + 0.5 * staff.u && !c.held)
        top.set(staff, [Math.min(...xs) - 0.5 * staff.u, next ? next.x - 0.5 * staff.u : Infinity])
      }
    }
    if (z.upper) {
      const staff = z.upper
      const region = top.get(staff)
      const list = region ? belowTop(cols(staff), region) : cols(staff)
      if (!list.length) continue
      const words = rows.flatMap((r) => (taken.has(r) ? [] : (rowOf(r, list, staff.u, 3.2) ?? [])))
      // Під нижнім нотоносцем пари — слова баса: де вони йдуть за його нотами, а не за тенором, — на його голос.
      if (staff.part === 1 || zones.some((o) => o.upper && o.upper !== staff && o.upper.of.system === staff.of.system && o.upper.of.voice < staff.of.voice))
        for (const w of words) {
          const own = w.at.map((j) => w.cols[j])
          if (own.every((c) => c.low) && own.some((c) => !c.main)) w.cols = w.cols.map((c) => (c.low ? { ...c, note: c.low } : c))
        }
      write(staff, words, "below")
    }
  }
  // «Припев» над нотоносцем — напис над нотою, що стоїть за ним.
  function label(z: Zone, r: TextRow, text: string) {
    const c = cols(z.lower!)
    const x = r.syllables[0].x0
    const note = c.find((k) => k.x > x - 1.5 * z.lower!.u) ?? c[c.length - 1]
    if (note) of(note.note).words = text.replace(/[\s:.]+$/, "")
  }
  for (const s of new Set(zones.flatMap((z) => [z.upper, z.lower]))) if (s) cols(s)
  const head = zones[0]?.upper ? null : zones[0]
  return { extra, credits: creditsOf(head && { ...head, rows: head.rows.filter((r) => !taken.has(r)) }, pageWidth) }
}

export { CHORD, CHORUS }

/** Шапка сторінки: найбільший рядок — назва, ліворуч автор слів, праворуч — музики. */
function creditsOf(z: Zone | null | undefined, pageWidth: number): Credits {
  const rows = (z?.rows ?? []).filter((r) => r.sure > 0.75)
  if (!rows.length) return {}
  const out: Credits = {}
  const big = rows.reduce((a, b) => (b.size > a.size * 1.08 ? b : a))
  const text = (list: Syllable[]) => list.map((s) => s.text + (s.hyphen ? "-" : " ")).join("").replace(/\s+/g, " ").trim()
  // Велика дірка посередині: ліворуч одне, праворуч інше («Score … Назва … Songs by»).
  const apart = (r: TextRow) => {
    const groups: Syllable[][] = [[]]
    for (const s of r.syllables) {
      const g = groups[groups.length - 1]
      if (g.length && s.x0 - g[g.length - 1].x1 > 5 * r.size) groups.push([s])
      else g.push(s)
    }
    return groups
  }
  const letters = (g: Syllable[]) => g.reduce((n, s) => n + s.text.length, 0)
  const title = text(apart(big).reduce((a, b) => (letters(b) > letters(a) ? b : a))).replace(/^\d+\s*[а-гa-d]?\s*[.)]?\s+/i, "").replace(/\s*[.]$/, "")
  if (/\p{L}{2}/u.test(title)) out.title = title
  const put = (key: "lyricist" | "composer", t: string) => {
    const name = t.replace(/^[\s.,;:–-]+|[\s,;:–-]+$/g, "")
    if (/\p{L}/u.test(name)) out[key] = out[key] ? `${out[key]}; ${name}` : name
  }
  for (const r of rows) {
    if (r === big || r.base < big.base) continue
    for (const g of apart(r)) {
      const t = text(g)
      const right = (g[0].x0 + g[g.length - 1].x1) / 2 > 0.62 * pageWidth
      const both = /^(слова\s*(и|і|та)\s*музыка|слова\s*(и|і|та)\s*музика|words\s*(and|&)\s*music)[\s:.]*(?:by\b[\s:.]*)?(.*)$/i.exec(t)
      const poet = /^(сл(ова|\.)?|текст|вірші|стихи|words|lyrics|text)[\s:.]+(?:by\b[\s:.]*)?(.*)$/i.exec(t)
      const music = /^(муз(ыка|ика|\.)?|мелод(ия|ія)|music|composer|arr\.?|аранж\w*\.?)[\s:.]+(?:by\b[\s:.]*)?(.*)$/i.exec(t)
      const translated = /^(перевод|пер\.|переклад|translat\w*|русский текст|український текст)/i.test(t)
      if (both) {
        put("lyricist", both.at(-1)!)
        put("composer", both.at(-1)!)
      } else if (translated) put("lyricist", t)
      else if (/^arranged\s+by\b/i.test(t)) put("composer", t)
      else if (poet) put("lyricist", poet.at(-1)!)
      else if (music) put("composer", music.at(-1)!)
      // Ім'я (ініціали й прізвище), а не англійська назва гімну.
      else if (/\p{Lu}\.\s*(\p{Lu}\.\s*)*\p{Lu}/u.test(t)) put(right ? "composer" : "lyricist", t)
    }
  }
  return out
}
