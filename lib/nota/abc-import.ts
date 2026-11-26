/**
 * ABC → Nota. ABC — нотний запис текстом; ним набрані 351 гімн Open Hymnal
 * і наші файли .abc у «Нотах». Розуміє те, що буває в гімнах і народних
 * мелодіях: заголовки (T, C, M, L, Q, K з ключем і ладом, V), кілька голосів
 * (зокрема два на одному нотоносці за %%score), ноти з октавами й знаками
 * (знак діє до кінця такту), тривалості, крапковий ритм > <, акорди [CEG],
 * тріолі (3, ліги - і фразувальні ( ), паузи z/x/Z, повтори |: :| і вольти
 * [1 [2, буквені акорди "Am", динаміку й фермати !f! !fermata! H, форшлаги {g},
 * зміни [K:] [M:] [L:] посеред нот і слова w: (кілька рядків — кілька куплетів).
 */

import {
  type Frac,
  frac,
  add,
  mul,
  cmp,
  ZERO,
  formatDur,
  durOfValue,
  formatPitch,
  keyAlter,
  measureLength,
  parseTime,
  type Pitch,
} from "./music"
import { alignedDurations } from "./edit"
import { navigationOf, type Navigation } from "./directions"
import { eventId } from "./score"
import type { Articulation, Clef, NotaDoc, NotaEvent, NotaMeasure, NotaPart, NoteEvent, RestEvent, TupletEvent } from "./types"
import { NOTA_VERSION } from "./types"

/** Номери й назви мелодій у файлі (у збірці їх може бути багато). */
export function listAbcTunes(text: string): { index: number; x: string; title: string }[] {
  const out: { index: number; x: string; title: string }[] = []
  let cur: { index: number; x: string; title: string } | null = null
  for (const line of text.split(/\r?\n/)) {
    const x = /^X:\s*(.*)$/.exec(line)
    if (x) {
      cur = { index: out.length, x: x[1].trim(), title: "" }
      out.push(cur)
      continue
    }
    const t = /^T:\s*(.*)$/.exec(line)
    if (t && cur && !cur.title) cur.title = t[1].trim()
  }
  return out
}

const MODES: Record<string, number> = { maj: 0, ion: 0, "": 0, m: -3, min: -3, aeo: -3, dor: -2, phr: -4, lyd: 1, mix: -1, loc: -5 }
const TONIC_FIFTHS: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, F: -1 }

type KeyInfo = { key: number; mode: "major" | "minor"; clef?: Clef; explicit: Map<string, number> }

