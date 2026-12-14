/**
 * Книга розпізнавання Audiveris (.omr) — те, чого немає в його MusicXML.
 *
 * Темп. Audiveris 5.11 читає позначку темпу («Moderate disco ♩ = 100»), але не виводить її в MusicXML (у журналі
 * «Error visiting MetronomeInter … bpm1:100»): оркестрова партитура (власник 14.12.2026, ABBA «Dancing Queen–Waterloo
 * Encore», 20 сторінок) грала 5:17 у темпі за замовчуванням замість 3:50 — ♩ = 100, далі 150 і Allegro vivace. Беремо
 * позначки з книги: кожна система аркуша — свої такти (stack, зліва направо), позначка стоїть над тактом, з якого діє;
 * слова позначки й число після «=» — серед її слів (relation).
 *
 * Позначку, якої в книзі немає зовсім, беремо зі слів самого Tesseract (журнал Audiveris, omr-sheets.ts
 * AUDIVERIS_LOGBACK). «45 Bright shuffle ♩ = 150 ♫ = ♩³♪» над системою в «Waterloo» Tesseract читає одним рядком
 * з акцентами сусідніх тактів, у рядку трапляється «літера» завбільшки 395 пікселів (норма — до 128), і Audiveris
 * викидає рядок цілком: у книзі ні слів, ні метронома, «Waterloo» грав 100 замість 150 і рівними вісімками.
 *
 * Спільне для програми (desktop/src/main/omr.ts) і сайту.
 */
import { readZip } from "./musicxml-import"
import { instrumentChange, styleText, swingOf, wordTempo } from "./directions"

/**
 * Позначка темпу: такт від початку виведеного (з нуля), ударів за хвилину, слова («Moderate»). Без bpm — лише слова
 * («(Opt. accel. to) Allegro Vivace»): темп за словом грає програвач.
 */
export type TempoMark = { measure: number; bpm?: number; text?: string }
/** Позначка в конкретному файлі .mxl (file — номер серед повернених файлів, measure — такт у ньому з нуля). */
export type BookTempo = TempoMark & { file: number }

/** Слово Tesseract: текст, межі на аркуші (пікселі, як у книзі), упевненість 0…1. */
export type OcrWord = { value: string; x: number; y: number; w: number; h: number; conf: number }
/** Рядки слів Tesseract кожного аркуша: номер аркуша → рядки (слова зліва направо). */
export type OcrLines = Map<number, OcrWord[][]>

/**
 * Журнал слів Tesseract (omr-sheets.ts AUDIVERIS_LOGBACK: «#9 | abba#9 Beginning a line», «#9 |    TextWord{ "45"
 * bounds[3097,249,59,43] conf:0.91 …}»). Рядок починається записом «Beginning a line»; аркуш — з префікса (MDC SHEET)
 * чи з самого запису.
 */