function parseKey(text: string): KeyInfo {
  const explicit = new Map<string, number>()
  let t = text.trim()
  let clef: Clef | undefined
  const clefM = /\b(?:clef=)?(treble-8|treble|bass|alto|tenor|perc|none)\b/i.exec(t)
  if (clefM) {
    clef = clefOf(clefM[1])
    t = t.replace(clefM[0], "").trim()
  }
  t = t.replace(/\b(?:middle|transpose|octave|stafflines|t|m)=\S+/gi, "").trim()
  if (!t || /^none$/i.test(t) || /^Hp$/i.test(t)) return { key: 0, mode: "major", clef, explicit }
  const m = /^([A-G])([#b]?)\s*([A-Za-z]*)\s*(.*)$/.exec(t)
  if (!m) return { key: 0, mode: "major", clef, explicit }
  let key = TONIC_FIFTHS[m[1]] + (m[2] === "#" ? 7 : m[2] === "b" ? -7 : 0)
  const modeWord = m[3].toLowerCase().slice(0, 3)
  const shift = MODES[modeWord] ?? MODES[m[3]] ?? 0
  key += shift
  // Додаткові знаки після тональності: ^f _b =c
  for (const acc of m[4].matchAll(/(\^\^|\^|__|_|=)([a-gA-G])/g)) {
    explicit.set(acc[2].toUpperCase(), acc[1] === "^" ? 1 : acc[1] === "^^" ? 2 : acc[1] === "_" ? -1 : acc[1] === "__" ? -2 : 0)
  }
  return { key: Math.max(-7, Math.min(7, key)), mode: modeWord === "m" || modeWord === "min" || modeWord === "aeo" ? "minor" : "major", clef, explicit }
}

function clefOf(name: string): Clef {
  const n = name.toLowerCase()
  if (n === "bass") return "F"
  if (n === "alto") return "C3"
  if (n === "tenor") return "C4"
  if (n === "treble-8") return "G8"
  if (n === "perc") return "perc"
  return "G"
}

function parseFrac(text: string, fallback: Frac): Frac {
  const m = /^\s*(\d+)\s*\/\s*(\d+)/.exec(text)
  if (m) return frac(Number(m[1]), Number(m[2]))
  return fallback
}

type Mark = {
  dyn?: string
  art: Articulation[]
  hp?: "<" | ">" | "!"
  txt?: string
  h?: string
  /** Педаль: !ped! — натиснути, !ped-up! — відпустити. */
  ped?: "d" | "u"
  /** Тремоло: !trem1!…!trem4! (ABC 2.2). */
  trem?: number
  /** Октавна лінія, що діє на ноті (!8va(! … !8va)!). */
  ott?: number
  /** Аплікатура (!1! … !5!) — для верхньої ноти. */
  fing?: string
}

/** Подія під час розбору (до розкладання на такти). */
type Item = {
  kind: "note" | "rest" | "space"
  pitches: Pitch[]
  dur: Frac
  written: Frac
  tieOut: boolean
  slurStart: number
  slurEnd: number
  grace: boolean
  tuplet?: { id: number; p: number; q: number }
  mark: Mark
  lyric?: (string | null)[]
  /** Рядок нот, у якому стоїть подія (для слів w:). */
  line: number
  /** Де в тексті ABC записана подія (номер символу) — щоб підсвічувати ноти, намальовані abcjs. */
  at?: number
}

type Bar = {
  items: Item[]
  repStart?: boolean
  repEnd?: boolean
  ending?: number[]
  bar?: NotaMeasure["bar"]
  key?: KeyInfo
  time?: string
  lineBreak?: boolean
  /** Переходи й мітки такту (п. 67): !segno!, !D.S.alfine!, "^Fine"… */
  nav?: Navigation
}

type VoiceState = {
  id: string
  name: string
  clef: Clef
  bars: Bar[]
  cur: Bar
  unit: Frac
  /** Розмір, що діє зараз (для рисок у кінці рядка). */
  meter: string
  key: KeyInfo
  /** Знаки, що діють до кінця такту: "C4" → альтерація. */
  barAcc: Map<string, number>
  /** Ноти рядка — для w:. */
  lineNotes: Map<number, Item[]>
}

export type AbcImportOptions = { tune?: number }

export function importAbc(text: string, opts: AbcImportOptions = {}): NotaDoc {
  // Лише одна мелодія: за номером у файлі.
  const lines = text.replace(/\r\n?/g, "\n").split("\n")
  // Де починається кожен рядок у вихідному тексті (\r\n — два символи): позиції нот рахуються саме в ньому.
  const lineStarts = [0]
  for (let k = 0; k < text.length; k++) {
    if (text[k] === "\r") {
      if (text[k + 1] === "\n") k++
      lineStarts.push(k + 1)
    } else if (text[k] === "\n") lineStarts.push(k + 1)
  }
  const starts = lines.flatMap((l, i) => (/^X:/.test(l) ? [i] : []))
  const which = opts.tune ?? 0
  const from = starts.length ? starts[Math.min(which, starts.length - 1)] : 0
  const to = starts.length > which + 1 ? starts[which + 1] : lines.length
  const tune = lines.slice(from, to)

  const titles: string[] = []
  const meta: NotaDoc["meta"] = { title: "" }
  let meter = "4/4"
  let unit: Frac | null = null
  let tempo: { bpm?: number; beat?: string; text?: string } | undefined
  let key: KeyInfo = { key: 0, mode: "major", explicit: new Map() }
  const voiceDefs = new Map<string, { name: string; clef?: Clef }>()
  const voiceOrder: string[] = []
  let scoreSpec = ""
  let bodyStart = tune.length

  for (let i = 0; i < tune.length; i++) {
    const l = tune[i]
    const f = /^([A-Za-z]):\s*(.*)$/.exec(l)
    if (/^%%(score|staves)\b/.test(l)) {
      scoreSpec = l.replace(/^%%(score|staves)\s*/, "")
      continue
    }
    if (!f) continue
    const [, k, v] = f
    if (k === "T") titles.push(v.trim())
    else if (k === "C") meta.composer = meta.composer ? `${meta.composer}, ${v.trim()}` : v.trim()
    else if (k === "M") meter = v.trim()
    else if (k === "L") unit = parseFrac(v, frac(1, 8))
    else if (k === "Q") tempo = parseTempo(v)
    else if (k === "S" || k === "O") meta.source = [meta.source, v.trim()].filter(Boolean).join("; ")
    else if (k === "V") defineVoice(v, voiceDefs, voiceOrder)
    else if (k === "K") {
      key = parseKey(v)
      bodyStart = i + 1
      break
    }
  }
  meta.title = titles[0] || "Без назви"
  if (titles[1]) meta.subtitle = titles[1]
  const timeText = meterText(meter)
  const ts = parseTime(timeText)
  const L = unit ?? (ts.beats / ts.unit < 0.75 ? frac(1, 16) : frac(1, 8))

  const voices = new Map<string, VoiceState>()
  const getVoice = (id: string): VoiceState => {
    let v = voices.get(id)
    if (!v) {
      const def = voiceDefs.get(id)
      v = {
        id,
        name: def?.name ?? "",
        clef: def?.clef ?? key.clef ?? "G",
        bars: [],
        cur: { items: [] },
        unit: L,
        meter: timeText,
        key: { ...key, explicit: new Map(key.explicit) },
        barAcc: new Map(),
        lineNotes: new Map(),
      }
      voices.set(id, v)
      if (!voiceOrder.includes(id)) voiceOrder.push(id)
    }
    return v
  }
  let voice = getVoice(voiceOrder[0] ?? "1")
  let lineNo = 0
  let lastMusicLine = -1
  let verseInLine = 0
  let tupletSeq = 0

  for (let i = bodyStart; i < tune.length; i++) {
    let l = tune[i]
    if (/^\s*%/.test(l) && !/^%%/.test(l)) continue
    if (/^%%/.test(l)) continue
    const f = /^([A-Za-z]):\s*(.*)$/.exec(l)
    if (f) {
      const [, k, v] = f
      if (k === "w") {
        if (lastMusicLine >= 0) assignWords(voice, lastMusicLine, v, verseInLine++)
        continue
      }
      if (k === "W") continue
      if (k === "V") {
        const id = defineVoice(v, voiceDefs, voiceOrder)
        voice = getVoice(id)
        const def = voiceDefs.get(id)
        if (def?.clef) voice.clef = def.clef
        if (def?.name) voice.name = def.name
        continue
      }
      if (k === "K") {
        voice.key = parseKey(v)
        voice.cur.key = voice.key
        continue
      }
      if (k === "M") {
        voice.cur.time = meterText(v)
        continue
      }
      if (k === "L") {
        voice.unit = parseFrac(v, voice.unit)
        continue
      }
      if (k === "Q") continue
      if (/^[A-Za-z]$/.test(k) && k !== "|") continue
    }
    // Рядок нот.
    l = l.replace(/%.*$/, "")
    if (!l.trim()) continue
    // [V:x] на початку рядка
    const inlineVoice = /^\s*\[V:\s*([^\]\s]+)[^\]]*\]/.exec(l)
    let base = lineStarts[from + i] ?? 0
    if (inlineVoice) {
      voice = getVoice(inlineVoice[1])
      l = l.slice(inlineVoice[0].length)
      base += inlineVoice[0].length
    }
    lineNo++
    lastMusicLine = lineNo
    verseInLine = 0
    tupletSeq = parseMusic(l, voice, lineNo, tupletSeq, base)
    const continued = /\\\s*$/.test(l)
    if (voice.cur.time) voice.meter = voice.cur.time
    // Кінець рядка без риски, коли такт уже повний, — теж риска (так записані збірки Essen).
    if (!continued && voice.cur.items.length && voice.meter !== "free" && cmp(barLength(voice.cur), measureLength(parseTime(voice.meter))) >= 0) closeBar(voice)
    if (!continued && voice.cur.items.length === 0 && voice.bars.length) voice.bars[voice.bars.length - 1].lineBreak = true
  }
  for (const v of voices.values()) if (v.cur.items.length || v.cur.repEnd) closeBar(v)

  return build(meta, voices, voiceOrder, scoreSpec, key, timeText, tempo)
}

function meterText(m: string): string {
  const t = m.trim()
  if (t === "C") return "C"
  if (t === "C|") return "C|"
  if (/^none$/i.test(t) || !t) return "free"
  const x = /^(\d+(?:\+\d+)*)\s*\/\s*(\d+)/.exec(t)
  if (!x) return "4/4"
  const beats = x[1].split("+").reduce((n, s) => n + Number(s), 0)
  return `${beats}/${x[2]}`
}

function parseTempo(v: string): { bpm?: number; beat?: string; text?: string } {
  const text = /"([^"]*)"/.exec(v)?.[1]
  const m = /(\d+)\s*\/\s*(\d+)\s*=\s*(\d+)/.exec(v)
  if (m) {
    const d = durOfValue(frac(Number(m[1]), Number(m[2])))
    return { bpm: Number(m[3]), beat: d ? formatDur(d) : "4", ...(text ? { text } : {}) }
  }
  const n = /^\s*(\d+)\s*$/.exec(v.replace(/"[^"]*"/, ""))
  if (n) return { bpm: Number(n[1]), beat: "4", ...(text ? { text } : {}) }
  return text ? { text } : {}
}

function defineVoice(v: string, defs: Map<string, { name: string; clef?: Clef }>, order: string[]): string {
  const id = v.trim().split(/\s+/)[0] ?? "1"
  const name = /(?:name|nm)="([^"]*)"/.exec(v)?.[1] ?? /(?:name|nm)=(\S+)/.exec(v)?.[1]
  const clefM = /clef=(\S+)/.exec(v)?.[1] ?? /\b(bass|treble|alto|tenor|treble-8)\b/.exec(v.replace(/(?:name|nm)="[^"]*"/, ""))?.[1]
  const prev = defs.get(id)
  defs.set(id, { name: name ?? prev?.name ?? "", clef: clefM ? clefOf(clefM.replace(/[^a-z-8]/gi, "")) : prev?.clef })
  if (!order.includes(id)) order.push(id)
  return id
}

function closeBar(v: VoiceState, next: Partial<Bar> = {}) {
  v.bars.push(v.cur)
  v.cur = { items: [], ...next }
  v.barAcc = new Map()
}

const DYN = new Set(["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sfz", "sf", "fp"])

/** Декорації ABC для переходів (стандарт 2.1 і abcm2ps): !segno!, !D.S.alfine!, !dacoda! — «To Coda». */
const NAV_DECO: Record<string, Navigation> = {
  segno: { segno: true },
  coda: { coda: true },
  fine: { fine: true },
  dacoda: { toCoda: true },
  "D.C.": { jump: "D.C." },
  dacapo: { jump: "D.C." },
  "D.S.": { jump: "D.S." },
  "D.C.alfine": { jump: "D.C. al Fine" },
  "D.C.alcoda": { jump: "D.C. al Coda" },
  "D.S.alfine": { jump: "D.S. al Fine" },
  "D.S.alcoda": { jump: "D.S. al Coda" },
}

/**
 * Перехід чи мітка — до такту. Сеньо й кода стоять на початку такту — поточного; Fine, «To Coda» й
 * D.C./D.S. — наприкінці: записані одразу після риски (такт ще порожній) — до попереднього такту.
 */
function addNav(v: VoiceState, nav: Navigation) {
  const right = !!(nav.jump || nav.fine || nav.toCoda)
  const bar = right && !v.cur.items.length && v.bars.length ? v.bars[v.bars.length - 1] : v.cur
  bar.nav = { ...bar.nav, ...nav }
}