export function parseOcrLog(log: string): OcrLines {
  const out: OcrLines = new Map()
  const current = new Map<number, OcrWord[]>()
  let last = 0
  for (const row of log.split(/\r?\n/)) {
    const tag = /^#(\d+)\s*\|/.exec(row)
    const begin = /#(\d+) Beginning a line/.exec(row)
    const sheet = tag ? Number(tag[1]) : begin ? Number(begin[1]) : last
    if (begin) {
      last = sheet
      const line: OcrWord[] = []
      current.set(sheet, line)
      const list = out.get(sheet)
      if (list) list.push(line)
      else out.set(sheet, [line])
      continue
    }
    const w = /TextWord\{ "(.*)" bounds\[(-?\d+),(-?\d+),(\d+),(\d+)\] conf:([\d.]+)/.exec(row)
    const line = current.get(sheet)
    if (w && line) line.push({ value: w[1].normalize("NFKC"), x: +w[2], y: +w[3], w: +w[4], h: +w[5], conf: +w[6] })
  }
  return out
}

/** Слова темпу й манери, які Tesseract часто читає з однією помилкою («Brlght») чи злитно («Brightshuffle»). */
const TEMPO_DICT = ["bright", "moderate", "moderately", "medium", "slowly", "steady", "shuffle", "swing", "straight", "disco", "ballad", "latin", "groove", "tempo", "allegro", "allegretto", "andante", "andantino", "moderato", "vivace", "presto", "adagio", "largo", "lento", "maestoso", "rubato"]

/** Відстань Левенштейна не більша за 1. */
function nearWord(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

/** Слово словника, до якого Tesseract помилився на літеру (від 5 літер), — або null. */
function dictWord(token: string): string | null {
  const t = token.toLowerCase()
  if (t.length < 5) return null
  return TEMPO_DICT.find((d) => nearWord(t, d)) ?? null
}

/** Виправити слова темпу: «Brlghtshuffle» → «Bright shuffle» (зберігаючи велику першу літеру). */
export function fixTempoWords(text: string): string {
  const cap = (d: string, like: string) => (/^\p{Lu}/u.test(like) ? d[0].toUpperCase() + d.slice(1) : d)
  return text
    .split(/\s+/)
    .map((token) => {
      if (TEMPO_DICT.includes(token.toLowerCase())) return token
      const one = dictWord(token)
      if (one) return cap(one, token)
      for (let i = 4; i <= token.length - 4; i++) {
        const left = TEMPO_DICT.includes(token.slice(0, i).toLowerCase()) ? token.slice(0, i).toLowerCase() : dictWord(token.slice(0, i))
        const right = TEMPO_DICT.includes(token.slice(i).toLowerCase()) ? token.slice(i).toLowerCase() : dictWord(token.slice(i))
        if (left && right) return `${cap(left, token)} ${right}`
      }
      return token
    })
    .join(" ")
}

/** Літери, які Tesseract ставить замість цифр після «=» («1so» → 150). */
const OCR_DIGITS: Record<string, string> = { l: "1", I: "1", i: "1", "|": "1", "!": "1", o: "0", O: "0", s: "5", S: "5", B: "8", Z: "2", z: "2", g: "9" }

/** Число після «=» у словах Tesseract («l.,=1so» → 150); поза 30…300 — немає. */
export function ocrBpm(text: string): number | undefined {
  const m = /=\s*([0-9lIi|!oOsSBZzg]{2,3})(?![\p{L}\d])/u.exec(text)
  if (!m) return undefined
  const n = Number([...m[1]].map((c) => OCR_DIGITS[c] ?? c).join(""))
  return n >= 30 && n <= 300 ? n : undefined
}

/**
 * Позначка темпу в рядку Tesseract: від першого слова темпу чи манери (styleText), разом із сусідніми словами (проміжок
 * до двох висот літер; ліворуч — лише слова, не номер у рамці) — слова до «=», число після нього. Сміття навколо
 * (акценти сусідніх тактів у тому ж рядку) лишається поза фразою.
 */
export function ocrTempo(words: OcrWord[]): { x: number; y: number; bottom: number; text: string; bpm?: number } | null {
  const sorted = [...words].sort((a, b) => a.x - b.x)
  const i = sorted.findIndex((w) => /\p{L}{3,}/u.test(w.value) && styleText(fixTempoWords(w.value)))
  if (i < 0) return null
  const gap = 2 * sorted[i].h
  let a = i
  while (a > 0 && sorted[a].x - (sorted[a - 1].x + sorted[a - 1].w) < gap && /\p{L}{2,}/u.test(sorted[a - 1].value)) a--
  let b = i
  while (b + 1 < sorted.length && sorted[b + 1].x - (sorted[b].x + sorted[b].w) < gap) b++
  const phrase = sorted.slice(a, b + 1)
  const eq = phrase.findIndex((w) => w.value.includes("="))
  const bpm = ocrBpm(phrase.map((w) => w.value).join(" "))
  const text = fixTempoWords(
    (eq >= 0 ? phrase.slice(0, eq) : phrase)
      .map((w) => w.value)
      .filter((v) => /\p{L}{2,}/u.test(v))
      .join(" "),
  )
  if (!text) return null
  const tempo = eq > 0 ? phrase.slice(0, eq) : phrase
  return { x: phrase[0].x, y: Math.min(...tempo.map((w) => w.y)), bottom: Math.max(...tempo.map((w) => w.y + w.h)), text, ...(bpm ? { bpm } : {}) }
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return m?.[1]
}

function unescapeXml(s: string): string {
  // NFKC: Tesseract повертає лігатури («shuﬄe» з «ﬂ»), а слова темпу шукаються звичайними літерами.
  return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").normalize("NFKC")
}

/** Ролі речень Audiveris, у яких буває позначка темпу; назви партій, слова пісні й акорди — ні. */
const DIRECTION_ROLES = new Set(["Direction", "UnknownRole"])
const OTHER_ROLES = new Set(["PartName", "Lyrics", "ChordName", "Number", "EndingNumber", "EndingText"])

/**
 * Позначки темпу словами без метронома. Audiveris читає їх як текст, а часто ще й як назву («Title»):
 * «“1812 Overture” [not shuffle feel]» і «(Opt. accel. to) Allegro Vivace» над тактом 109 «Dancing Queen – Waterloo».
 * Речення вказівки (Direction) — зі словами темпу чи манери (styleText); інші (назва) — лише зі словом темпу
 * («Allegro Vivace») чи з явним «рівно» (not shuffle): назва «Swing Low» свінгом не стає. Кілька речень над одним
 * тактом — одна позначка, згори вниз.
 */
function textTempos(block: string, stacks: { left: number; right: number }[]): { at: number; text: string }[] {
  const found: { at: number; y: number; text: string }[] = []
  // Один прохід: слова за id і зв'язки «речення → слово» (система буває на мегабайт XML).
  const wordById = new Map<string, { x: number; value: string }>()
  for (const w of block.matchAll(/<word\b([^>]*)>\s*<bounds\b([^>]*)>/g)) {
    const id = attr(w[1], "id")
    const value = unescapeXml(attr(w[1], "value") ?? "")
    const wx = Number(attr(w[2], "x"))
    if (id && value && Number.isFinite(wx)) wordById.set(id, { x: wx, value })
  }
  const members = new Map<string, string[]>()
  for (const r of block.matchAll(/<relation source="(\d+)" target="(\d+)"/g)) {
    if (!wordById.has(r[2])) continue
    const list = members.get(r[1])
    if (list) list.push(r[2])
    else members.set(r[1], [r[2]])
  }
  for (const sm of block.matchAll(/<sentence\b([^>]*)>\s*<bounds\b([^>]*)>/g)) {
    const role = attr(sm[1], "role") ?? ""
    const id = attr(sm[1], "id")
    if (!id || OTHER_ROLES.has(role)) continue
    const words = (members.get(id) ?? []).map((w) => wordById.get(w)!)
    if (!words.length) continue
    words.sort((a, b) => a.x - b.x)
    const text = words.map((w) => w.value).join(" ")
    const ok = DIRECTION_ROLES.has(role) ? styleText(text) : wordTempo(text) !== null || swingOf(text) === 0
    if (!ok) continue
    const x = words[0].x
    if (x < stacks[0].left - 1) continue
    let at = stacks.findIndex((s) => x < s.right)
    if (at < 0) at = stacks.length - 1
    found.push({ at, y: Number(attr(sm[2], "y")) || 0, text })
  }
  const out: { at: number; text: string }[] = []
  for (const f of found.sort((a, b) => a.at - b.at || a.y - b.y)) {
    const same = out.find((o) => o.at === f.at)
    if (same) same.text = `${same.text} ${f.text}`
    else out.push({ at: f.at, text: f.text })
  }
  return out
}

/**
 * Позначки темпу одного аркуша (XML аркуша з книги) і скільки в ньому тактів. ocr — рядки Tesseract цього аркуша
 * (parseOcrLog): позначка, якої в книзі немає, — з рядка над першим нотоносцем системи (ocrTempo).
 */
export function sheetTempos(xml: string, ocr?: OcrWord[][]): { marks: TempoMark[]; measures: number } {
  const marks: TempoMark[] = []
  let offset = 0
  const interline = Number(/<interline\b[^>]*\smain="([\d.]+)"/.exec(xml)?.[1]) || 20
  const found = (ocr ?? []).map(ocrTempo).filter((t): t is NonNullable<ReturnType<typeof ocrTempo>> => !!t)
  let prevBottom = 0
  const systemRe = /<system\b[^>]*>/g
  let sm: RegExpExecArray | null
  while ((sm = systemRe.exec(xml))) {
    const end = xml.indexOf("</system>", sm.index)
    if (end < 0) break
    const block = xml.slice(sm.index, end)
    systemRe.lastIndex = end
    const stacks = [...block.matchAll(/<stack\b[^>]*>/g)].map((m) => ({ left: Number(attr(m[0], "left")), right: Number(attr(m[0], "right")) }))
    if (!stacks.length) continue
    for (const mm of block.matchAll(/<metronome\b[^>]*>\s*<bounds\b[^>]*>/g)) {
      const id = attr(mm[0], "id")
      const x = Number(attr(mm[0].slice(mm[0].indexOf("<bounds")), "x"))
      if (!id || !Number.isFinite(x)) continue
      const words: { x: number; value: string }[] = []
      for (const r of block.matchAll(new RegExp(`<relation source="${id}" target="(\\d+)"`, "g"))) {
        const w = new RegExp(`<word\\b[^>]*\\sid="${r[1]}"[^>]*>\\s*<bounds\\b[^>]*>`).exec(block)
        if (!w) continue
        const value = unescapeXml(attr(w[0], "value") ?? "")
        const wx = Number(attr(w[0].slice(w[0].indexOf("<bounds")), "x"))
        if (value) words.push({ x: wx, value })
      }
      words.sort((a, b) => a.x - b.x)
      const eq = words.findIndex((w) => /^=$|=/.test(w.value))
      const number = (eq >= 0 ? words.slice(eq) : words).map((w) => /(\d{2,3})/.exec(w.value)?.[1]).find(Boolean)
      const bpm = Number(number)
      if (!(bpm >= 30 && bpm <= 300)) continue
      const text = (eq >= 0 ? words.slice(0, eq) : words.filter((w) => !/\d/.test(w.value)))
        .map((w) => w.value)
        .filter((v) => /\p{L}{2,}/u.test(v))
        .join(" ")
      // Такт: той, над яким стоїть початок позначки (лівіше першого такту — перший).
      let at = stacks.findIndex((s) => x < s.right)
      if (at < 0) at = stacks.length - 1
      marks.push({ measure: offset + at, bpm, ...(text ? { text } : {}) })
    }
    // Слова темпу без метронома — над тактом, де позначки з метрономом ще немає.
    for (const t of textTempos(block, stacks)) if (!marks.some((m) => m.measure === offset + t.at)) marks.push({ measure: offset + t.at, text: t.text })
    // Рядки Tesseract, яких у книзі немає: над першим нотоносцем системи (не вище за попередню), правіше назв партій.
    const staves = [...block.matchAll(/<staff\b[^>]*>\s*<lines>([\s\S]*?)<\/lines>/g)].map((m) => [...m[1].matchAll(/<point\b[^>]*\sy="([\d.]+)"/g)].map((q) => Number(q[1])))
    const top = staves.length ? Math.min(...staves[0]) : NaN
    const bottom = staves.length ? Math.max(...staves[staves.length - 1]) : NaN
    if (Number.isFinite(top)) {
      for (const t of found) {
        if (t.bottom > top + interline || t.y < prevBottom || top - t.bottom > 10 * interline || t.x < stacks[0].left - interline) continue
        let at = stacks.findIndex((q) => t.x < q.right)
        if (at < 0) at = stacks.length - 1
        const same = marks.find((m) => m.measure === offset + at)
        if (!same) marks.push({ measure: offset + at, ...(t.bpm ? { bpm: t.bpm } : {}), text: t.text })
        // Та сама позначка повніша в Tesseract: курсивне «disco» з «Moderate disco ♩ = 100» Audiveris до метронома не
        // взяв (лише «Moderate = 100») — а з нього хет грає диско (midi.ts discoOf).
        else if ((!same.bpm || !t.bpm || same.bpm === t.bpm) && t.text.length > (same.text?.length ?? 0) && t.text.toLowerCase().includes((same.text ?? "").toLowerCase()))
          same.text = t.text
      }
      prevBottom = bottom
    }
    offset += stacks.length
  }
  return { marks: marks.sort((a, b) => a.measure - b.measure), measures: offset }
}

/** Позначки темпу книги .omr на виведених аркушах sheets (по порядку виводу); такти — від початку виводу. */
export async function bookTempos(omr: Uint8Array, sheets: number[], ocr?: OcrLines): Promise<TempoMark[]> {
  return (await bookMarks(omr, sheets, ocr)).tempos
}

/**
 * Зміна інструмента словом над нотоносцем: «Piccolo» над третьою флейтою «Dancing Queen» (аркуш 9, такт 43) і «Flute»
 * над нею ж на аркуші 2. У MusicXML Audiveris цих слів немає, у книзі — теж (лише в журналі Tesseract), а флейтист
 * за ними бере пікколо (lib/nota/instruments.ts DOUBLINGS). part — партія MusicXML («P2»), staff — нотоносець партії
 * (з 1), measure — такт від початку виводу, time — момент у такті (частка цілої ноти), text — слово, як надруковано.
 */
export type InstrumentWord = { part: string; staff: number; measure: number; time: number; text: string }
/** Слово зміни інструмента в конкретному файлі .mxl (як BookTempo). */
export type BookWord = InstrumentWord & { file: number }

/** Партії систем кожного аркуша з book.xml: аркуш → системи → logical-id партій по порядку, як у XML аркуша. */
export function bookSystems(bookXml: string): Map<number, string[][]> {
  const out = new Map<number, string[][]>()
  const re = /<sheet\b[^>]*?(\/?)>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(bookXml))) {
    if (m[1]) continue
    const number = Number(attr(m[0], "number"))
    const end = bookXml.indexOf("</sheet>", m.index)
    if (end < 0) break
    const block = bookXml.slice(m.index, end)
    re.lastIndex = end
    const systems = [...block.matchAll(/<system\b[^>]*>([\s\S]*?)<\/system>/g)].map((s) => [...s[1].matchAll(/<part\b[^>]*\blogical-id="(\d+)"/g)].map((p) => p[1]))
    if (Number.isFinite(number) && systems.length) out.set(number, systems)
  }
  return out
}