/** Рядок нот одного голосу. Повертає лічильник тріолей. */
function parseMusic(src: string, v: VoiceState, lineNo: number, tupletSeq: number, base = 0): number {
  let i = 0
  let mark: Mark = { art: [] }
  /** Октавна лінія, що триває: !8va(! … !8va)! — 1, !8vb(! — −1, !15ma(! — 2. */
  let ottava = 0
  let slurOpen = 0
  let tuplet: { id: number; p: number; q: number; left: number } | null = null
  let broken: { factor: Frac } | null = null
  let grace = false
  const notes = v.lineNotes.get(lineNo) ?? []
  v.lineNotes.set(lineNo, notes)

  const push = (item: Item) => {
    if (broken && item.kind !== "space") {
      item.dur = mul(item.dur, broken.factor)
      item.written = mul(item.written, broken.factor)
      broken = null
    }
    if (tuplet && !item.grace) {
      item.tuplet = { id: tuplet.id, p: tuplet.p, q: tuplet.q }
      item.dur = mul(item.written, frac(tuplet.q, tuplet.p))
      if (--tuplet.left <= 0) tuplet = null
    }
    v.cur.items.push(item)
    if (item.kind === "note" && !item.grace) notes.push(item)
  }

  const readLength = (): Frac => {
    const m = /^(\d*)(\/*)(\d*)/.exec(src.slice(i))!
    i += m[0].length
    let num = m[1] ? Number(m[1]) : 1
    let den = 1
    if (m[2]) {
      den = m[3] ? Number(m[3]) : 2 ** m[2].length
      if (m[3] && m[2].length > 1) den = Number(m[3]) * 2 ** (m[2].length - 1)
    }
    if (!num) num = 1
    return mul(v.unit, frac(num, den))
  }

  const readPitch = (): Pitch | null => {
    const m = /^(\^\^|\^|__|_|=)?([A-Ga-g])([',]*)/.exec(src.slice(i))
    if (!m) return null
    i += m[0].length
    const letter = m[2]
    const step = "CDEFGAB".indexOf(letter.toUpperCase())
    let octave = letter === letter.toUpperCase() ? 4 : 5
    for (const c of m[3]) octave += c === "'" ? 1 : -1
    const lineKey = `${letter.toUpperCase()}${octave}`
    let alter: number
    if (m[1] !== undefined) {
      alter = m[1] === "^" ? 1 : m[1] === "^^" ? 2 : m[1] === "_" ? -1 : m[1] === "__" ? -2 : 0
      v.barAcc.set(lineKey, alter)
    } else if (v.barAcc.has(lineKey)) alter = v.barAcc.get(lineKey)!
    else if (v.key.explicit.has(letter.toUpperCase())) alter = v.key.explicit.get(letter.toUpperCase())!
    else alter = keyAlter(v.key.key, step)
    return { step, alter, octave }
  }

  while (i < src.length) {
    const c = src[i]
    const rest = src.slice(i)
    if (c === " " || c === "\t" || c === "`" || c === "\\") {
      i++
      continue
    }
    // Такти й повтори.
    const bar = /^(\[\||\|\]|\|\||:\|\]|:\|\||::|:\|:|:\||\|:|\|)(\s*\[?\s*(\d+(?:[,-]\d+)*))?/.exec(rest)
    if (bar && !(c === "[" && !rest.startsWith("[|"))) {
      i += bar[0].length
      const sym = bar[1]
      const endsRepeat = sym.startsWith(":")
      const startsRepeat = sym.endsWith(":") || sym === "::"
      const endingNums = bar[3] ? expandNums(bar[3]) : null
      if (v.cur.items.length || endsRepeat) {
        if (endsRepeat) v.cur.repEnd = true
        if (sym === "||") v.cur.bar = "double"
        if (sym === "|]" || sym === "[|") v.cur.bar = "final"
        closeBar(v)
      } else if (endsRepeat && v.bars.length) v.bars[v.bars.length - 1].repEnd = true
      if (startsRepeat) v.cur.repStart = true
      if (endingNums) v.cur.ending = endingNums
      continue
    }
    // Вольта без риски: [1 [2
    const ending = /^\[(\d+(?:[,-]\d+)*)/.exec(rest)
    if (ending) {
      i += ending[0].length
      v.cur.ending = expandNums(ending[1])
      continue
    }
    // Поле посеред нот: [K:..] [M:..] [L:..] [Q:..] [V:..]
    const field = /^\[([KMLQVIPN]):([^\]]*)\]/.exec(rest)
    if (field) {
      i += field[0].length
      const [, k, val] = field
      if (k === "K") v.key = v.cur.key = parseKey(val)
      else if (k === "M") v.cur.time = meterText(val)
      else if (k === "L") v.unit = parseFrac(val, v.unit)
      continue
    }
    if (c === '"') {
      const end = src.indexOf('"', i + 1)
      const body = src.slice(i + 1, end < 0 ? src.length : end)
      i = end < 0 ? src.length : end + 1
      const said = /^[\^_<>@]/.test(body) ? body.slice(1).trim() : /^[A-G]/.test(body) ? "" : body.trim()
      const nav = navigationOf(said)
      if (nav) addNav(v, nav)
      else if (/^[\^_<>@]/.test(body)) mark.txt = [mark.txt, body.slice(1).trim()].filter(Boolean).join(" ")
      else if (/^[A-G]/.test(body)) mark.h = body.trim()
      else if (body.trim()) mark.txt = [mark.txt, body.trim()].filter(Boolean).join(" ")
      continue
    }
    if (c === "!" || c === "+") {
      const end = src.indexOf(c, i + 1)
      if (end < 0) {
        i++
        continue
      }
      const d = src.slice(i + 1, end)
      i = end + 1
      if (DYN.has(d)) mark.dyn = d
      else if (NAV_DECO[d]) addNav(v, NAV_DECO[d])
      else if (d === "fermata") mark.art.push("fermata")
      else if (d === "accent" || d === ">" || d === "emphasis") mark.art.push("accent")
      else if (d === "tenuto") mark.art.push("tenuto")
      else if (d === "staccato") mark.art.push("staccato")
      else if (d === "breath") mark.art.push("breath")
      else if (d === "trill") mark.art.push("trill")
      else if (d === "mordent" || d === "lowermordent") mark.art.push("mordent")
      else if (d === "uppermordent" || d === "pralltriller") mark.art.push("prall")
      else if (d === "turn" || d === "roll") mark.art.push("turn")
      else if (d === "invertedturn" || d === "turnx" || d === "invertedturnx") mark.art.push("iturn")
      else if (d === "arpeggio") mark.art.push("arpeggio")
      // ABC 2.1: !slide! — під'їзд до ноти (scoop); !shake!, !schleifer! — як у abcm2ps.
      else if (d === "slide") mark.art.push("scoop")
      else if (d === "upbow") mark.art.push("upBow")
      else if (d === "downbow") mark.art.push("downBow")
      else if (d === "open") mark.art.push("open")
      else if (/^[0-5]$/.test(d)) mark.fing = d
      else if (d === "shake") mark.art.push("shake")
      else if (d === "schleifer") mark.art.push("schleifer")
      else if (d === "marcato" || d === "^") mark.art.push("marcato")
      else if (d === "wedge" || d === "staccatissimo") mark.art.push("staccatissimo")
      else if (d === "ped") mark.ped = "d"
      else if (d === "ped-up") mark.ped = "u"
      else if (/^trem[1-4]$/.test(d)) mark.trem = Number(d.slice(4))
      else if (/^(8va|8vb|15ma|15mb)\($/.test(d)) ottava = d.startsWith("15") ? (d.includes("mb") ? -2 : 2) : d.includes("vb") ? -1 : 1
      else if (/^(8va|8vb|15ma|15mb)\)$/.test(d)) ottava = 0
      else if (d === "crescendo(" || d === "<(") mark.hp = "<"
      else if (d === "diminuendo(" || d === ">(") mark.hp = ">"
      else if (d === "crescendo)" || d === "<)" || d === "diminuendo)" || d === ">)") markEnd(v)
      continue
    }
    if (c === "H") {
      mark.art.push("fermata")
      i++
      continue
    }
    if (c === ".") {
      mark.art.push("staccato")
      i++
      continue
    }
    // Скорочені декорації: T — трель, M — мордент, P — пральтриллер, ~ — групето (ірландський «рол»),
    // L — акцент; S, O — сеньо й кода; u, v — смичок угору, донизу.
    if (c === "L" || c === "T" || c === "M" || c === "P" || c === "S" || c === "O" || c === "u" || c === "v" || c === "~") {
      if (c === "u") mark.art.push("upBow")
      else if (c === "v") mark.art.push("downBow")
      else if (c === "S") addNav(v, { segno: true })
      else if (c === "O") addNav(v, { coda: true })
      else if (c === "T") mark.art.push("trill")
      else if (c === "M") mark.art.push("mordent")
      else if (c === "P") mark.art.push("prall")
      else if (c === "~") mark.art.push("turn")
      else if (c === "L") mark.art.push("accent")
      i++
      continue
    }
    if (c === "{") {
      grace = true
      i++
      continue
    }
    if (c === "}") {
      grace = false
      i++
      continue
    }
    const tup = /^\((\d)(?::(\d*))?(?::(\d*))?/.exec(rest)
    if (tup) {
      i += tup[0].length
      const p = Number(tup[1])
      const q = tup[2] ? Number(tup[2]) : p === 3 || p === 6 ? 2 : p === 2 || p === 4 || p === 8 ? 3 : 2
      const r = tup[3] ? Number(tup[3]) : p
      tuplet = { id: ++tupletSeq, p, q, left: r }
      continue
    }
    if (c === "(") {
      slurOpen++
      i++
      continue
    }
    if (c === ")") {
      const last = lastNote(v)
      if (last) last.slurEnd++
      i++
      continue
    }
    if (c === "-") {
      const last = lastNote(v)
      if (last) last.tieOut = true
      i++
      continue
    }
    if (c === ">" || c === "<") {
      const m = /^(>{1,3}|<{1,3})/.exec(rest)!
      i += m[0].length
      const n = m[0].length
      const last = v.cur.items[v.cur.items.length - 1]
      const long = frac(2 ** (n + 1) - 1, 2 ** n)
      const short = frac(1, 2 ** n)
      if (last) {
        const f = c === ">" ? long : short
        last.dur = mul(last.dur, f)
        last.written = mul(last.written, f)
        broken = { factor: c === ">" ? short : long }
      }
      continue
    }
    if (c === "z" || c === "x" || c === "Z" || c === "X") {
      const at = base + i
      i++
      if (c === "Z" || c === "X") {
        const m = /^\d*/.exec(src.slice(i))!
        i += m[0].length
        const count = Math.max(1, Number(m[0] || 1))
        for (let k = 0; k < count; k++) {
          push({ kind: c === "Z" ? "rest" : "space", pitches: [], dur: ZERO, written: ZERO, tieOut: false, slurStart: 0, slurEnd: 0, grace: false, mark, line: lineNo, at })
          mark = { art: [] }
          ;(v.cur.items[v.cur.items.length - 1] as Item & { whole?: boolean }).whole = true
          if (k < count - 1) closeBar(v)
        }
        continue
      }
      const len = readLength()
      push({ kind: c === "z" ? "rest" : "space", pitches: [], dur: len, written: len, tieOut: false, slurStart: 0, slurEnd: 0, grace: false, mark, line: lineNo, at })
      mark = { art: [] }
      continue
    }
    if (c === "[") {
      // Акорд [CEG]2
      const close = src.indexOf("]", i)
      if (close < 0) {
        i++
        continue
      }
      const inner = src.slice(i + 1, close)
      const pitches: Pitch[] = []
      let innerLen: Frac | null = null
      const saveSrc = src
      const saveI = i
      src = inner
      i = 0
      let tieInside = false
      while (i < src.length) {
        const p = readPitch()
        if (!p) {
          if (src[i] === "-") tieInside = true
          i++
          continue
        }
        pitches.push(p)
        const l = readLength()
        innerLen ??= l
      }
      src = saveSrc
      i = close + 1
      const outer = readLength()
      const dur = mul(outer, innerLen ? mul(innerLen, frac(v.unit.d, v.unit.n)) : frac(1))
      if (!pitches.length) {
        i = saveI + 1
        continue
      }
      if (ottava) mark.ott = ottava
      push({ kind: "note", pitches, dur, written: dur, tieOut: tieInside, slurStart: slurOpen, slurEnd: 0, grace, mark, line: lineNo, at: base + saveI })
      slurOpen = 0
      mark = { art: [] }
      continue
    }
    const noteAt = base + i
    const p = readPitch()
    if (p) {
      const len = readLength()
      if (ottava) mark.ott = ottava
      push({ kind: "note", pitches: [p], dur: len, written: len, tieOut: false, slurStart: slurOpen, slurEnd: 0, grace, mark, line: lineNo, at: noteAt })
      slurOpen = 0
      mark = { art: [] }
      continue
    }
    i++
  }
  return tupletSeq
}

function markEnd(v: VoiceState) {
  const last = lastNote(v)
  if (last) last.mark.hp = last.mark.hp ?? "!"
}

function lastNote(v: VoiceState): Item | undefined {
  for (let b = v.cur.items.length - 1; b >= 0; b--) if (v.cur.items[b].kind === "note") return v.cur.items[b]
  for (let k = v.bars.length - 1; k >= 0; k--) {
    const items = v.bars[k].items
    for (let b = items.length - 1; b >= 0; b--) if (items[b].kind === "note") return items[b]
  }
  return undefined
}

function expandNums(s: string): number[] {
  const out: number[] = []
  for (const part of s.split(",")) {
    const r = /^(\d+)-(\d+)$/.exec(part)
    if (r) for (let n = Number(r[1]); n <= Number(r[2]); n++) out.push(n)
    else if (part) out.push(Number(part))
  }
  return out
}

/**
 * Слова w: під рядком нот: склад на ноту; «-» — поділ слова, «_» — розспів
 * (попередній склад тягнеться), «*» — нота без складу, «|» — до наступного
 * такту, «~» — пробіл усередині складу, «\-» — дефіс у тексті.
 */
function assignWords(v: VoiceState, line: number, raw: string, verse: number) {
  const notes = (v.lineNotes.get(line) ?? []).filter((n, k, arr) => !isTieContinuation(arr[k - 1], n))
  // Шрифти abcm2ps: «$1…$0» — перемикачі, не текст; «$1D$2» — позначка доксології
  // («5.~$1D$2~Al-le-lu-ia»), її не співають.
  const text = raw.replace(/\$\dD\$\d~?/g, "").replace(/\$\d/g, "")
  type Tok = { t: "syl"; text: string; hyphen: boolean } | { t: "skip" } | { t: "hold" } | { t: "bar" }
  const toks: Tok[] = []
  let buf = ""
  const flush = (hyphen: boolean) => {
    if (buf) toks.push({ t: "syl", text: buf.replace(/~/g, " "), hyphen })
    buf = ""
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === "\\" && text[i + 1] === "-") {
      buf += "-"
      i++
    } else if (c === "-") {
      if (buf) flush(true)
      else {
        // «--»: нота без складу, дефіс тягнеться
        const last = toks[toks.length - 1]
        if (last?.t === "syl" && last.hyphen) toks.push({ t: "skip" })
        else if (last?.t === "syl") last.hyphen = true
      }
    } else if (c === " " || c === "\t") flush(false)
    else if (c === "_") {
      flush(false)
      toks.push({ t: "hold" })
    } else if (c === "*") {
      flush(false)
      toks.push({ t: "skip" })
    } else if (c === "|") {
      flush(false)
      toks.push({ t: "bar" })
    } else buf += c
  }
  flush(false)
  // Номер куплету на початку рядка слів: «1.~Thou» → «Thou». Номер, записаний
  // окремим словом («2. True»), займає ноту (так його друкує abcm2ps) — нота
  // лишається без складу. У Nota куплети й так окремі, а коли куплет почався
  // ще в попередньому рядку нот (приспів, два куплети на мелодію), номер
  // опинявся посеред куплету й лишався складом «1. Thou».
  const head = toks[0]
  if (head?.t === "syl") {
    // Номер може бути й проміжком куплетів: «2\-18.~Insert appropriate verse» (Open Hymnal).
    const m = /^\d{1,2}(?:-\d{1,2})?[.,)]\s*(.*)$/.exec(head.text)
    if (m && m[1]) head.text = m[1]
    else if (m && !head.hyphen) toks[0] = { t: "skip" }
  }
  let k = 0
  let prev: Item | null = null
  for (const tok of toks) {
    if (tok.t === "bar") {
      // До першої ноти наступного такту.
      const cur = notes[k]
      if (!cur) break
      continue
    }
    const note = notes[k++]
    if (!note) break
    note.lyric ??= []
    while (note.lyric.length <= verse) note.lyric.push(null)
    if (tok.t === "syl") {
      note.lyric[verse] = tok.hyphen ? `${tok.text}-` : tok.text
      prev = note
    } else if (tok.t === "hold") {
      note.lyric[verse] = "_"
      if (prev?.lyric?.[verse] && !/[-_]$/.test(prev.lyric[verse]!)) prev.lyric[verse] = `${prev.lyric[verse]}_`
    }
  }
}