function fraction(s: string | undefined): number {
  const m = /^\s*(-?\d+)(?:\s*\/\s*(\d+))?\s*$/.exec(s ?? "")
  return m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN
}

/** Слова рядка Tesseract, що разом — вказівка зміни інструмента («Piccolo», «To Picc.», «Muta in Flauto»), окремо від інших. */
function changeWords(line: OcrWord[], interline: number): { x: number; y: number; bottom: number; text: string }[] {
  const ws = [...line].filter((w) => w.conf >= 0.4).sort((a, b) => a.x - b.x)
  const gap = (a: OcrWord, b: OcrWord) => b.x - (a.x + a.w)
  const out: { x: number; y: number; bottom: number; text: string }[] = []
  for (let i = 0; i < ws.length; i++) {
    for (let k = Math.min(3, ws.length - i); k >= 1; k--) {
      const group = ws.slice(i, i + k)
      if (group.some((w, j) => j > 0 && gap(group[j - 1], w) > 1.5 * interline)) continue
      const text = group.map((w) => w.value).join(" ")
      if (instrumentChange(text) === undefined) continue
      // Частина довшого напису («Flute solo», «Piccolo Trumpet») — не зміна.
      const before = ws[i - 1]
      const after = ws[i + k]
      if ((before && gap(before, group[0]) < 1.5 * interline) || (after && gap(group[k - 1], after) < 1.5 * interline)) break
      out.push({ x: group[0].x, y: Math.min(...group.map((w) => w.y)), bottom: Math.max(...group.map((w) => w.y + w.h)), text })
      i += k - 1
      break
    }
  }
  return out
}

/**
 * Слова зміни інструмента одного аркуша: XML аркуша з книги, рядки Tesseract (ocr) і партії його систем із book.xml
 * (systems, bookSystems). Слово — над нотоносцем (низ слова не нижче за верх нотоносця більш як на інтервал і не вище
 * за нього більш як на чотири, верх — не вище за попередній нотоносець), правіше початку тактів системи (ліворуч —
 * назви партій: «Fl. 3 (Picc.)»). Момент — остання доля такту не правіше за початок слова з запасом в інтервал: слово
 * пишуть над першою нотою нового інструмента чи в паузах перед нею — раніше не біда, пізніше — перша нота не тим.
 */
export function sheetWords(xml: string, ocr: OcrWord[][] | undefined, systems: string[][] | undefined): { words: InstrumentWord[]; measures: number } {
  const words: InstrumentWord[] = []
  let offset = 0
  const interline = Number(/<interline\b[^>]*\smain="([\d.]+)"/.exec(xml)?.[1]) || 20
  const found = (ocr ?? []).flatMap((line) => changeWords(line, interline))
  let index = 0
  const systemRe = /<system\b[^>]*>/g
  let sm: RegExpExecArray | null
  while ((sm = systemRe.exec(xml))) {
    const end = xml.indexOf("</system>", sm.index)
    if (end < 0) break
    const block = xml.slice(sm.index, end)
    systemRe.lastIndex = end
    const parts = systems?.[index++]
    const stacks: { left: number; right: number; slots: { x: number; time: number }[] }[] = []
    const stackRe = /<stack\b[^>]*?(\/?)>/g
    let st: RegExpExecArray | null
    while ((st = stackRe.exec(block))) {
      const left = Number(attr(st[0], "left"))
      const right = Number(attr(st[0], "right"))
      const close = st[1] ? -1 : block.indexOf("</stack>", st.index)
      const body = close < 0 ? "" : block.slice(st.index, close)
      const slots = [...body.matchAll(/<slot\b[^>]*>/g)]
        .map((q) => ({ x: left + Number(attr(q[0], "x-offset")), time: fraction(attr(q[0], "time-offset")) }))
        .filter((q) => Number.isFinite(q.x) && Number.isFinite(q.time))
      stacks.push({ left, right, slots })
      if (close >= 0) stackRe.lastIndex = close
    }
    if (!stacks.length) continue
    // Нотоносці системи згори вниз: партія (за порядком у системі) і нотоносець у ній.
    const staves: { top: number; bottom: number; part: number; staff: number }[] = []
    const partStarts = [...block.matchAll(/<part\s[^>]*>/g)].map((q) => q.index ?? 0)
    partStarts.forEach((from, p) => {
      const body = block.slice(from, partStarts[p + 1] ?? block.length)
      let k = 0
      for (const s of body.matchAll(/<staff\b[^>]*>\s*<lines>([\s\S]*?)<\/lines>/g)) {
        const ys = [...s[1].matchAll(/<point\b[^>]*\sy="([\d.]+)"/g)].map((q) => Number(q[1]))
        if (ys.length) staves.push({ top: Math.min(...ys), bottom: Math.max(...ys), part: p, staff: ++k })
      }
    })
    staves.sort((a, b) => a.top - b.top)
    // Порядок партій аркуша й книги не збігся — краще без слова, ніж зміна не тій партії.
    if (parts && parts.length === partStarts.length && staves.length) {
      for (const w of found) {
        if (w.x < stacks[0].left - interline || w.x > stacks[stacks.length - 1].right) continue
        const j = staves.findIndex((s) => s.top >= w.bottom - interline)
        if (j < 0) continue
        const staff = staves[j]
        if (staff.top - w.bottom > 4 * interline || (j > 0 && w.y < staves[j - 1].bottom - interline / 2)) continue
        let at = stacks.findIndex((q) => w.x < q.right)
        if (at < 0) at = stacks.length - 1
        const time = stacks[at].slots.filter((q) => q.x <= w.x + interline).reduce((t, q) => Math.max(t, q.time), 0)
        words.push({ part: `P${parts[staff.part]}`, staff: staff.staff, measure: offset + at, time, text: w.text })
      }
    }
    offset += stacks.length
  }
  return { words: words.sort((a, b) => a.measure - b.measure || a.time - b.time), measures: offset }
}