function isTieContinuation(prev: Item | undefined, n: Item): boolean {
  if (!prev || !prev.tieOut) return false
  return prev.pitches.length === n.pitches.length && prev.pitches.every((p, i) => p.step === n.pitches[i].step && p.octave === n.pitches[i].octave)
}

// ── Складання партитури ────────────────────────────────────────────────────────

/** %%score (S A) (T B) → нотоносці: [[S, A], [T, B]]; без нього — кожен голос окремо. */
function staffLayout(spec: string, order: string[]): string[][] {
  if (!spec.trim()) return order.map((id) => [id])
  const out: string[][] = []
  let group: string[] | null = null
  for (const tok of spec.match(/[(){}[\]|]|[^\s(){}[\]|]+/g) ?? []) {
    if (tok === "(") group = []
    else if (tok === ")") {
      if (group?.length) out.push(group)
      group = null
    } else if (/^[{}[\]|]$/.test(tok)) continue
    else if (group) group.push(tok)
    else out.push([tok])
  }
  const used = new Set(out.flat())
  for (const id of order) if (!used.has(id)) out.push([id])
  return out.filter((g) => g.some((id) => order.includes(id)))
}

function build(
  meta: NotaDoc["meta"],
  voices: Map<string, VoiceState>,
  order: string[],
  scoreSpec: string,
  key: KeyInfo,
  timeInput: string,
  tempo: { bpm?: number; beat?: string; text?: string } | undefined,
): NotaDoc {
  let timeText = timeInput
  const layout = staffLayout(scoreSpec, order.filter((id) => voices.has(id)))
  const staffs = layout.map((ids) => ids.map((id) => voices.get(id)!).filter(Boolean)).filter((g) => g.length)
  const parts: NotaPart[] = staffs.map((g, k) => {
    const roles = g.map((v) => roleOf(v.name || v.id))
    const vocal = roles.every(Boolean)
    const part: NotaPart = {
      id: `P${k + 1}`,
      name: vocal && g.length > 1 ? partNameOf(roles as string[]) : g.map((v) => v.name).filter(Boolean).join(", "),
      staves: [{ clef: g[0].clef, ...(vocal ? { voices: roles as string[] } : {}) }],
    }
    // Хорові голоси — звучать хором «а-а».
    if (vocal) part.program = 52
    return part
  })
  const count = Math.max(...[...voices.values()].map((v) => v.bars.length), 1)
  const first = staffs[0][0]
  // Без розміру (M:none) — кожен такт такої довжини, як записано.
  const free = timeText === "free"
  const freeTime = (m: number) => {
    const len = barLength(first.bars[m])
    if (cmp(len, ZERO) <= 0) return "4/4"
    const d = Math.max(4, len.d)
    return `${(len.n * d) / len.d}/${d}`
  }
  if (free) timeText = freeTime(0)
  const ts0 = parseTime(timeText)
  // Розмір кожного такту (зміни — з першого голосу).
  const times: string[] = []
  let cur = timeText
  for (let m = 0; m < count; m++) {
    if (free) cur = freeTime(m)
    else if (first.bars[m]?.time && first.bars[m].time !== "free") cur = first.bars[m].time!
    times.push(cur)
  }
  const measures: NotaMeasure[] = []
  for (let m = 0; m < count; m++) {
    const fb = first.bars[m]
    const nm: NotaMeasure = { s: [] }
    if (m === 0) {
      nm.key = key.key
      nm.mode = key.mode
      nm.time = timeText
      if (tempo && (tempo.bpm || tempo.text)) nm.tempo = tempo
    } else if (times[m] !== times[m - 1]) nm.time = times[m]
    if (fb?.key && m > 0) {
      nm.key = fb.key.key
      nm.mode = fb.key.mode
    }
    if (fb?.repStart) nm.repStart = true
    if (fb?.repEnd) nm.repEnd = 2
    if (fb?.ending) nm.ending = fb.ending
    if (fb?.bar && m < count - 1) nm.bar = fb.bar
    if (fb?.lineBreak && m < count - 1) nm.brk = "line"
    // Переходи — з будь-якого голосу (пишуть їх зазвичай у першому, але не завжди).
    for (const vs of voices.values()) {
      const nav = vs.bars[m]?.nav
      if (!nav) continue
      if (nav.segno) nm.segno = true
      if (nav.coda) nm.coda = true
      if (nav.fine) nm.fine = true
      if (nav.toCoda) nm.toCoda = true
      if (nav.jump && !nm.jump) {
        nm.jump = nav.jump
        if (nav.rep) nm.jumpRep = true
      }
    }
    measures.push(nm)
  }
  // Затакт: перший такт коротший за розмір.
  const len0 = barLength(first.bars[0])
  const full = measureLength(ts0)
  if (!free && count > 1 && cmp(len0, ZERO) > 0 && cmp(len0, full) < 0) measures[0].pickup = true

  staffs.forEach((group, s) => {
    for (let m = 0; m < count; m++) {
      const mlen = measureLength(parseTime(times[m]))
      const target = m === 0 && measures[0].pickup ? len0 : mlen
      measures[m].s[s] = { v: group.map((v, vi) => barEvents(v.bars[m], target, vi > 0)) }
    }
  })
  return { nota: NOTA_VERSION, meta, parts, measures }
}