/** Темп і слова зміни інструмента книги .omr на виведених аркушах sheets (по порядку виводу); такти — від початку виводу. */
export async function bookMarks(omr: Uint8Array, sheets: number[], ocr?: OcrLines): Promise<{ tempos: TempoMark[]; words: InstrumentWord[] }> {
  const wanted = new Set([...sheets.map((s) => `sheet#${s}/sheet#${s}.xml`), "book.xml"])
  const files = await readZip(omr, (name) => wanted.has(name))
  const book = files.get("book.xml")
  const systems = book ? bookSystems(new TextDecoder().decode(book)) : undefined
  const tempos: TempoMark[] = []
  const words: InstrumentWord[] = []
  let base = 0
  for (const s of sheets) {
    const bytes = files.get(`sheet#${s}/sheet#${s}.xml`)
    if (!bytes) continue
    const xml = new TextDecoder().decode(bytes)
    const { marks, measures } = sheetTempos(xml, ocr?.get(s))
    for (const m of marks) tempos.push({ ...m, measure: base + m.measure })
    // Слова — лише з журналом Tesseract і партіями систем із книги.
    if (ocr?.get(s) && systems?.get(s)) for (const w of sheetWords(xml, ocr.get(s), systems.get(s)).words) words.push({ ...w, measure: base + w.measure })
    base += measures
  }
  return { tempos, words }
}