/** Хоровий голос за назвою чи позначкою голосу ABC: S, Sop, Soprano, Сопрано → "S". */
function roleOf(name: string): string | null {
  const n = name.trim().toLowerCase().replace(/[.\s]+/g, "")
  if (/^(s|sop|sopr|soprano|сопр|сопрано|дискант)\d?$/.test(n)) return "S"
  if (/^(a|alt|alto|альт|альти)\d?$/.test(n)) return "A"
  if (/^(t|ten|tenor|тен|тенор|тенори)\d?$/.test(n)) return "T"
  if (/^(b|bas|bass|бас|баси)\d?$/.test(n)) return "B"
  return null
}

function partNameOf(roles: string[]): string {
  const key = roles.join("")
  if (key === "SA") return "Жіночі голоси"
  if (key === "TB") return "Чоловічі голоси"
  const names: Record<string, string> = { S: "Сопрано", A: "Альт", T: "Тенор", B: "Бас" }
  return roles.map((r) => names[r] ?? r).join(", ")
}

function barLength(bar: Bar | undefined): Frac {
  if (!bar) return ZERO
  return bar.items.reduce((n, it) => (it.grace ? n : add(n, it.dur)), ZERO)
}

function barEvents(bar: Bar | undefined, len: Frac, second: boolean): NotaEvent[] {
  if (!bar || !bar.items.length) return [{ d: "m", r: true, ...(second ? { hide: true } : {}) }]
  if (bar.items.length === 1 && (bar.items[0] as Item & { whole?: boolean }).whole) {
    const it = bar.items[0]
    return [withAt({ d: "m", r: true, ...(it.kind === "space" ? { hide: true } : {}), ...markOf(it.mark) } as RestEvent, it.at)]
  }
  const out: NotaEvent[] = []
  let pos: Frac = ZERO
  let group: TupletEvent | null = null
  let groupId = -1
  for (const it of bar.items) {
    const ev = itemEvents(it)
    if (it.tuplet) {
      if (!group || groupId !== it.tuplet.id) {
        group = { tup: [it.tuplet.p, it.tuplet.q], e: [] }
        groupId = it.tuplet.id
        out.push(group)
      }
      group.e.push(...(ev as (NoteEvent | RestEvent)[]))
    } else {
      group = null
      out.push(...ev)
    }
    if (!it.grace) pos = add(pos, it.dur)
  }
  if (cmp(pos, len) < 0) for (const d of alignedDurations(pos, len)) out.push({ d: formatDur(d), r: true, ...(second ? { hide: true } : {}) } as RestEvent)
  return out
}

function markOf(mark: Mark): Partial<NoteEvent> {
  const out: Partial<NoteEvent> = {}
  if (mark.dyn) out.dyn = mark.dyn
  if (mark.art.length) out.art = [...new Set(mark.art)]
  if (mark.hp) out.hp = mark.hp
  if (mark.txt) out.txt = mark.txt
  if (mark.ped) out.ped = mark.ped
  if (mark.trem) out.trem = mark.trem
  if (mark.ott) out.ott = mark.ott
  if (mark.fing) out.fing = [mark.fing]
  return out
}

/** Подія ABC → одна чи кілька подій Nota (довжина, якої не записати одним знаком, — під лігою). */
function itemEvents(it: Item): NotaEvent[] {
  const value = it.tuplet ? it.written : it.dur
  const one = durOfValue(value)
  const pieces = one ? [one] : alignedDurations(ZERO, value)
  if (!pieces.length) return []
  return pieces.map((d, k) => withAt(piece(d, k), it.at))
  function piece(d: ReturnType<typeof alignedDurations>[number], k: number): NotaEvent {
    const lastPiece = k === pieces.length - 1
    if (it.kind !== "note") {
      const r: RestEvent = { d: formatDur(d), r: true }
      if (it.kind === "space") r.hide = true
      if (k === 0) Object.assign(r, markOf(it.mark))
      return r
    }
    const tie = !lastPiece || it.tieOut
    const ev: NoteEvent = { d: formatDur(d), n: it.pitches.map((p) => formatPitch({ ...p, tie: tie || undefined })) }
    if (k === 0) {
      Object.assign(ev, markOf(it.mark))
      if (it.mark.h) ev.h = it.mark.h
      if (it.lyric?.some((x) => x != null)) {
        const l = [...it.lyric]
        while (l.length && l[l.length - 1] == null) l.pop()
        ev.l = l
      }
      if (it.slurStart) ev.sl = "("
      if (it.grace) ev.grace = true
    }
    if (lastPiece && it.slurEnd) ev.sl = ev.sl === "(" ? ")(" : ")"
    return ev
  }
}

/** Позиція в тексті ABC — прихованою властивістю: у файл .nota не потрапляє (JSON бере лише перелічувані). */
function withAt<E extends NotaEvent>(ev: E, at: number | undefined): E {
  if (at !== undefined) Object.defineProperty(ev, "__at", { value: at, enumerable: false, configurable: true, writable: true })
  return ev
}

/**
 * Те саме, що importAbc, і де в тексті записана кожна подія: eventId → номер символу. Ноти з файлу ABC малює abcjs, а
 * грає програвач Nota (власник 26.11: «весь измененный плеер ноты должен работать также… при проигрывании с
 * песенников») — так звучна нота знаходить свою намальовану (у abcjs кожна нота знає свої startChar/endChar).
 */
export function importAbcMapped(text: string, opts: AbcImportOptions = {}): { doc: NotaDoc; at: Map<string, number> } {
  const doc = importAbc(text, opts)
  const at = new Map<string, number>()
  const pos = (ev: unknown) => (ev as { __at?: number }).__at
  doc.measures.forEach((measure, m) =>
    measure.s.forEach((staff, s) =>
      staff?.v.forEach((voice, v) =>
        voice.forEach((ev, i) => {
          if ("tup" in ev) {
            ev.e.forEach((inner, t) => {
              const a = pos(inner)
              if (a !== undefined) at.set(eventId({ m, s, v, i, t }), a)
            })
          } else {
            const a = pos(ev)
            if (a !== undefined) at.set(eventId({ m, s, v, i }), a)
          }
        }),
      ),
    ),
  )
  return { doc, at }
}