/** Скільки тактів у MusicXML (у першій партії). */
export function measureCount(xml: string): number {
  const start = xml.indexOf("<part ")
  if (start < 0) return 0
  const end = xml.indexOf("</part>", start)
  return [...xml.slice(start, end < 0 ? undefined : end).matchAll(/<measure(?=[\s>])/g)].length
}

/** Позначки (темпу, слова) від початку виводу → по файлах (рухи, score.mvt1.mxl…), за кількістю тактів у кожному. */
export function placeTempos<T extends { measure: number }>(marks: T[], counts: number[], firstFile = 0): (T & { file: number })[] {
  const out: (T & { file: number })[] = []
  for (const m of marks) {
    let rest = m.measure
    for (let f = 0; f < counts.length; f++) {
      if (rest < counts[f]) {
        out.push({ ...m, measure: rest, file: firstFile + f })
        break
      }
      rest -= counts[f]
    }
  }
  return out
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/**
 * Вписати позначки темпу в MusicXML: на початок такту першої партії, надрукованої в цьому такті, як їх пише нотна
 * програма (слова + метроном). У партитурі оркестру порожні нотоносці системи не друкують (<staff-details
 * print-object="no">): у «Dancing Queen» флейти на першій сторінці немає. Такт такої партії імпорт зводить по
 * системах і замінює порожнім (omr-systems.ts) — темп, вписаний у нього, губився.
 */
export function withTempos(xml: string, marks: TempoMark[]): string {
  if (!marks.length) return xml
  // Партії: де починається кожен такт і чи надруковано партію в ньому (позначка діє з початку системи до наступної).
  const parts: { at: number[]; shown: boolean[] }[] = []
  const partRe = /<part\s[^>]*>/g
  let p: RegExpExecArray | null
  while ((p = partRe.exec(xml))) {
    const end = xml.indexOf("</part>", p.index)
    const stop = end < 0 ? xml.length : end
    const at: number[] = []
    const shown: boolean[] = []
    const re = /<measure(?=[\s>])[^>]*>/g
    re.lastIndex = p.index
    let m: RegExpExecArray | null
    let printed = true
    while ((m = re.exec(xml)) && m.index < stop) {
      const close = xml.indexOf("</measure>", m.index)
      const head = xml.slice(m.index, close < 0 || close > stop ? stop : close)
      const sd = /<staff-details\b[^>]*print-object="(yes|no)"/.exec(head)
      if (sd) printed = sd[1] === "yes"
      at.push(m.index + m[0].length)
      shown.push(printed)
    }
    parts.push({ at, shown })
    partRe.lastIndex = stop
  }
  if (!parts.length) return xml
  const inserts: { pos: number; dir: string }[] = []
  for (const mark of marks) {
    const part = parts.find((x) => x.shown[mark.measure]) ?? parts[0]
    const pos = part.at[mark.measure]
    if (pos === undefined) continue
    const words = mark.text ? `<direction-type><words>${escapeXml(mark.text)}</words></direction-type>` : ""
    if (!mark.bpm && !words) continue
    // Лише слова — вказівка для всієї системи (system="only-top"): імпорт бере її позначенням темпу.
    const dir = mark.bpm
      ? `<direction placement="above">${words}<direction-type><metronome><beat-unit>quarter</beat-unit>` +
        `<per-minute>${mark.bpm}</per-minute></metronome></direction-type><sound tempo="${mark.bpm}"/></direction>`
      : `<direction placement="above" system="only-top">${words}</direction>`
    inserts.push({ pos, dir })
  }
  let out = xml
  for (const x of inserts.sort((a, b) => b.pos - a.pos)) out = out.slice(0, x.pos) + x.dir + out.slice(x.pos)
  return out
}

/**
 * Вписати слова зміни інструмента (bookMarks) у MusicXML: вказівка над нотоносцем партії перед першою нотою такту,
 * з відступом (offset) до моменту слова, як її пише нотна програма. Імпорт кладе слово до події того моменту (txt) —
 * його видно над нотами, а програвач за ним бере інструмент (lib/nota/midi.ts). Партії чи такту немає, у такті
 * немає нот — слово пропускаємо.
 */
export function withWords(xml: string, words: InstrumentWord[]): string {
  const inserts: { pos: number; dir: string }[] = []
  for (const w of words) {
    const start = xml.search(new RegExp(`<part\\s[^>]*\\bid="${w.part.replace(/[^\w-]/g, "")}"`))
    if (start < 0) continue
    const stop = xml.indexOf("</part>", start)
    const re = /<measure(?=[\s>])[^>]*>/g
    re.lastIndex = start
    let m: RegExpExecArray | null
    let k = 0
    while ((m = re.exec(xml)) && (stop < 0 || m.index < stop) && k < w.measure) k++
    if (!m || k !== w.measure || (stop >= 0 && m.index >= stop)) continue
    const close = xml.indexOf("</measure>", m.index)
    const note = xml.indexOf("<note", m.index)
    if (note < 0 || (close >= 0 && note > close)) continue
    const divisions = [...xml.slice(start, note).matchAll(/<divisions>\s*(\d+)\s*<\/divisions>/g)].pop()?.[1]
    const offset = Math.round(w.time * 4 * (Number(divisions) || 1))
    const dir =
      `<direction placement="above"><direction-type><words>${escapeXml(w.text)}</words></direction-type>` +
      `${offset > 0 ? `<offset>${offset}</offset>` : ""}<staff>${w.staff}</staff></direction>`
    inserts.push({ pos: note, dir })
  }
  let out = xml
  for (const x of inserts.sort((a, b) => b.pos - a.pos)) out = out.slice(0, x.pos) + x.dir + out.slice(x.pos)
  return out
}
